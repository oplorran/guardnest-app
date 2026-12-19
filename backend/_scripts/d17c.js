require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    for (const id of ['PP_PG_63685', 'PP_PG_63736', 'PP_PG_63707', 'PP_PG_63687', 'PP_PG_63724']) {
        const { rows } = await pool.query(`SELECT raw_data FROM transactions WHERE transaction_id=$1`, [id]);
        if (!rows.length) continue;
        const d = (rows[0].raw_data._paggins && rows[0].raw_data._paggins.data) || {};
        const r = (d.conversionData || {}).subscriptionRenewal || {};
        console.log(id,
            '| originOrderId=' + (r.originOrderId || 'AUSENTE'),
            '| resolvedBy=' + (r.originOrderResolvedBy || '-'),
            '| affiliatePlan=' + JSON.stringify(r.affiliatePlan));
    }

    console.log('\n--- origem por orderId existe? ---');
    const { rows: o } = await pool.query(`
        SELECT t.transaction_id, t.status, t.raw_data->'_paggins'->'data'->>'orderId' oid,
               jsonb_array_length(coalesce(t.raw_data->'commission','[]'::jsonb)) cn
          FROM transactions t
         WHERE t.raw_data->'_paggins'->'data'->>'orderId' IN (
             SELECT raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'originOrderId'
               FROM transactions WHERE transaction_id IN ('PP_PG_63685','PP_PG_63736','PP_PG_63707'))`);
    o.forEach(r => console.log(r.transaction_id, r.status, 'oid=' + r.oid, 'commN=' + r.cn));
    if (!o.length) console.log('NENHUMA origem encontrada por orderId');
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
