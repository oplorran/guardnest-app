require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT funnel_source, COUNT(*) n FROM leads
         WHERE created_at > now() - interval '10 hours' GROUP BY 1 ORDER BY n DESC`);
    console.log('--- leads 10h por funil ---');
    rows.forEach(r => console.log(r.funnel_source, '=>', r.n));

    const { rows: m } = await pool.query(`
        SELECT COUNT(*) n FROM mymoney_leads WHERE created_at > now() - interval '10 hours'`).catch(() => ({ rows: [{}] }));
    console.log('\nmymoney_leads 10h:', m.rows[0].n);

    const { rows: a } = await pool.query(`
        SELECT transaction_id, status, created_at FROM transactions
         WHERE status = 'approved' ORDER BY created_at DESC LIMIT 3`);
    console.log('\n--- ultimas vendas aprovadas ---');
    a.forEach(r => console.log(r.created_at.toISOString(), r.transaction_id));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
