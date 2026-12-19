require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT c.pixel_id, c.pixel_name, c.fb_events_received,
               (t.raw_data->'_paggins'->'data'->>'affiliateCode') ac,
               (t.raw_data->'_origemRenovacao'->>'affiliateCode') acOrg,
               COUNT(*) n
          FROM transactions t JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
         WHERE t.created_at >= '2026-12-17T00:00:00Z' AND t.created_at < '2026-12-18T00:00:00Z'
           AND c.capi_success = true
         GROUP BY 1,2,3,4,5 ORDER BY n DESC`);
    console.log('--- destino dos envios de 17/12 ---');
    rows.forEach(r => console.log((r.pixel_name || '-').slice(0, 30), '| px=' + r.pixel_id, '| recv=' + r.fb_events_received, '| n=' + r.n, '| ac=' + (r.ac || r.acOrg || '-')));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
