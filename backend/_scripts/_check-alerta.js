'use strict';
// READ-ONLY. O alerta diário de perda já disparou desde o deploy?
const { Pool } = require('pg');
(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    const ev = await pool.query(`
        SELECT created_at::text quando, meta
          FROM support_events WHERE action='alerta_perda'
         ORDER BY created_at DESC LIMIT 5`);
    console.log('\n— disparos do alerta de perda');
    if (!ev.rows.length) console.log('   NENHUM ainda');
    for (const r of ev.rows) console.log('   ' + r.quando + '  ' + JSON.stringify(r.meta));

    console.log('\n— hora atual em UTC: ' + new Date().getUTCHours() + 'h (o alerta dispara a partir das 12h UTC)');

    const tent = await pool.query(`
        SELECT count(*) FILTER (WHERE d=1) ontem
          FROM (SELECT (CURRENT_DATE - created_at::date) d FROM refund_requests
                 WHERE source IN ('perfectpay','monetizze')
                   AND created_at > now() - interval '3 days') x`);
    console.log('— casos de ontem para reportar: ' + tent.rows[0].ontem);
    await pool.end();
})();
