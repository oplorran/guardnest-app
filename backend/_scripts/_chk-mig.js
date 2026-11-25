const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const EMAIL = 'miguelppillas@gmail.com';
const VID = 'insta_1795633954180_3yxs0ohfe';
const OID = '39013';

(async () => {
    console.log('=== capi_purchase_logs ===');
    const cp = await p.query(
        "SELECT transaction_id, email, pixel_id, pixel_name, capi_success, fb_events_received, match_method, value, currency, created_at FROM capi_purchase_logs WHERE email = $1 OR transaction_id LIKE $2 ORDER BY created_at DESC LIMIT 10",
        [EMAIL, `%${OID}%`]
    );
    if (cp.rows.length) cp.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    console.log('\n=== transactions ===');
    const t = await p.query(
        "SELECT transaction_id, email, product, value, status, funnel_language, created_at FROM transactions WHERE email = $1 OR transaction_id LIKE $2 ORDER BY created_at DESC LIMIT 10",
        [EMAIL, `%${OID}%`]
    );
    if (t.rows.length) t.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    console.log('\n=== leads ===');
    const l = await p.query(
        "SELECT visitor_id, email, ad_pixel, funnel_source, funnel_language, fbc, fbp, created_at FROM leads WHERE email = $1 OR visitor_id = $2 ORDER BY created_at DESC LIMIT 3",
        [EMAIL, VID]
    );
    if (l.rows.length) l.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    console.log('\n=== insta_stalker_leads ===');
    const isl = await p.query(
        "SELECT id, visitor_id, email, ad_pixel, created_at FROM insta_stalker_leads WHERE email = $1 OR visitor_id = $2 ORDER BY created_at DESC LIMIT 3",
        [EMAIL, VID]
    );
    if (isl.rows.length) isl.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
