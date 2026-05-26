/* eslint-disable */
// Script ad-hoc para auditar disparos de email no email_dispatch_log.
// Roda com: railway run --service zapspy-funnel -- node backend/_scripts/check-dispatches.js
const { Client } = require('pg');

(async () => {
    const url = process.env.DATABASE_URL;
    if (!url) {
        console.error('❌ DATABASE_URL ausente. Rode via `railway run -- node ...`');
        process.exit(1);
    }
    const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
    await client.connect();

    const banner = (s) => console.log(`\n━━━ ${s} ━━━`);

    banner('TOTAL POR DIA (últimos 14 dias) — timezone America/Sao_Paulo');
    {
        const r = await client.query(`
            SELECT
                (dispatched_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date AS dia,
                COUNT(*) FILTER (WHERE status = 'sent') AS enviados,
                COUNT(*) FILTER (WHERE status = 'error') AS erros,
                COUNT(*) FILTER (WHERE status = 'scheduled') AS agendados,
                COUNT(*) AS total
            FROM email_dispatch_log
            WHERE dispatched_at >= NOW() - INTERVAL '14 days'
            GROUP BY 1
            ORDER BY 1 DESC
        `);
        console.table(r.rows);
    }

    banner('TOTAL POR PERÍODO');
    {
        const r = await client.query(`
            SELECT 'hoje (BRT)' AS periodo,
                COUNT(*) FILTER (WHERE status='sent') AS enviados,
                COUNT(*) FILTER (WHERE status='error') AS erros,
                COUNT(*) AS total
            FROM email_dispatch_log
            WHERE (dispatched_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date =
                  (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
            UNION ALL
            SELECT 'ontem',
                COUNT(*) FILTER (WHERE status='sent'),
                COUNT(*) FILTER (WHERE status='error'),
                COUNT(*)
            FROM email_dispatch_log
            WHERE (dispatched_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date =
                  (NOW() AT TIME ZONE 'America/Sao_Paulo')::date - 1
            UNION ALL
            SELECT 'últimos 7 dias',
                COUNT(*) FILTER (WHERE status='sent'),
                COUNT(*) FILTER (WHERE status='error'),
                COUNT(*)
            FROM email_dispatch_log
            WHERE dispatched_at >= NOW() - INTERVAL '7 days'
            UNION ALL
            SELECT 'últimos 15 dias',
                COUNT(*) FILTER (WHERE status='sent'),
                COUNT(*) FILTER (WHERE status='error'),
                COUNT(*)
            FROM email_dispatch_log
            WHERE dispatched_at >= NOW() - INTERVAL '15 days'
            UNION ALL
            SELECT 'últimos 30 dias',
                COUNT(*) FILTER (WHERE status='sent'),
                COUNT(*) FILTER (WHERE status='error'),
                COUNT(*)
            FROM email_dispatch_log
            WHERE dispatched_at >= NOW() - INTERVAL '30 days'
            UNION ALL
            SELECT 'tudo',
                COUNT(*) FILTER (WHERE status='sent'),
                COUNT(*) FILTER (WHERE status='error'),
                COUNT(*)
            FROM email_dispatch_log
        `);
        console.table(r.rows);
    }

    banner('BREAKDOWN POR CATEGORIA + IDIOMA (últimos 7 dias)');
    {
        const r = await client.query(`
            SELECT category, language,
                COUNT(*) FILTER (WHERE status='sent') AS enviados,
                COUNT(*) FILTER (WHERE status='error') AS erros,
                COUNT(*) AS total
            FROM email_dispatch_log
            WHERE dispatched_at >= NOW() - INTERVAL '7 days'
            GROUP BY category, language
            ORDER BY total DESC
        `);
        console.table(r.rows);
    }

    banner('ÚLTIMOS 10 BATCHES');
    {
        const r = await client.query(`
            SELECT batch_id,
                MIN(dispatched_at) AT TIME ZONE 'America/Sao_Paulo' AS iniciado_brt,
                category, language,
                COUNT(*) FILTER (WHERE status='sent') AS enviados,
                COUNT(*) FILTER (WHERE status='error') AS erros,
                COUNT(*) AS total
            FROM email_dispatch_log
            WHERE batch_id IS NOT NULL
            GROUP BY batch_id, category, language
            ORDER BY iniciado_brt DESC
            LIMIT 10
        `);
        console.table(r.rows);
    }

    banner('TOP ERROS (últimos 7 dias)');
    {
        const r = await client.query(`
            SELECT COALESCE(NULLIF(LEFT(error_message, 100), ''), '(sem mensagem)') AS erro,
                COUNT(*) AS qtd
            FROM email_dispatch_log
            WHERE status='error'
              AND dispatched_at >= NOW() - INTERVAL '7 days'
            GROUP BY 1
            ORDER BY qtd DESC
            LIMIT 10
        `);
        if (r.rows.length === 0) console.log('  (nenhum erro nos últimos 7 dias)');
        else console.table(r.rows);
    }

    await client.end();
    console.log('\n✓ done');
})().catch(e => { console.error(e); process.exit(1); });
