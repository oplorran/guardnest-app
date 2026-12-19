require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at, body FROM postback_logs
         WHERE content_type = 'perfectpay_webhook' AND body::jsonb->>'sale_status_enum' = '2'
         ORDER BY created_at DESC LIMIT 3`);
    rows.forEach(r => {
        const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
        console.log(r.created_at.toISOString(), '| code=' + j.code, '| status=' + j.sale_status_enum);
    });

    const { rows: g } = await pool.query(`
        SELECT date_trunc('hour', created_at) h, COUNT(*) n FROM postback_logs
         WHERE created_at > now() - interval '7 hours' GROUP BY 1 ORDER BY 1 DESC`);
    console.log('\n--- volume por hora (7h) ---');
    g.forEach(r => console.log(r.h.toISOString().slice(11, 16), 'n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
