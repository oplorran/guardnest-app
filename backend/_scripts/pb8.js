require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, body FROM postback_logs WHERE created_at > now() - interval '8 hours'
         AND body::text ILIKE '%"sig"%' ORDER BY created_at DESC LIMIT 3`);
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        console.log('\n=== id', r.id);
        console.log(' event:', j.event, '| sig:', String(j.sig||'').slice(0,20));
        const inner = j.body || {};
        console.log(' inner raiz:', Object.keys(inner).join(',').slice(0,120));
        console.log(' inner statusEnum:', inner.sale_status_enum, '| inner code:', inner.code);
        console.log(' inner comm:', JSON.stringify(inner.commission));
        const d = inner.data || (inner._paggins && inner._paggins.data) || {};
        console.log(' inner affiliateCode:', d.affiliateCode, '| prod:', d.productName);
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
