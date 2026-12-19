require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id, email, raw_data->'_origemRenovacao' o
          FROM transactions WHERE transaction_id IN ('PP_PG_63683','PP_PG_63701','PP_PG_63705','PP_PG_63730')`);
    for (const r of rows) {
        console.log('\n==', r.transaction_id, '| email:', r.email);
        console.log('  carimbo:', JSON.stringify(r.o));
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
