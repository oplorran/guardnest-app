require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id, pixel_id, event_id, capi_success, fb_events_received, capi_response, created_at
          FROM capi_purchase_logs
         WHERE pixel_id = '2620244388495518' AND created_at > now() - interval '10 days'
         ORDER BY created_at DESC LIMIT 5`);
    rows.forEach(r => console.log('\n==', r.transaction_id, 'ev=', r.event_id, 'recv=', r.fb_events_received,
        '\n', JSON.stringify(r.capi_response)));

    const { rows: c } = await pool.query(`
        SELECT transaction_id, product, value FROM capi_purchase_logs
         WHERE pixel_name = 'SKIPPED_CREDIT' AND created_at > now() - interval '10 days'
         LIMIT 8`);
    console.log('\n--- amostra SKIPPED_CREDIT ---');
    c.forEach(r => console.log(r.transaction_id, '|', r.product, '|', r.value));

    const { rows: n } = await pool.query(`
        SELECT product, COUNT(*) n FROM capi_purchase_logs
         WHERE pixel_name = 'SKIPPED_NOT_META' AND created_at > now() - interval '10 days'
         GROUP BY 1 ORDER BY n DESC LIMIT 8`);
    console.log('\n--- SKIPPED_NOT_META por produto ---');
    n.forEach(r => console.log(r.product, '=>', r.n));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
