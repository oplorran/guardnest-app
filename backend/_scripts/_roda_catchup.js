'use strict';
// Roda o catch-up local contra o banco de produção para uma venda de teste
// específica, e confere se o Purchase foi pro pixel do dominio.
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const capi = require('../src/services/facebook-capi');

(async () => {
    console.log('rodando catch-up (7d)...');
    await capi.sendMissingCAPIPurchases({ dias: 7 });
    console.log('catch-up terminou');

    const pool = require('../src/database');
    const r = await pool.query(`select c.transaction_id, c.pixel_id, c.pixel_name, c.capi_success, c.event_source_url
        from capi_purchase_logs c where c.transaction_id like 'PP_PP_TESTE_AFFHOST_%' order by c.created_at desc limit 3`);
    console.log('logs do teste:'); console.log(JSON.stringify(r.rows, null, 2));
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
