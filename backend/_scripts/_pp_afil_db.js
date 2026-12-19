const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const CODES = ['PPCPMTB5HOM7HCQMN7', 'PPCPMTB5HOLL25EYXP', 'PPCPMTB5HOKJKL8517'];

(async () => {
    await c.connect();

    console.log('== vendas de afiliado no banco');
    const tx = await c.query(
        `select id, transaction_id, email, product, value, status, fbc, fbp, created_at
         from transactions where upper(transaction_id) = any($1) or upper(transaction_id) = any($2)
         order by id`,
        [CODES, CODES.map((x) => 'PP_' + x)]
    );
    console.log(JSON.stringify(tx.rows, null, 2));

    console.log('\n== onde o codigo do afiliado fica guardado (colunas com afil/src)');
    const cols = await c.query(`select table_name, column_name from information_schema.columns
        where table_schema='public' and (column_name ilike '%affil%' or column_name ilike '%src%' or column_name ilike '%ref%')
        order by 1,2 limit 40`);
    console.log(JSON.stringify(cols.rows, null, 2));

    console.log('\n== CAPI dessas vendas de afiliado');
    const capi = await c.query(
        `select transaction_id, product, match_method, capi_success, has_fbc, fb_events_received
         from capi_purchase_logs where upper(transaction_id) = any($1) or upper(transaction_id) = any($2)`,
        [CODES, CODES.map((x) => 'PP_' + x)]
    );
    console.log(JSON.stringify(capi.rows, null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
