require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, body FROM postback_logs
         WHERE content_type = 'perfectpay_webhook' AND created_at > now() - interval '14 hours'
         ORDER BY created_at DESC`);
    console.log('total PP hoje:', rows.length);
    const seen = {};
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        const d = j._paggins && j._paggins.data ? j._paggins.data : {};
        const code = j.code || d.code || j.token || '?';
        const st = j.sale_status_enum;
        const key = String(code) + '|' + st;
        seen[key] = (seen[key] || 0) + 1;
        console.log(r.created_at.toISOString().slice(11,16), '| code=' + code, '| st=' + st,
            '| prod=' + String(j.product && j.product.name || d.productName || '-').slice(0,24),
            '| email=' + String((j.customer && j.customer.email) || (d.customer && d.customer.email) || '-'));
    }
    console.log('\n--- repetidos ---');
    Object.entries(seen).filter(([, n]) => n > 1).forEach(([k, n]) => console.log(k, '=>', n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
