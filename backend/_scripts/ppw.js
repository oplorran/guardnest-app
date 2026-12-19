require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at, body FROM postback_logs
         WHERE content_type = 'perfectpay_webhook' ORDER BY created_at DESC LIMIT 2`);
    for (const r of rows) {
        const j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
        console.log('\n====', r.created_at.toISOString());
        console.log('raiz:', Object.keys(j).join(','));
        const d = j._paggins && j._paggins.data || {};
        console.log('code:', j.code, '| token:', String(j.token || '').slice(0, 8));
        console.log('customer:', JSON.stringify(j.customer || d.customer));
        console.log('produto:', JSON.stringify(j.product));
        console.log('affiliateCode:', d.affiliateCode, '| commission:', JSON.stringify(j.commission));
        console.log('metadata:', JSON.stringify(j.metadata));
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
