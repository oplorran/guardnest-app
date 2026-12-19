require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT date_trunc('hour', created_at) h, COUNT(*) n
          FROM postback_logs WHERE created_at > now() - interval '30 hours'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('--- postbacks recebidos por hora ---');
    rows.forEach(r => console.log(r.h.toISOString().slice(5,16), 'n=' + r.n));

    const { rows: r2 } = await pool.query(`
        SELECT transaction_id, created_at FROM transactions
         WHERE created_at > now() - interval '3 days' ORDER BY created_at DESC LIMIT 15`);
    console.log('\n--- ultimas transactions criadas ---');
    r2.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id));

    const { rows: r3 } = await pool.query(`
        SELECT body FROM postback_logs WHERE created_at > now() - interval '3 hours' ORDER BY created_at DESC LIMIT 6`);
    console.log('\n--- ultimos 6 postbacks (affiliate?) ---');
    r3.forEach(r => {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        const m = b.match(/"affiliateCode":"([^"]*)"|"affiliation_code":"([^"]*)"|"code":"([^"]{5,12})"/g);
        console.log((m || []).join(' '), '| len=' + b.length);
    });
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
