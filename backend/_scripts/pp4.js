require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at, body FROM postback_logs
         WHERE content_type = 'perfectpay_webhook' AND body::jsonb->>'sale_status_enum' = '2'
         ORDER BY created_at DESC LIMIT 3`);
    rows.forEach(r => {
        const j = JSON.parse(r.body);
        const d = j._paggins && j._paggins.data || {};
        console.log(r.created_at.toISOString(), '| code=' + j.code, '| paggins status=' + d.status,
            '| event=' + (j._paggins && j._paggins.event));
    });

    const { rows: g } = await pool.query(`
        SELECT date_trunc('hour', created_at) h, COUNT(*) n FROM postback_logs
         WHERE created_at > now() - interval '6 hours' GROUP BY 1 ORDER BY 1 DESC`);
    console.log('\n--- volume por hora (6h) ---');
    g.forEach(r => console.log(r.h.toISOString().slice(11,16), 'n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
