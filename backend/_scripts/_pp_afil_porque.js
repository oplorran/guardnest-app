const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

// amostra das 13 sem CAPI: tem fbc? qual produto, e o CAPI loga por produto?
(async () => {
    await c.connect();
    const r = await c.query(`
        select t.transaction_id, t.product, t.fbc is not null has_fbc, t.fbp is not null has_fbp, t.created_at,
               (select count(*) from capi_purchase_logs c where upper(c.transaction_id) in (upper(t.transaction_id), replace(upper(t.transaction_id),'PP_',''))) capi_rows
        from transactions t
        where upper(t.transaction_id) in (
          'PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOKDGMYM1M',
          'PP_PPCPMTB5HOKDH3BDNH','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOANDJN2')
        order by t.created_at`);
    console.log(JSON.stringify(r.rows, null, 2));

    const prod = await c.query(`select product, count(*) n from capi_purchase_logs
        where created_at >= now() - interval '180 minutes' group by 1 order by 2 desc limit 15`);
    console.log('\n== produtos que o CAPI registrou no periodo');
    console.log(JSON.stringify(prod.rows, null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
