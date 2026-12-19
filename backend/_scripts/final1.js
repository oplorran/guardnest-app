require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const codes = ['PP_PG_33435','PP_PG_62473','PP_PG_63614','PP_PG_44186','PP_PG_62940','PP_PG_63253','PP_PG_61841'];
    const { rows } = await pool.query(`
        SELECT transaction_id, created_at, status,
               (raw_data->'_paggins'->'data'->>'date_created') vendaEm,
               (SELECT COUNT(*) FROM capi_purchase_logs c WHERE c.transaction_id = t.transaction_id) logs
          FROM transactions t WHERE transaction_id = ANY($1) ORDER BY created_at`, [codes]);
    console.log('--- codigos dos postbacks de hoje: existem? ---');
    rows.forEach(r => console.log(r.transaction_id, '| criada=' + r.created_at.toISOString().slice(5,16),
        '| vendaEm=' + String(r.vendaEm).slice(0,16), '| st=' + r.status, '| logs=' + r.logs));

    const { rows: q } = await pool.query(`
        SELECT transaction_id, created_at,
               (raw_data->'_paggins'->'data'->>'date_created') vendaEm
          FROM transactions WHERE transaction_id BETWEEN 'PP_PG_63734' AND 'PP_PG_63763'
         ORDER BY transaction_id`);
    console.log('\n--- criada vs data real da venda (lote das 12:00) ---');
    q.forEach(r => console.log(r.transaction_id, '| criada=' + r.created_at.toISOString().slice(5,16), '| vendaReal=' + String(r.vendaEm).slice(0,16)));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
