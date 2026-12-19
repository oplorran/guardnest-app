require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id, raw_data FROM transactions WHERE transaction_id = 'PP_PG_60969'`);
    if (!rows.length) { console.log('origem nao existe'); return pool.end(); }
    const raw = rows[0].raw_data;
    const d = (raw._paggins && raw._paggins.data) || {};
    const alvo = 'b0853888-eb53-4aa3-9cac-a7d40e92b4c9';
    console.log('orderId:', d.orderId);
    console.log('globalOrderId:', d.globalOrderId);
    console.log('code:', d.code, '| id:', d.id);
    console.log('\nonde o UUID aparece:');
    const txt = JSON.stringify(raw);
    let i = txt.indexOf(alvo);
    while (i !== -1) {
        console.log('   ...', txt.slice(Math.max(0, i - 70), i + 50).replace(/\s+/g, ' '));
        i = txt.indexOf(alvo, i + 1);
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
