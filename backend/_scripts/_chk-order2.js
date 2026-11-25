const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const VID = 'v_1795630869073_mwrjv7e1z';
const EMAIL = 'nigorasharripova0010@gmail.com';

(async () => {
    // leads
    console.log('=== leads ===');
    const l = await p.query('SELECT * FROM leads WHERE visitor_id = $1 OR email = $2 ORDER BY created_at DESC LIMIT 3', [VID, EMAIL]);
    if (l.rows.length) l.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    // funnel_events com page_url
    console.log('\n=== funnel_events ===');
    const cols = await p.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'funnel_events' ORDER BY ordinal_position");
    console.log('cols:', cols.rows.map(x => x.column_name).join(', '));
    const e = await p.query('SELECT * FROM funnel_events WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 10', [VID]);
    if (e.rows.length) e.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    // capi_purchase_logs por transaction_id ou produto
    console.log('\n=== capi_purchase_logs recentes (produto 2027) ===');
    const cp = await p.query("SELECT transaction_id, email, pixel_id, pixel_name, capi_success, fb_events_received, event_source_url, match_method, created_at FROM capi_purchase_logs WHERE product ILIKE '%2027%' ORDER BY created_at DESC LIMIT 5");
    if (cp.rows.length) cp.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
