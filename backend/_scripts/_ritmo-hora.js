'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const r = await pool.query(`SELECT date_trunc('hour', checked_at) h, count(*)::int n
                                  FROM email_validation WHERE checked_at > now() - interval '8 hours'
                                 GROUP BY 1 ORDER BY 1`);
    console.log('\nvalidações por hora (UTC)\n');
    for (const x of r.rows) console.log('   ' + x.h.toISOString().slice(0, 16) + '  ' + String(x.n).padStart(6));
    const f = await pool.query(`SELECT count(*)::int n FROM (
        SELECT DISTINCT lower(l.email) e FROM leads l
         WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
           AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=lower(l.email))
           AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=lower(l.email))) x`);
    console.log('\n   faltam: ' + f.rows[0].n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
