require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    for (const id of ['PP_PG_63730', 'PP_PG_63763', 'PP_PG_63705']) {
        const { rows } = await pool.query(`SELECT transaction_id, raw_data FROM transactions WHERE transaction_id = $1`, [id]);
        if (!rows.length) { console.log(id, 'nao encontrada'); continue; }
        const raw = rows[0].raw_data || {};
        const d = (raw._paggins && raw._paggins.data) || {};
        console.log('\n=====', id, 'chaves:', Object.keys(raw).join(','));
        console.log('  data.chaves:', Object.keys(d).join(','));
        console.log('  commission:', JSON.stringify(raw.commission));
        console.log('  originOrderId:', d.originOrderId, '| orderId:', d.orderId, '| link:', d.link, '| aff:', d.affiliateCode);
        console.log('  origemRenovacao:', JSON.stringify(raw._origemRenovacao || null).slice(0, 300));
        console.log('  utm:', d.utm_source, d.src, d.sck);
    }
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
