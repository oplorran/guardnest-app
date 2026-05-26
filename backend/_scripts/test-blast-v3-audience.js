/* eslint-disable */
// Testa a query de audiencia do blast-v3 (sem disparar nada).
// Roda: railway run -- node backend/_scripts/test-blast-v3-audience.js
const { Client } = require('pg');

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const banner = (s) => console.log(`\n━━━ ${s} ━━━`);

    function getLanguageVariants(lang) {
        if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
        if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
        return [lang];
    }

    for (const language of ['en', 'es']) {
        for (const emailNum of [1, 2, 3]) {
            const variants = getLanguageVariants(language);
            const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
            const params = [...variants, emailNum];
            const emailNumIdx = `$${variants.length + 1}`;

            const sql = `
                WITH non_buyers AS (
                    SELECT DISTINCT LOWER(l.email) AS email FROM leads l
                    WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${placeholders})
                    UNION
                    SELECT DISTINCT LOWER(t.email) AS email FROM transactions t
                    WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${placeholders})
                      AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
                )
                SELECT COUNT(*)::int AS count FROM non_buyers nb
                WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE LOWER(t.email) = nb.email AND t.status = 'approved')
                AND NOT EXISTS (
                    SELECT 1 FROM email_dispatch_log d
                    WHERE LOWER(d.email) = nb.email
                      AND d.category = 'blast_recovery_v3'
                      AND d.language = '${language}'
                      AND d.email_num = ${emailNumIdx}
                )
            `;
            const r = await c.query(sql, params);
            console.log(`  ${language.toUpperCase()} email#${emailNum} → audience: ${r.rows[0].count}`);
        }
    }

    banner('Confirmacao: nenhum disparo blast_recovery_v3 ainda no log');
    {
        const r = await c.query(`SELECT COUNT(*)::int as count FROM email_dispatch_log WHERE category = 'blast_recovery_v3'`);
        console.log(`  total blast_recovery_v3 no log: ${r.rows[0].count}`);
    }

    await c.end();
    console.log('\n✓ done');
})().catch(e => { console.error(e); process.exit(1); });
