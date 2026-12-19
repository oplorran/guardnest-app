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
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    // apenas as APROVADAS de afiliado, cruzadas com CAPI
    await q('aprovadas de afiliado x CAPI', `
        with afil as (
          select (body->>'code') as code
          from postback_logs, jsonb_array_elements(coalesce(body->'commission','[]'::jsonb)) x
          where created_at >= now() - interval '180 minutes'
            and content_type = 'perfectpay_webhook'
            and (body->>'sale_status_enum') = '2'
            and (body->>'code') not like 'TESTE%' and (body->>'code') not like 'PPCPMTESTE%'
            and x->>'affiliation_type_enum_key' = 'affiliate'
        )
        select coalesce(c.match_method,'(sem registro capi)') situacao, count(*) n
        from afil a left join capi_purchase_logs c
          on upper(c.transaction_id) in (upper(a.code), 'PP_' || upper(a.code))
        group by 1 order by 2 desc`);

    // as 25 aprovadas existem em transactions?
    await q('aprovadas de afiliado que estao em transactions', `
        with afil as (
          select distinct (body->>'code') as code
          from postback_logs, jsonb_array_elements(coalesce(body->'commission','[]'::jsonb)) x
          where created_at >= now() - interval '180 minutes'
            and content_type = 'perfectpay_webhook'
            and (body->>'sale_status_enum') = '2'
            and (body->>'code') not like 'TESTE%' and (body->>'code') not like 'PPCPMTESTE%'
            and x->>'affiliation_type_enum_key' = 'affiliate'
        )
        select count(*) aprovadas, count(t.id) no_banco
        from afil a left join transactions t on upper(t.transaction_id) in (upper(a.code), 'PP_' || upper(a.code))`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
