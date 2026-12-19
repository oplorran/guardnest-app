const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

(async () => {
    await c.connect();
    const r = await c.query(`select transaction_id, email, product, fbc is not null fbc_ok,
        raw_data->'metadata' md,
        raw_data->'_origemRenovacao' renov,
        raw_data->'product'->>'code' prod_code,
        (select count(*) from capi_purchase_logs x where lower(x.email)=lower(t.email)) capi_do_email
        from transactions t where transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2')
        `);
    console.log(JSON.stringify(r.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
