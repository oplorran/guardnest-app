'use strict';
// Reprocessa a venda 1 (Hub AI, sem _fbc, so _fbp) com o codigo novo e confere
// que ela passa a ir pro pixel do dominio (infidelit) em vez de ser pulada.
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const ID = 'PP_PPCPMTB5HOM7HCQMN7';

(async () => {
    const pool = require('../src/database');
    const capi = require('../src/services/facebook-capi');

    // 1) limpa o log de skip para a venda voltar a ser candidata
    const d = await pool.query(`delete from capi_purchase_logs where transaction_id=$1`, [ID]);
    console.log('log de skip removido:', d.rowCount);

    // 2) resolve o host a partir do codigo de afiliado (venda nao tem visitor_id)
    const aff = await pool.query(`select ad.host, ad.pixel_id
        from afiliado_codigos ac join afiliado_dominio ad
          on ad.email = replace(ac.grupo,'e:','') and ad.pixel_token is not null and ad.pixel_token <> ''
        where ac.codigo = 'PPA269KQ'`);
    console.log('dominios do codigo PPA269KQ:', JSON.stringify(aff.rows));

    // 3) roda o catch-up (so 1 dia, para ser rapido)
    await capi.sendMissingCAPIPurchases({ dias: 1 });

    // 4) resultado
    const r = await pool.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url, match_method
        from capi_purchase_logs where transaction_id=$1`, [ID]);
    console.log('\nresultado da venda 1:', JSON.stringify(r.rows, null, 2));
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
