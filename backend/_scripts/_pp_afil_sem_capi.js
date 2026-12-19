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
    const r = await c.query(`
        with afil as (
          select distinct (body->>'code') code, (body->>'sale_amount')::numeric valor,
                 (body->>'date_approved')::timestamp quando, (body->>'product')::jsonb->>'name' produto
          from postback_logs, jsonb_array_elements(coalesce(body->'commission','[]'::jsonb)) x
          where created_at >= now() - interval '180 minutes'
            and content_type = 'perfectpay_webhook'
            and (body->>'sale_status_enum') = '2'
            and (body->>'code') not like 'TESTE%' and (body->>'code') not like 'PPCPMTESTE%'
            and x->>'affiliation_type_enum_key' = 'affiliate'
        )
        select a.code, a.valor, a.produto, a.quando, t.status as status_banco,
               (select count(*) from capi_purchase_logs c where upper(c.transaction_id) in (upper(a.code), 'PP_'||upper(a.code))) capi
        from afil a left join transactions t on upper(t.transaction_id) in (upper(a.code), 'PP_'||upper(a.code))
        where not exists (select 1 from capi_purchase_logs c where upper(c.transaction_id) in (upper(a.code), 'PP_'||upper(a.code)))
        order by a.quando`);

    console.log('aprovadas de afiliado SEM evento CAPI:', r.rows.length);
    console.log(JSON.stringify(r.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
