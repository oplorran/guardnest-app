const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    // esses codigos aparecem como produtor no commission? o email deles tem dominio com pixel?
    const r = await c.query(`select x->>'affiliation_code' cod, x->>'affiliation_type_enum_key' tipo, x->>'email' email, count(*) n
        from transactions t, jsonb_array_elements(coalesce(t.raw_data->'commission','[]'::jsonb)) x
        where t.status='approved' and t.created_at >= now() - interval '7 days'
          and x->>'affiliation_code' in ('PPA269AR','PPA269AL','PPA269AJ')
        group by 1,2,3 order by n desc`);
    console.log('== como esses codigos aparecem:'); console.log(JSON.stringify(r.rows, null, 2));

    const d = await c.query(`select host, email, pixel_id from afiliado_dominio
        where email in ('logusempreendimentosdigitais@gmail.com','gabrielgus2512@gmail.com')`);
    console.log('== dominios desses emails:'); console.log(JSON.stringify(d.rows, null, 2));

    // amostra: as 18 que resolvem host -> de quem e o host?
    const h = await c.query(`select ad.host, ad.email, count(distinct t.transaction_id) n
        from transactions t
        join funnel_events fe on fe.visitor_id = t.visitor_id and fe.page_url ilike '%'||ad.host||'%'
        join afiliado_dominio ad on ad.pixel_token is not null and fe.page_url ilike '%'||ad.host||'%'
        where t.status='approved' and t.created_at >= now() - interval '7 days'
          and upper(coalesce(t.raw_data->'product'->>'code','')) = any($1)
          and fe.page_url not ilike '%/upsell/%'
        group by 1,2 order by n desc`, [['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8']]);
    console.log('== hosts/pixeis que resolveriam:'); console.log(JSON.stringify(h.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
