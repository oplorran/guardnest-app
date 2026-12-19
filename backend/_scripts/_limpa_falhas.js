require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rowCount } = await pool.query(
        `DELETE FROM capi_purchase_logs
          WHERE capi_success = false AND transaction_id LIKE 'PP_PG_%'
            AND created_at > NOW() - INTERVAL '40 minutes'`);
    console.log('logs de falha removidos:', rowCount);
    await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
