const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const BASE = `
with afil as (
  select (body->>'code') as code,
         (body->>'sale_amount')::numeric as valor,
         (body->>'sale_status_enum') as st,
         x->>'affiliation_code' as afiliado
  from postback_logs, jsonb_array_elements(coalesce(body->'commission','[]'::jsonb)) x
  where created_at >= now() - interval '180 minutes'
    and content_type = 'perfectpay_webhook'
    and (body->>'code') is not null
    and (body->>'code') not like 'TESTE%'
    and (body->>'code') not like 'PPCPMTESTE%'
    and x->>'affiliation_type_enum_key' = 'affiliate'
)`;

(async () => {
    await c.connect();
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('total / aprovadas / valor', `${BASE}
        select count(*) total,
               count(*) filter (where st='2') aprovadas,
               coalesce(sum(valor) filter (where st='2'),0) valor_aprovado,
               coalesce(sum(valor),0) valor_total
        from afil`);

    await q('por afiliado e status', `${BASE}
        select afiliado, st, count(*) n, coalesce(sum(valor),0) valor
        from afil group by 1,2 order by 1,2`);

    await q('as 42 no CAPI', `${BASE}
        select c.match_method, count(*) n, coalesce(sum(a.valor),0) valor
        from afil a left join capi_purchase_logs c
          on upper(c.transaction_id) in (upper(a.code), 'PP_' || upper(a.code))
        group by 1 order by 2 desc`);

    await q('afiliado aparece em raw_data?', `
        select count(*) com_affiliate_no_raw
        from transactions t
        where t.created_at >= now() - interval '48 hours'
          and (t.raw_data::text ilike '%affiliation%' or t.raw_data::text ilike '%"affiliate"%')`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
