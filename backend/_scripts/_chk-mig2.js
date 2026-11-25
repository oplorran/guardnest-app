const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const EMAIL = 'miguelppillas@gmail.com';
const EMAIL2 = 'miguelpillas@gmail.com';
const TXN = 'PP_PG_39013';

(async () => {
    // skipped?
    console.log('=== capi_purchase_logs (skipped/all) ===');
    const cp = await p.query(
        "SELECT * FROM capi_purchase_logs WHERE transaction_id = $1 OR email = $2 OR email = $3 ORDER BY created_at DESC LIMIT 5",
        [TXN, EMAIL, EMAIL2]
    );
    if (cp.rows.length) cp.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum — CAPI nunca logado)');

    // Tabelas de skip
    console.log('\n=== tabelas com skip/skipped ===');
    const tbls = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE '%skip%'");
    tbls.rows.forEach(r => console.log(' ', r.table_name));

    // capi_purchase_logs com match_method = skipped
    console.log('\n=== capi_purchase_logs skipped recentes ===');
    const sk = await p.query("SELECT transaction_id, email, match_method, created_at FROM capi_purchase_logs WHERE match_method LIKE '%skip%' ORDER BY created_at DESC LIMIT 5");
    if (sk.rows.length) sk.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum skip)');

    // ultimos capi_purchase_logs (qualquer)
    console.log('\n=== capi_purchase_logs ultimos 10 ===');
    const all = await p.query("SELECT transaction_id, email, pixel_id, capi_success, fb_events_received, match_method, created_at FROM capi_purchase_logs ORDER BY created_at DESC LIMIT 10");
    all.rows.forEach(r => console.log(JSON.stringify(r)));

    // postback_logs para Mig
    console.log('\n=== postback_logs Mig ===');
    const pl = await p.query(
        "SELECT id, created_at, substring(body::text, 1, 300) AS excerpt FROM postback_logs WHERE body::text LIKE '%miguelpillas%' OR body::text LIKE '%miguelppillas%' ORDER BY created_at DESC LIMIT 5"
    );
    if (pl.rows.length) pl.rows.forEach(r => console.log(JSON.stringify(r)));
    else console.log('  (nenhum)');

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
