const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const h = await c.query(`select ad.host, ad.email, count(distinct t.transaction_id) n
        from transactions t
        join funnel_events fe on fe.visitor_id = t.visitor_id
        join afiliado_dominio ad on fe.page_url ilike '%'||ad.host||'%'
             and ad.pixel_token is not null and ad.pixel_token <> ''
        where t.status='approved' and t.created_at >= now() - interval '7 days'
          and upper(coalesce(t.raw_data->'product'->>'code','')) = any($1)
          and fe.page_url not ilike '%/upsell/%'
        group by 1,2 order by n desc`, [SKIP]);
    console.log('hosts/pixeis que resolveriam as barradas:'); console.log(JSON.stringify(h.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
