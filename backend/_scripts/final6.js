require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, content_type, body FROM postback_logs
         WHERE created_at > now() - interval '3 hours' ORDER BY created_at DESC LIMIT 3`);
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        const inner = j.body || {};
        const d = inner.data || {};
        console.log('\n==', r.id, r.created_at.toISOString(), r.content_type);
        console.log(' event:', j.event, '| sig:', j.sig, '| user-agent:', j.headers && j.headers['user-agent']);
        console.log(' inner.status:', d.status, '| orderId:', d.orderId, '| prod:', d.productName);
        console.log(' customer:', JSON.stringify(d.customer));
        console.log(' isSubscriptionRenewal:', d.isSubscriptionRenewal, '| orderType:', d.orderType);
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
