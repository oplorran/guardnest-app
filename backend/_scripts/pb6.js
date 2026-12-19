require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, body FROM postback_logs WHERE created_at > now() - interval '2 hours' ORDER BY created_at DESC LIMIT 8`);
    rows.forEach((r, i) => {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        console.log('\n=== id', r.id, '| raiz:', Object.keys(j).join(','));
        console.log('   status_enum:', j.sale_status_enum, '| data.status:', j.data && j.data.status, '| data.orderType:', j.data && j.data.orderType);
        console.log('   commission:', JSON.stringify(j.commission));
        console.log('   data.affiliateCode:', j.data && j.data.affiliateCode, '| data.affiliateCommission:', j.data && j.data.affiliateCommission);
    });
    await pool.end();
})();
