require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const rec = require('../src/services/perfectpay-reconcile');
const pool = require('../src/database');
(async () => {
    const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const iso = (d) => d.toISOString().slice(0, 10);
    const hojeIso = iso(hoje);
    const ontem = new Date(hoje); ontem.setDate(ontem.getDate() - 1);
    for (const dia of [hojeIso, iso(ontem)]) {
        try {
            const v = await rec.buscaVendas({ inicio: dia, fim: dia });
            console.log('\n== ' + dia + ': ' + v.length + ' vendas na API da PerfectPay');
            const porStatus = {};
            v.forEach(s => { porStatus[s.status] = (porStatus[s.status] || 0) + 1; });
            console.log('   por status:', JSON.stringify(porStatus));
            v.slice(0, 12).forEach(s => console.log('   ', s.status, s.transaction_token,
                String((s.product && s.product.name) || '-').slice(0, 28),
                '| ref=' + ((s.metadata && s.metadata.src) || '-')));
        } catch (e) {
            console.log(dia, 'ERRO:', e.message);
        }
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
