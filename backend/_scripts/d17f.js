require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        WITH ren AS (
            SELECT transaction_id,
                   raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'originOrderId' oid,
                   raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'subscriptionId' sid,
                   (raw_data->'_origemRenovacao') IS NOT NULL temCarimbo
              FROM transactions WHERE created_at > now() - interval '7 days'
        )
        SELECT COUNT(*) total,
               COUNT(*) FILTER (WHERE oid IS NOT NULL) com_oid,
               COUNT(*) FILTER (WHERE temCarimbo) com_carimbo,
               COUNT(*) FILTER (WHERE oid IS NOT NULL AND NOT EXISTS (
                   SELECT 1 FROM transactions t WHERE t.raw_data->'_paggins'->'data'->>'orderId' = ren.oid)) oid_orfao
          FROM ren`);
    console.log(JSON.stringify(rows[0], null, 1));

    const { rows: s } = await pool.query(`
        SELECT raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'subscriptionId' sid,
               MIN(created_at) primeira, COUNT(*) n
          FROM transactions
         WHERE raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal' IS NOT NULL
           AND created_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY n DESC LIMIT 5`);
    console.log('\n--- assinatura: desde quando repete ---');
    s.forEach(r => console.log(String(r.sid).slice(0, 12), '| desde', r.primeira.toISOString().slice(0, 16), '| n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
