require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT t.transaction_id, t.status, t.created_at, t.value, t.product, t.funnel_source,
               (t.raw_data->'_paggins'->'data'->>'affiliateCode') ac,
               (t.raw_data->'_origemRenovacao'->>'affiliateCode') acOrg,
               (t.raw_data->'_paggins'->'data'->>'isSubscriptionRenewal') renov,
               (t.raw_data->'_origemRenovacao'->>'utm_source') utmO,
               (t.raw_data->'fbc'->>'value') fbc,
               (t.raw_data->'_origemRenovacao'->>'fbc') fbcO,
               c.pixel_id, c.pixel_name, c.capi_success
          FROM transactions t
          LEFT JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
         WHERE t.created_at >= '2026-12-17T00:00:00Z' AND t.created_at < '2026-12-18T00:00:00Z'
           AND t.raw_data::text ILIKE '%GABRIE9726%'
         ORDER BY t.created_at`);
    console.log('vendas com o codigo dele em 17/12:', rows.length);
    rows.forEach(r => {
        const log = r.pixel_name && String(r.pixel_name).includes('SKIPPED') ? 'SKIP'
            : r.capi_success === true ? 'OK ' + r.pixel_id + ' ' + (r.pixel_name || '')
            : r.capi_success === false ? 'FAIL' : 'SEM_LOG';
        console.log([r.created_at.toISOString().slice(11, 16), r.transaction_id, r.status,
            'R$' + r.value, (r.product || '-').slice(0, 22), 'renov=' + (r.renov || '-'),
            'ac=' + (r.ac || 'null'), 'acOrg=' + (r.acOrg || '-'),
            'utmO=' + (r.utmO || '-'), 'fb=' + (r.fbc || r.fbcO ? 'Y' : 'N'), '| ' + log].join(' | '));
    });
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
