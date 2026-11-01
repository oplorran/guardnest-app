'use strict';
// READ-ONLY. O disparo de hoje esta no ritmo de ontem ou empacou?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const TZ = 'America/Sao_Paulo';
(async () => {
    const r = await pool.query(`
        SELECT extract(hour FROM (sent_at AT TIME ZONE $1))::int h,
               count(*) FILTER (WHERE (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date)::int hoje,
               count(*) FILTER (WHERE (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1)::int ontem
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now() - interval '2 days'
         GROUP BY 1 ORDER BY 1`, [TZ]);
    console.log('\nENVIOS por hora — hoje x ontem\n');
    console.log('   hora     hoje    ontem');
    let ah = 0, ao = 0;
    for (const x of r.rows) {
        ah += x.hoje; ao += x.ontem;
        console.log('   ' + String(x.h).padStart(2) + 'h   ' + String(x.hoje).padStart(6) +
            '   ' + String(x.ontem).padStart(6) + '     acum: ' + String(ah).padStart(6) + ' / ' + ao);
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
