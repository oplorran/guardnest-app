require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows: h } = await pool.query(`
        SELECT t.transaction_id, t.status, t.product, t.created_at, t.value,
               t.raw_data->'_paggins'->'data'->>'affiliateCode' ac,
               t.raw_data->'_origemRenovacao'->>'affiliateCode' acOrg,
               (SELECT jsonb_array_length(coalesce(t.raw_data->'commission','[]'::jsonb))) comm_n,
               c.pixel_id, c.pixel_name, c.capi_success, c.has_fbc, c.match_method
          FROM transactions t
          LEFT JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
         WHERE t.created_at > now() - interval '30 hours'
           AND t.raw_data::text ILIKE '%GABRIE9726%'
         ORDER BY t.created_at DESC`);
    console.log('--- ultimas 30h com o codigo:', h.length, '---');
    h.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id, r.status,
        (r.product||'-').slice(0,24), 'R$'+r.value, 'ac=' + (r.ac||'-'), 'acOrg=' + (r.acOrg||'-'),
        'commN=' + r.comm_n, 'px=' + (r.pixel_id||'nenhum'), (r.pixel_name||''), 'fbc=' + r.has_fbc, 'm=' + (r.match_method||'-')));

    const { rows: t } = await pool.query(`
        SELECT COUNT(*) n FROM transactions WHERE created_at > now() - interval '30 hours'`);
    const { rows: s } = await pool.query(`
        SELECT COUNT(*) n FROM transactions WHERE created_at > now() - interval '30 hours'
           AND raw_data::text ILIKE '%GABRIE9726%'`);
    console.log('\ntotal tx 30h:', t[0].n, '| com codigo dele:', s[0].n);
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
