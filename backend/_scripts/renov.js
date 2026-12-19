require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at::date dia,
               (raw_data->'_paggins'->'data'->>'isSubscriptionRenewal') renov,
               jsonb_array_length(coalesce(raw_data->'commission','[]'::jsonb)) comm_n,
               (raw_data->'_paggins'->'data'->>'affiliateCode') ac,
               (raw_data->'_origemRenovacao'->>'affiliateCode') acOrg,
               COUNT(*) n
          FROM transactions
         WHERE created_at > now() - interval '8 days'
           AND raw_data::text ILIKE '%GABRIE9726%'
         GROUP BY 1,2,3,4,5 ORDER BY 1 DESC`).catch(e => { console.log('err', e.message); return { rows: [] }; });
    console.log('dia | renov | commN | ac | acOrg | n');
    rows.forEach(r => console.log(r.dia.toISOString().slice(0,10), '|', r.renov, '|', r.comm_n, '|', r.ac || '-', '|', r.acOrg || '-', '|', r.n));

    const { rows: full } = await pool.query(`
        SELECT transaction_id, raw_data->'_origemRenovacao' AS o
          FROM transactions WHERE transaction_id IN ('PP_PG_63763','PP_PG_63748','PP_PG_63737','PP_PG_63730')`);
    console.log('\n--- _origemRenovacao completo ---');
    full.forEach(r => console.log(r.transaction_id, JSON.stringify(r.o)));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
