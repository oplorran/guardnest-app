require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const t = await pool.query(`SELECT table_name FROM information_schema.tables WHERE table_name ILIKE '%checkout%' OR table_name ILIKE '%abandon%' OR table_name ILIKE '%cart%'`);
    for (const r of t.rows) {
        const n = await pool.query(`SELECT COUNT(*) n, MAX(created_at) u FROM ${r.table_name} WHERE created_at > now() - interval '20 hours'`).catch(() => ({ rows: [{}] }));
        console.log(r.table_name, '| n_20h=' + n.rows[0].n, '| ultimo=' + (n.rows[0].u || '-'));
    }
    const ev = await pool.query(`
        SELECT (page_url ILIKE '%/csc/%') csc, (page_url ILIKE '%checkout%') ck,
               (page_url ILIKE '%thank%') ty, COUNT(*) n
          FROM funnel_events WHERE created_at > now() - interval '6 hours' GROUP BY 1,2,3 ORDER BY n DESC LIMIT 8`);
    console.log('\n--- funnel_events 6h ---');
    ev.rows.forEach(r => console.log('csc=' + r.csc, 'checkout=' + r.ck, 'thank=' + r.ty, 'n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
