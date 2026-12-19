require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at::date d,
               COUNT(*) FILTER (WHERE body::jsonb ? '_paggins') via_paggins,
               COUNT(*) FILTER (WHERE NOT (body::jsonb ? '_paggins')) via_pp_nativa,
               COUNT(*) FILTER (WHERE body::jsonb->>'sale_status_enum' = '2') paid,
               COUNT(*) FILTER (WHERE body::jsonb->>'sale_status_enum' = '7') refund
          FROM postback_logs
         WHERE content_type = 'perfectpay_webhook' AND created_at > now() - interval '8 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('dia | via_paggins | via_PP_nativa | paid | refund');
    rows.forEach(r => console.log(r.d.toISOString().slice(0,10), '|', r.via_paggins, '|', r.via_pp_nativa, '|', r.paid, '|', r.refund));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
