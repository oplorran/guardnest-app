require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows: l } = await pool.query(`
        SELECT created_at::date d, COUNT(*) n FROM leads
         WHERE created_at > now() - interval '5 days' GROUP BY 1 ORDER BY 1 DESC`).catch(e => ({ rows: [] }));
    console.log('--- leads por dia ---');
    l.forEach(r => console.log(r.d.toISOString().slice(0,10), r.n));

    const { rows: e } = await pool.query(`
        SELECT COUNT(*) n FROM funnel_events
         WHERE created_at > now() - interval '3 hours' AND page_url ILIKE '%checkout%'`);
    console.log('\neventos p/ checkout 3h:', e[0].n);

    const { rows: pp } = await pool.query(`
        SELECT transaction_id, status, created_at FROM transactions
         WHERE created_at > now() - interval '26 hours' ORDER BY created_at DESC`);
    console.log('\n--- ultimas 26h (todas) ---');
    pp.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id, r.status));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
