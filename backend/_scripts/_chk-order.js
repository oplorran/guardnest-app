const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const VID = 'v_1795630869073_mwrjv7e1z';
const EMAIL = 'nigorasharripova0010@gmail.com';

(async () => {
    // schema das tabelas
    const schema = async (tbl) => {
        const r = await p.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position", [tbl]);
        return r.rows.map(x => x.column_name);
    };

    const cplCols = await schema('capi_purchase_logs');
    console.log('capi_purchase_logs cols:', cplCols.join(', '));

    // capi_purchase_logs - busca por visitor_id ou email
    console.log('\n=== capi_purchase_logs ===');
    const vidCol = cplCols.includes('visitor_id') ? 'visitor_id' : null;
    const emailCol = cplCols.includes('email') ? 'email' : null;
    if (vidCol) {
        const c = await p.query('SELECT * FROM capi_purchase_logs WHERE visitor_id = $1 OR email = $2 ORDER BY created_at DESC LIMIT 5', [VID, EMAIL]);
        if (c.rows.length) c.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum registro)');
    } else {
        const c = await p.query('SELECT * FROM capi_purchase_logs WHERE email = $1 ORDER BY created_at DESC LIMIT 5', [EMAIL]);
        if (c.rows.length) c.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum registro)');
    }

    // listar tabelas relevantes
    console.log('\n=== tabelas com lead/event/funnel ===');
    const tbls = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE '%lead%' OR table_name LIKE '%event%' OR table_name LIKE '%funnel%' OR table_name LIKE '%transaction%' OR table_name LIKE '%whatsapp%' OR table_name LIKE '%insta%') ORDER BY table_name");
    tbls.rows.forEach(x => console.log(' ', x.table_name));

    // whatsapp_leads
    console.log('\n=== whatsapp_leads ===');
    try {
        const l = await p.query('SELECT * FROM whatsapp_leads WHERE visitor_id = $1 OR email = $2 ORDER BY created_at DESC LIMIT 3', [VID, EMAIL]);
        if (l.rows.length) l.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum lead)');
    } catch (_) { console.log('  (tabela não existe)'); }

    // insta_stalker_leads
    console.log('\n=== insta_stalker_leads ===');
    try {
        const l = await p.query('SELECT * FROM insta_stalker_leads WHERE visitor_id = $1 OR email = $2 ORDER BY created_at DESC LIMIT 3', [VID, EMAIL]);
        if (l.rows.length) l.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum lead)');
    } catch (_) { console.log('  (tabela não existe)'); }

    // transactions
    console.log('\n=== transactions (email) ===');
    try {
        const t = await p.query("SELECT * FROM transactions WHERE email = $1 ORDER BY created_at DESC LIMIT 5", [EMAIL]);
        if (t.rows.length) t.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum)');
    } catch (_) { console.log('  (tabela não existe)'); }

    // capi_event_logs
    console.log('\n=== capi_event_logs ===');
    const celCols = await schema('capi_event_logs');
    console.log('cols:', celCols.join(', '));
    if (celCols.includes('visitor_id')) {
        const ev = await p.query('SELECT * FROM capi_event_logs WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 8', [VID]);
        if (ev.rows.length) ev.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum log)');
    } else if (celCols.includes('email')) {
        const ev = await p.query('SELECT * FROM capi_event_logs WHERE email = $1 ORDER BY created_at DESC LIMIT 8', [EMAIL]);
        if (ev.rows.length) ev.rows.forEach(r => console.log(JSON.stringify(r)));
        else console.log('  (nenhum log)');
    } else {
        console.log('  (sem coluna visitor_id ou email)');
    }

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
