require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, body FROM postback_logs WHERE created_at > now() - interval '8 hours' ORDER BY created_at DESC LIMIT 8`);
    const out = [];
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {};
        try { j = JSON.parse(b); } catch (_) { }
        out.push({
            id: r.id,
            raiz: Object.keys(j).join(','),
            statusEnum: j.sale_status_enum,
            dataStatus: j.data && j.data.status,
            orderType: j.data && j.data.orderType,
            comm: JSON.stringify(j.commission || null),
            ac: j.data && j.data.affiliateCode,
            acAmount: j.data && j.data.affiliateCommission
        });
    }
    console.log(JSON.stringify(out, null, 1));
    await pool.end();
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });

