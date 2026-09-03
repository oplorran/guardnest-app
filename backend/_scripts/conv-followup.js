/* eslint-disable */
// Follow-up: conversão comprador->conta por dia (7d) + entrega pós-compra e
// bounce do Resend. Usado pra confirmar a recuperação pós-cicatrização do domínio.
// Roda: railway run -- node backend/_scripts/conv-followup.js
const { Client } = require('pg');
(async () => {
    const url = process.env.DATABASE_URL;
    if (!url) { console.error('DATABASE_URL ausente'); process.exit(1); }
    const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    await c.connect();
    await c.query(`SET statement_timeout = 40000`).catch(() => {});
    const TZ = 'America/Sao_Paulo';
    const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')`;
    const run = async (sql) => { try { return (await c.query(sql)).rows; } catch (e) { console.log('ERRO:', e.message); return []; } };
    console.log('\n=== FOLLOW-UP', new Date().toISOString(), '===');

    console.log('\n--- COMPRADOR -> CONTA (7d, front, comprador único) ---');
    console.table(await run(`
        WITH b AS (
            SELECT LOWER(t.email) AS email, MIN(t.created_at) AS compra
            FROM transactions t
            WHERE t.status='approved' AND t.email IS NOT NULL AND t.email <> ''
              AND t.created_at > NOW() - INTERVAL '7 days' AND NOT ${CREDITS_TX}
            GROUP BY LOWER(t.email))
        SELECT to_char((b.compra AT TIME ZONE '${TZ}')::date,'YYYY-MM-DD') AS dia,
               COUNT(*)::int AS compradores,
               COUNT(u.id)::int AS criaram_conta,
               ROUND(100.0*COUNT(u.id)/NULLIF(COUNT(*),0),1) AS pct,
               COUNT(*) FILTER (WHERE u.created_at IS NOT NULL AND u.created_at - b.compra < INTERVAL '1 hour')::int AS conta_1h
        FROM b LEFT JOIN zapspy_users u ON LOWER(u.email)=b.email AND u.created_at >= b.compra
        GROUP BY 1 ORDER BY 1 DESC`));

    console.log('\n--- FRIO por dia (aquecimento xaistalkers) ---');
    console.table(await run(`
        SELECT to_char((sent_at AT TIME ZONE 'UTC' AT TIME ZONE '${TZ}')::date,'YYYY-MM-DD') AS dia,
               COUNT(*) FILTER (WHERE status='sent')::int AS enviados
        FROM email_dispatch_log
        WHERE category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'
          AND sent_at > NOW() - INTERVAL '5 days' GROUP BY 1 ORDER BY 1 DESC`));

    console.log('\n--- RESEND (webhooks) entrega/bounce 24h e 7d ---');
    const rex = await run(`SELECT to_regclass('public.resend_events') AS t`);
    if (rex[0] && rex[0].t) {
        console.table(await run(`
            SELECT replace(event_type,'email.','') AS evento,
                   COUNT(*) FILTER (WHERE created_at > NOW()-INTERVAL '24 hours')::int AS h24,
                   COUNT(*) FILTER (WHERE created_at > NOW()-INTERVAL '7 days')::int AS d7
            FROM resend_events GROUP BY 1 ORDER BY d7 DESC`));
    } else { console.log('resend_events ainda não existe'); }

    console.log('\n--- HIGIENE ZeroBounce (se ativa) ---');
    const hex = await run(`SELECT to_regclass('public.email_validation') AS t`);
    if (hex[0] && hex[0].t) {
        console.table(await run(`
            SELECT COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE sendable=false)::int AS ruins,
                   COUNT(*) FILTER (WHERE checked_at::date=(now() AT TIME ZONE 'UTC')::date)::int AS hoje
            FROM email_validation`));
    } else { console.log('email_validation vazia (validação ainda não rodou)'); }

    await c.end();
})();
