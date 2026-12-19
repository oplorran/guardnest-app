require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const t = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_name ILIKE '%postback%' OR table_name ILIKE '%webhook%'`);
    console.log('tabelas:', t.rows.map(r => r.table_name).join(','));

    for (const tb of t.rows.map(r => r.table_name)) {
        const c = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name=$1`, [tb]);
        console.log('\n' + tb, '->', c.rows.map(r => r.column_name).join(','));
        const n = await pool.query(`SELECT COUNT(*) n, MAX(created_at) u FROM ${tb} WHERE created_at > now() - interval '2 days'`).catch(() => ({ rows: [{}] }));
        console.log('  2 dias:', n.rows[0].n, 'ultimo:', n.rows[0].u);
    }
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
