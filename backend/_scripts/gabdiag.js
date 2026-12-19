require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const cod = 'GABRIE9726';
    const { rows } = await pool.query(`
        SELECT t.id, t.transaction_id, t.status, t.product, t.value, t.created_at,
               t.fbc, t.funnel_language, t.funnel_source,
               t.raw_data->'_paggins'->'data'->>'affiliateCode' AS ac,
               t.raw_data->'_origemRenovacao'->>'affiliateCode' AS ac_origem,
               t.raw_data->'_paggins'->'data'->>'utm_source' AS utm,
               t.raw_data->'_origemRenovacao'->'data'->>'utm_source' AS utm_origem,
               c.capi_success, c.pixel_id, c.pixel_name, c.match_method
          FROM transactions t
          LEFT JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
         WHERE (t.raw_data->'_paggins'->'data'->>'affiliateCode' = $1
             OR t.raw_data->'_origemRenovacao'->>'affiliateCode' = $1
             OR t.raw_data::text ILIKE '%' || $1 || '%')
           AND t.created_at > now() - interval '10 days'
         ORDER BY t.created_at DESC`, [cod]);
    console.log('TOTAL:', rows.length);
    rows.forEach((r) => {
        let log = 'SEM_LOG';
        if (r.pixel_name && String(r.pixel_name).includes('SKIPPED')) log = 'SKIP';
        else if (r.capi_success === true) log = 'OK ' + r.pixel_id + ' ' + (r.pixel_name || '');
        else if (r.capi_success === false) log = 'FAIL';
        console.log([r.created_at.toISOString().slice(5, 16), r.transaction_id, r.status,
            (r.product || '-').slice(0, 22), r.funnel_source || '-', r.funnel_language || '-',
            'ac=' + (r.ac || 'null'), 'acOrg=' + (r.ac_origem || '-'),
            'utm=' + (r.utm || r.utm_origem || '-'), 'fb=' + (r.fbc ? 'Y' : 'N'),
            'log=' + log].join(' | '));
    });
    await pool.end();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
