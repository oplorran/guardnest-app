require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id, status, product, created_at FROM transactions
         WHERE transaction_id LIKE 'PP_PG_%' AND length(transaction_id) > 20
         ORDER BY created_at DESC LIMIT 10`);
    console.log('--- transactions com id UUID (criadas pelo caminho Paggins?) ---');
    rows.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id, r.status, (r.product||'-').slice(0,24)));

    const { rows: c } = await pool.query(`
        SELECT COUNT(*) n FROM transactions WHERE transaction_id LIKE 'PP_PG_%' AND length(transaction_id) > 20`);
    console.log('\ntotal com UUID:', c[0].n);

    const { rows: m } = await pool.query(`
        SELECT raw_data->'_paggins'->'data'->>'orderId' oid,
               raw_data->'_paggins'->'data'->>'globalOrderId' goid,
               raw_data->'_paggins'->'data'->>'code' code, count(*) n
          FROM transactions WHERE transaction_id IN ('PP_PG_63614','PP_PG_62473')
         GROUP BY 1,2,3`);
    console.log('\n--- venda existente: qual id ela usa? ---');
    m.forEach(r => console.log('orderId=' + r.oid, '| globalOrderId=' + r.goid, '| code=' + r.code));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
