require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const ids = ['PP_PG_63683', 'PP_PG_63701', 'PP_PG_63705', 'PP_PG_63730'];
    const { rows } = await pool.query(`
        SELECT transaction_id, pixel_id, pixel_name, capi_success, fb_events_received,
               event_id, has_email, has_fbc, has_fbp, has_ip, has_user_agent, has_external_id,
               event_source_url, capi_response
          FROM capi_purchase_logs WHERE transaction_id = ANY($1) ORDER BY created_at`, [ids]);
    for (const r of rows) {
        console.log('\n==', r.transaction_id, '| px=' + r.pixel_id, '| recv=' + r.fb_events_received, '| ok=' + r.capi_success);
        console.log('   ev_id:', r.event_id);
        console.log('   em/fbc/fbp/ip/ua/ext:', r.has_email, r.has_fbc, r.has_fbp, r.has_ip, r.has_user_agent, r.has_external_id);
        console.log('   url:', r.event_source_url);
        console.log('   resposta:', String(r.capi_response).slice(0, 800));
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
