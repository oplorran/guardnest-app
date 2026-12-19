require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT t.transaction_id, t.status, t.product, t.created_at, t.value, t.funnel_source,
               t.raw_data->'_paggins'->'data'->>'affiliateCode' ac,
               (SELECT string_agg(DISTINCT (c->>'affiliation_code'), ',') FROM jsonb_array_elements(coalesce(t.raw_data->'commission','[]'::jsonb)) c) comm,
               (t.raw_data->'_paggins'->'data'->>'src') src,
               (t.raw_data->'_paggins'->'data'->>'sck') sck,
               (t.raw_data->'_paggins'->'data'->>'utm_source') utm,
               (t.raw_data->'_paggins'->'data') AS d
          FROM transactions t
         WHERE t.created_at > now() - interval '30 hours'
         ORDER BY t.created_at DESC`);
    console.log('total:', rows.length);
    rows.forEach(r => console.log('\n', r.created_at.toISOString().slice(5,16), r.transaction_id, r.status,
        (r.product||'-').slice(0,26), 'R$'+r.value, 'fonte=' + (r.funnel_source||'-'),
        'ac=' + (r.ac||'-'), 'comm=' + (r.comm||'-'), 'src=' + (r.src||'-'), 'sck=' + (r.sck||'-'), 'utm=' + (r.utm||'-')));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
