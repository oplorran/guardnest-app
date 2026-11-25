const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const EMAIL = 'nigorasharripova0010@gmail.com';
const EMAIL2 = 'nigorasharipova0010@gmail.com'; // typo no lead
const OID = '38997'; // globalOrderId

(async () => {
    // 1. transactions
    console.log('=== transactions ===');
    const t = await p.query(
        "SELECT transaction_id, email, product, value, status, funnel_source, funnel_language, created_at FROM transactions WHERE email = $1 OR email = $2 OR transaction_id LIKE '%38997%' ORDER BY created_at DESC LIMIT 10",
        [EMAIL, EMAIL2]
    );
    if (t.rows.length) t.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    // 2. postback_logs (webhook chegou?)
    console.log('\n=== postback_logs (paggins) ===');
    const pl = await p.query(
        "SELECT id, content_type, created_at, substring(body::text, 1, 500) AS body_start FROM postback_logs WHERE content_type = 'paggins_webhook' AND body::text LIKE '%nigorasharripova%' ORDER BY created_at DESC LIMIT 5"
    );
    if (pl.rows.length) pl.rows.forEach(r => console.log(JSON.stringify(r)));
    else {
        console.log('  (nenhum com esse email)');
        // busca por globalOrderId
        const pl2 = await p.query(
            "SELECT id, content_type, created_at, substring(body::text, 1, 500) AS body_start FROM postback_logs WHERE content_type = 'paggins_webhook' AND body::text LIKE '%38997%' ORDER BY created_at DESC LIMIT 5"
        );
        if (pl2.rows.length) { console.log('  por orderId:'); pl2.rows.forEach(r => console.log(JSON.stringify(r))); }
        else console.log('  (nenhum com orderId 38997)');
    }

    // 3. capi_purchase_logs recentes
    console.log('\n=== capi_purchase_logs (ultimos 5) ===');
    const cp = await p.query('SELECT transaction_id, email, pixel_id, capi_success, fb_events_received, match_method, created_at FROM capi_purchase_logs ORDER BY created_at DESC LIMIT 5');
    if (cp.rows.length) cp.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    // 4. insta_stalker_leads com esse visitor
    console.log('\n=== insta_stalker_leads ===');
    const isl = await p.query('SELECT id, visitor_id, email, ad_pixel, page_url, created_at FROM insta_stalker_leads WHERE visitor_id = $1 OR email = $2 OR email = $3 ORDER BY created_at DESC LIMIT 3', ['v_1795630869073_mwrjv7e1z', EMAIL, EMAIL2]);
    if (isl.rows.length) isl.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
