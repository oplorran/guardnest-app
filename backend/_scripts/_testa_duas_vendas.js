'use strict';
// Testa as DUAS vendas reais do mesmo afiliado (pixels diferentes por dominio).
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const IDS = ['PP_PPCPMTB5HOM7HCQMN7', 'PP_PPCPMTB5HOM1ACTMH4'];
const PIXEL_INFIDELIT = '2620244388495518';
const PIXEL_CASHLOT = '1416112677056425';

(async () => {
    const pool = require('../src/database');
    const capi = require('../src/services/facebook-capi');

    const log = console.log; const linhas = [];
    console.log = (...a) => linhas.push(a.join(' '));

    await pool.query(`delete from capi_purchase_logs where transaction_id = any($1)`, [IDS]);
    try { await capi.sendMissingCAPIPurchases({ dias: 1 }); } catch (e) { linhas.push('ERRO: ' + e.message); }
    console.log = log;

    for (const id of IDS) {
        const r = await pool.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url
            from capi_purchase_logs where transaction_id=$1`, [id]);
        const row = r.rows[0] || {};
        const bem = row.pixel_id === PIXEL_INFIDELIT && row.capi_success;
        console.log(`\n${bem ? 'PASSOU' : 'OLHAR '} | ${id}`);
        console.log('  pixel:', row.pixel_id || '(nenhum)', '|', row.pixel_name || '-', '| sucesso:', row.capi_success);
        console.log('  url:', (row.event_source_url || '-').slice(0, 90));
        console.log('  esperado: infidelit.com =', PIXEL_INFIDELIT, '| cashlot.pro =', PIXEL_CASHLOT);
    }
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
