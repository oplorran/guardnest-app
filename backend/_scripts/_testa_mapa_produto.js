'use strict';
// Teste do mapa produto -> pixel: salva o mapa do afiliado e confere que a
// venda 1 (Hub AI / PPPBFSJS) vai pro pixel do cashlot.pro (1416112677056425),
// nao mais para o infidelit.com.
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const EMAIL = 'gabrielgus2512@gmail.com';
const VENDA1 = 'PP_PPCPMTB5HOM7HCQMN7';

(async () => {
    const pool = require('../src/database');
    const pp = require('../src/services/afiliado-produto-pixel');

    // 1) mapa: Hub AI -> cashlot.pro ; GramScope -> infidelit.com
    const s = await pp.salvar(EMAIL, { PPPBFSJS: 'cashlot.pro', PPPBFSK2: 'infidelit.com' });
    console.log('salvar mapa:', JSON.stringify(s));

    const cat = await pp.catalogo();
    console.log('catalogo itens:', cat.produtos.length, '| funis:', cat.funis.length);

    // 2) reprocessa a venda 1
    await pool.query(`delete from capi_purchase_logs where transaction_id = $1`, [VENDA1]);
    const capi = require('../src/services/facebook-capi');
    const log = console.log; const linhas = [];
    console.log = (...a) => linhas.push(a.join(' '));
    try { await capi.sendMissingCAPIPurchases({ dias: 1 }); } catch (e) { linhas.push('ERRO ' + e.message); }
    console.log = log;
    linhas.filter(l => /HOM7HCQMN7|PPPBFSJS|mapa produto/.test(l)).slice(0, 10).forEach(l => console.log('  >', l));

    const r = await pool.query(`select pixel_id, pixel_name, capi_success, event_source_url
        from capi_purchase_logs where transaction_id=$1`, [VENDA1]);
    console.log('\nvenda 1 agora:', JSON.stringify(r.rows[0] || {}, null, 2));
    console.log('esperado: 1416112677056425 (cashlot.pro)');
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
