require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, body FROM postback_logs
         WHERE created_at > now() - interval '4 hours' ORDER BY created_at DESC LIMIT 40`);
    console.log('postbacks 4h:', rows.length);
    const resumo = {};
    rows.forEach(r => {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = null; try { j = JSON.parse(b); } catch (_) {}
        const d = j && j.data ? j.data : {};
        const st = (j && j.sale_status_enum) || d.status || '?';
        const cod = (j && j.code) || d.code || '?';
        const ac = d.affiliateCode || (Array.isArray(j && j.commission) && j.commission[0] && j.commission[0].affiliation_code) || '-';
        const prod = d.productName || (j && j.product && j.product.name) || '-';
        const key = `${st}|${prod}`;
        resumo[key] = resumo[key] || { n: 0, acs: new Set() };
        resumo[key].n++;
        resumo[key].acs.add(ac);
        console.log(r.created_at.toISOString().slice(11,16), st, cod, String(prod).slice(0,22), 'ac=' + ac);
    });
    console.log('\n--- resumo ---');
    Object.entries(resumo).forEach(([k, v]) => console.log(k, '=> n=' + v.n, 'affs=' + [...v.acs].join(',')));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
