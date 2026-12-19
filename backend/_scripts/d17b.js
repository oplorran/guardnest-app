require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    for (const id of ['PP_PG_63685', 'PP_PG_63736', 'PP_PG_37907', 'PP_PG_63707']) {
        const { rows } = await pool.query(`SELECT transaction_id, raw_data FROM transactions WHERE transaction_id=$1`, [id]);
        if (!rows.length) continue;
        const raw = rows[0].raw_data || {};
        const o = raw._origemRenovacao || null;
        console.log('\n===', id);
        console.log('  _origemRenovacao:', o ? JSON.stringify(o).slice(0, 260) : 'NULO');
        const d = (raw._paggins && raw._paggins.data) || {};
        console.log('  metadata:', JSON.stringify(raw.metadata));
        console.log('  conversionData.subscriptionRenewal:', JSON.stringify((d.conversionData || {}).subscriptionRenewal || null).slice(0, 200));
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
