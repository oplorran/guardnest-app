/* eslint-disable */
// Balanço do impacto da higiene de lista + entrega.
// Roda: railway run -- node backend/_scripts/hygiene-impact.js
const { Client } = require('pg');
(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10000 });
    await c.connect();
    await c.query(`SET statement_timeout = 30000`).catch(() => {});
    const TZ = 'America/Sao_Paulo';
    const run = async (sql) => { try { return (await c.query(sql)).rows; } catch (e) { console.log('ERRO:', e.message); return []; } };

    console.log('\n########## BALANÇO HIGIENE + ENTREGA ##########');
    console.log('hora:', new Date().toISOString());

    console.log('\n=== higiene: progresso total ===');
    console.table(await run(`SELECT COALESCE(provider,'?') AS provedor, COUNT(*)::int AS validados,
        COUNT(*) FILTER (WHERE sendable=false)::int AS invalidos,
        ROUND(100.0*COUNT(*) FILTER (WHERE sendable=false)/NULLIF(COUNT(*),0),1) AS pct_ruim
        FROM email_validation GROUP BY 1 ORDER BY 2 DESC`));

    console.log('\n=== higiene: validados nas últimas 3h e hoje ===');
    console.table(await run(`SELECT
        COUNT(*) FILTER (WHERE checked_at > now() - interval '3 hours')::int AS ult_3h,
        COUNT(*) FILTER (WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date)::int AS hoje
        FROM email_validation`));

    console.log('\n=== entrega Resend (pós-compra) hoje ===');
    console.table(await run(`SELECT replace(event_type,'email.','') AS evento, COUNT(*)::int AS n
        FROM resend_events
        WHERE (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date
        GROUP BY 1 ORDER BY 2 DESC`));

    console.log('\n=== comprador → conta no console (zapspy_users, hoje) ===');
    console.table(await run(`
        WITH b AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND (created_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date
              AND email IS NOT NULL AND email <> ''
        )
        SELECT COUNT(DISTINCT b.email)::int AS compradores_hoje,
               COUNT(DISTINCT b.email) FILTER (WHERE u.email IS NOT NULL)::int AS criaram_conta,
               ROUND(100.0*COUNT(DISTINCT b.email) FILTER (WHERE u.email IS NOT NULL)/NULLIF(COUNT(DISTINCT b.email),0),0) AS pct
        FROM b LEFT JOIN zapspy_users u ON LOWER(u.email)=b.email`));

    await c.end();
    console.log('\n########## FIM ##########');
})();
