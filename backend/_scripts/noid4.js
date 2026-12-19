require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, content_type, body FROM postback_logs
         WHERE created_at > now() - interval '8 hours' ORDER BY created_at DESC LIMIT 20`);
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        const inner = j.body || j;
        const d = inner.data || {};
        console.log(r.created_at.toISOString().slice(11, 16), '| ct=' + r.content_type,
            '| ev=' + (j.event || '-'), '| g=' + (d.globalOrderId || 'NULO'),
            '| orderId=' + String(d.orderId || '-').slice(0, 10), '| st=' + d.status);
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });

