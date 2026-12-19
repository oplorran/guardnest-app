require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const ini = '2026-12-17T00:00:00Z', fim = '2026-12-18T00:00:00Z';
    const { rows } = await pool.query(`
        SELECT t.transaction_id, t.status, t.created_at, t.funnel_source,
               (t.raw_data->'_paggins'->'data'->>'affiliateCode') ac,
               (t.raw_data->'_origemRenovacao'->>'affiliateCode') acOrg,
               (t.raw_data->'_origemRenovacao'->>'utm_source') utmO,
               (t.raw_data->'fbc'->>'value') fbc,
               (t.raw_data->'_origemRenovacao'->>'fbc') fbcO,
               (t.raw_data->'_paggins'->'data'->>'isSubscriptionRenewal') renov,
               c.pixel_id, c.pixel_name, c.capi_success, c.fb_events_received
          FROM transactions t
          LEFT JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
         WHERE t.created_at >= $1 AND t.created_at < $2
         ORDER BY t.created_at`, [ini, fim]);
    console.log('total 17/12:', rows.length);
    const ok = rows.filter(r => r.capi_success === true && r.fb_events_received > 0);
    const skip = rows.filter(r => r.pixel_name && String(r.pixel_name).includes('SKIPPED'));
    const semLog = rows.filter(r => !r.pixel_name);
    console.log('ENVIADOS ok:', ok.length, '| SKIPPED:', skip.length, '| SEM LOG:', semLog.length);
    console.log('\n--- SKIPPED / SEM LOG ---');
    [...skip, ...semLog].forEach(r => console.log(r.transaction_id, r.status,
        'renov=' + r.renov, 'ac=' + (r.ac || '-'), 'acOrg=' + (r.acOrg || '-'),
        'utmO=' + (r.utmO || '-'), 'fbc=' + (r.fbc ? 'Y' : r.fbcO ? 'Y(orig)' : 'N'),
        '|', r.pixel_name || 'SEM_LOG'));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
