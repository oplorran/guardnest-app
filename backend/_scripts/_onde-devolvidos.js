'use strict';
// READ-ONLY. Por qual categoria os devolvidos estao recebendo? E onde a
// ordenacao precisa entrar de verdade.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nENVIOS desde 1º/set por categoria: devolvido x resto\n');
    for (const r of await q(`
        SELECT d.category,
               count(*) FILTER (WHERE dv.email IS NOT NULL)::int devolvidos,
               count(*) FILTER (WHERE dv.email IS NULL)::int resto,
               count(*)::int total
          FROM email_dispatch_log d
          LEFT JOIN resend_suppressions_devolvidos dv ON dv.email = d.email
         WHERE d.status='sent' AND d.sent_at >= '2026-09-01'::date
         GROUP BY 1 ORDER BY 4 DESC LIMIT 15`)) {
        const pct = r.total ? (100 * r.devolvidos / r.total).toFixed(0) : '0';
        console.log('   ' + r.category.padEnd(28) + 'devolvidos=' + String(r.devolvidos).padStart(6) +
            '  (' + String(pct).padStart(3) + '%)   resto=' + String(r.resto).padStart(6) +
            '   total=' + String(r.total).padStart(6));
    }

    console.log('\nQuantos devolvidos ainda NÃO receberam nada (fila futura)?\n');
    const r = await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log d
                    WHERE d.email = v.email AND d.sent_at >= '2026-09-01'::date))::int nao_tocados
          FROM resend_suppressions_devolvidos v`);
    console.log('   devolvidos no total: ' + r[0].total + '   ainda não tocados: ' + r[0].nao_tocados);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
