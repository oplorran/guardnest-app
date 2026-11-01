'use strict';
// READ-ONLY. De onde vem cada envio: categoria x numero do e-mail x idioma.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const r = await pool.query(`
        SELECT category, email_num, language, count(*)::int n,
               max(sent_at)::date ultimo
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now()-interval '7 days'
         GROUP BY 1,2,3 ORDER BY 4 DESC`);
    console.log('\n   ' + 'categoria'.padEnd(30) + '#'.padStart(3) + 'idioma'.padStart(8) +
        'envios'.padStart(9) + '  último');
    for (const x of r.rows) {
        console.log('   ' + String(x.category).padEnd(30) + String(x.email_num).padStart(3) +
            String(x.language || '-').padStart(8) + String(x.n).padStart(9) +
            '  ' + x.ultimo.toISOString().slice(0, 10));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
