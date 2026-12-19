require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id,
               raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'originOrderId' oid,
               (raw_data->'_origemRenovacao') IS NOT NULL carimbo
          FROM transactions
         WHERE created_at > now() - interval '48 hours'
           AND raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal' IS NOT NULL
         ORDER BY created_at DESC`);
    console.log('renovacoes 48h:', rows.length,
        '| com originOrderId:', rows.filter(r => r.oid).length,
        '| com carimbo:', rows.filter(r => r.carimbo).length);

    let orfaos = 0;
    for (const r of rows) {
        if (!r.oid) continue;
        const { rows: e } = await pool.query(
            `SELECT 1 FROM transactions WHERE raw_data->'_paggins'->'data'->>'orderId' = $1 LIMIT 1`, [r.oid]);
        if (!e.length) orfaos++;
    }
    console.log('originOrderId SEM origem no banco:', orfaos, 'de', rows.filter(r => r.oid).length);
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
