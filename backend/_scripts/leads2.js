require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at::date d, funnel_source, COUNT(*) n FROM leads
         WHERE created_at > now() - interval '5 days' GROUP BY 1,2 ORDER BY 1 DESC, n DESC`);
    console.log('--- leads por dia/funil ---');
    rows.forEach(r => console.log(r.d.toISOString().slice(0,10), '|', r.funnel_source, '=>', r.n));

    const { rows: e } = await pool.query(`
        SELECT (page_url ILIKE '%insta-stalker%') insta, (page_url ILIKE '%whatsapp%') wa, COUNT(*) n
          FROM funnel_events WHERE created_at > now() - interval '6 hours' GROUP BY 1,2`);
    console.log('\n--- eventos 6h por funil ---');
    e.forEach(r => console.log('insta=' + r.insta, 'wa=' + r.wa, 'n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
