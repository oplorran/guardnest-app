require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT split_part(regexp_replace(page_url,'^https?://',''),'/',1) h, COUNT(*) n, MAX(created_at) u
          FROM funnel_events WHERE created_at > now() - interval '6 hours'
         GROUP BY 1 ORDER BY n DESC LIMIT 8`);
    console.log('--- hosts 6h ---');
    rows.forEach(r => console.log(r.h, 'n=' + r.n, r.u.toISOString().slice(11,16)));

    const { rows: p } = await pool.query(`
        SELECT regexp_replace(page_url,'^https?://[^/]+','') path, COUNT(*) n
          FROM funnel_events WHERE created_at > now() - interval '6 hours'
         GROUP BY 1 ORDER BY n DESC LIMIT 14`);
    console.log('\n--- paths 6h ---');
    p.forEach(r => console.log(String(r.path).slice(0,60), '=>', r.n));

    const { rows: s } = await pool.query(`
        SELECT COUNT(*) n, MAX(created_at) u FROM checkout_sessions`);
    console.log('\ncheckout_sessions total:', s[0].n, 'ultimo:', s[0].u);
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
