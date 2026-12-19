'use strict';
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

(async () => {
    const pool = require('../src/database');
    const capi = require('../src/services/facebook-capi');

    const log = console.log;
    const linhas = [];
    console.log = (...a) => { linhas.push(a.join(' ')); };

    await pool.query(`delete from capi_purchase_logs where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    try { await capi.sendMissingCAPIPurchases({ dias: 1 }); } catch (e) { linhas.push('ERRO: ' + e.message); }
    console.log = log;

    linhas.filter((l) => /HOM7HCQMN7|PPA269KQ|SKIP|skip|Sinal|signal|afiliado|Afiliado/.test(l))
        .slice(0, 25).forEach((l) => console.log(l));

    const r = await pool.query(`select pixel_id, pixel_name, match_method from capi_purchase_logs where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    console.log('\nresultado:', JSON.stringify(r.rows));
    await pool.end();
})();
