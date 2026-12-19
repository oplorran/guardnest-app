require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const ids = ['b0853888-eb53-4aa3-9cac-a7d40e92b4c9','94c79a97-1823-41ce-add9-2a10ff296a2d','3a097040-d7c8-4f50-b354-9e7cd57a12bb'];
    for (const id of ids) {
        const { rows } = await pool.query(`
            SELECT transaction_id, status, created_at,
                   (SELECT 1 FROM transactions x WHERE x.raw_data::text ILIKE '%' || $1 || '%' LIMIT 1) existe
              FROM transactions WHERE raw_data::text ILIKE '%' || $1 || '%' LIMIT 3`, [id]);
        console.log('\norigem', id, '=> linhas:', rows.length);
        rows.forEach(r => console.log('   achou:', r.transaction_id, r.status));

        const { rows: n } = await pool.query(`
            SELECT COUNT(*) n FROM transactions
             WHERE raw_data::text ILIKE '%' || $1 || '%'`, [id]);
        console.log('   ocorrencias no banco:', n[0].n);
    }

    const { rows: t } = await pool.query(`
        SELECT COUNT(*) n FROM transactions WHERE transaction_id LIKE 'PP_PG_%'`);
    console.log('\ntotal PP_PG:', t[0].n);

    const { rows: u } = await pool.query(`
        SELECT transaction_id, status, raw_data->'_paggins'->'data'->>'orderId' oid
          FROM transactions
         WHERE transaction_id IN ('PP_PG_63685')
         LIMIT 1`);
    console.log('63685 orderId gravado:', u[0] && u[0].oid);
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
