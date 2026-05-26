/* eslint-disable */
// Audita audiência de não-compradores e cruza com histórico de disparos por categoria.
// Roda: railway run -- node backend/_scripts/audience-non-buyers.js
const { Client } = require('pg');

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    const banner = (s) => console.log(`\n━━━ ${s} ━━━`);

    banner('1) TOTAL DE LEADS ÚNICOS (todos os idiomas, todas as fontes)');
    {
        const r = await c.query(`
            WITH all_emails AS (
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM leads
                WHERE email IS NOT NULL AND email <> ''
                UNION
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM transactions
                WHERE email IS NOT NULL AND email <> ''
            )
            SELECT
                CASE
                    WHEN funnel_language IN ('en','ingles','english','mtz-en') THEN 'en'
                    WHEN funnel_language IN ('es','espanhol','spanish','mtz-es') THEN 'es'
                    WHEN funnel_language IN ('pt','portugues') THEN 'pt'
                    WHEN funnel_language IN ('fr','frances','french') THEN 'fr'
                    ELSE COALESCE(funnel_language, 'unknown')
                END AS lang_norm,
                COUNT(DISTINCT email) AS leads_unicos
            FROM all_emails
            GROUP BY 1
            ORDER BY 2 DESC
        `);
        console.table(r.rows);
    }

    banner('2) NÃO-COMPRADORES (excluídos quem tem transactions.status=approved)');
    {
        const r = await c.query(`
            WITH all_emails AS (
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM leads
                WHERE email IS NOT NULL AND email <> ''
                UNION
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM transactions
                WHERE email IS NOT NULL AND email <> ''
            )
            SELECT
                CASE
                    WHEN funnel_language IN ('en','ingles','english','mtz-en') THEN 'en'
                    WHEN funnel_language IN ('es','espanhol','spanish','mtz-es') THEN 'es'
                    WHEN funnel_language IN ('pt','portugues') THEN 'pt'
                    WHEN funnel_language IN ('fr','frances','french') THEN 'fr'
                    ELSE COALESCE(funnel_language, 'unknown')
                END AS lang_norm,
                COUNT(DISTINCT a.email) AS nao_compradores
            FROM all_emails a
            WHERE NOT EXISTS (
                SELECT 1 FROM transactions t WHERE LOWER(t.email) = a.email AND t.status = 'approved'
            )
            GROUP BY 1
            ORDER BY 2 DESC
        `);
        console.table(r.rows);
    }

    banner('3) HISTÓRICO DE CATEGORIAS JÁ DISPARADAS');
    {
        const r = await c.query(`
            SELECT category, language,
                COUNT(*) FILTER (WHERE status='sent') AS enviados,
                COUNT(DISTINCT email) AS emails_unicos,
                MIN(dispatched_at) AT TIME ZONE 'America/Sao_Paulo' AS primeiro,
                MAX(dispatched_at) AT TIME ZONE 'America/Sao_Paulo' AS ultimo
            FROM email_dispatch_log
            GROUP BY category, language
            ORDER BY enviados DESC
        `);
        console.table(r.rows);
    }

    banner('4) NÃO-COMPRADORES QUE NUNCA RECEBERAM blast_recovery_v2 (audiência atual do sistema)');
    {
        const r = await c.query(`
            WITH all_emails AS (
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM leads
                WHERE email IS NOT NULL AND email <> ''
                UNION
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM transactions
                WHERE email IS NOT NULL AND email <> ''
                  AND status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            )
            SELECT
                CASE
                    WHEN funnel_language IN ('en','ingles','english','mtz-en') THEN 'en'
                    WHEN funnel_language IN ('es','espanhol','spanish','mtz-es') THEN 'es'
                    ELSE COALESCE(funnel_language, 'unknown')
                END AS lang_norm,
                COUNT(DISTINCT a.email) AS sem_v2_ainda
            FROM all_emails a
            WHERE NOT EXISTS (
                SELECT 1 FROM transactions t WHERE LOWER(t.email) = a.email AND t.status = 'approved'
            )
            AND NOT EXISTS (
                SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = a.email AND d.category = 'blast_recovery_v2'
            )
            GROUP BY 1
            ORDER BY 2 DESC
        `);
        console.table(r.rows);
    }

    banner('5) NÃO-COMPRADORES QUE JÁ RECEBERAM ALGUM EMAIL (mas vamos remandar com nova copy)');
    {
        const r = await c.query(`
            WITH all_emails AS (
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM leads
                WHERE email IS NOT NULL AND email <> ''
                UNION
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM transactions
                WHERE email IS NOT NULL AND email <> ''
                  AND status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            )
            SELECT
                CASE
                    WHEN funnel_language IN ('en','ingles','english','mtz-en') THEN 'en'
                    WHEN funnel_language IN ('es','espanhol','spanish','mtz-es') THEN 'es'
                    ELSE COALESCE(funnel_language, 'unknown')
                END AS lang_norm,
                COUNT(DISTINCT a.email) AS ja_receberam_alguma_coisa
            FROM all_emails a
            WHERE NOT EXISTS (
                SELECT 1 FROM transactions t WHERE LOWER(t.email) = a.email AND t.status = 'approved'
            )
            AND EXISTS (
                SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = a.email
            )
            GROUP BY 1
            ORDER BY 2 DESC
        `);
        console.table(r.rows);
    }

    banner('6) AUDIÊNCIA TOTAL PARA NOVA WAVE (todos os não-compradores, sem filtrar por dispatch_log)');
    {
        const r = await c.query(`
            WITH all_emails AS (
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM leads
                WHERE email IS NOT NULL AND email <> ''
                UNION
                SELECT DISTINCT LOWER(email) AS email, funnel_language FROM transactions
                WHERE email IS NOT NULL AND email <> ''
                  AND status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            )
            SELECT
                CASE
                    WHEN funnel_language IN ('en','ingles','english','mtz-en') THEN 'en'
                    WHEN funnel_language IN ('es','espanhol','spanish','mtz-es') THEN 'es'
                    ELSE COALESCE(funnel_language, 'unknown')
                END AS lang_norm,
                COUNT(DISTINCT a.email) AS audiencia_total_nova_wave
            FROM all_emails a
            WHERE NOT EXISTS (
                SELECT 1 FROM transactions t WHERE LOWER(t.email) = a.email AND t.status = 'approved'
            )
            GROUP BY 1
            ORDER BY 2 DESC
        `);
        console.table(r.rows);
    }

    await c.end();
    console.log('\n✓ done');
})().catch(e => { console.error(e); process.exit(1); });
