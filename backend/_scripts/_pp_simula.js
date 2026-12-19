const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
const ORFAOS = ['PPA269AR','PPA269AL','PPA269AJ','PPA269AU'];
(async () => {
    await c.connect();
    // universo: barradas que NAO sao recarga de credito
    const u = await c.query(`select count(*) n from transactions
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
          and coalesce(funnel_source,'') <> 'credit_recharge'`, [SKIP]);
    console.log('barradas NAO-recarga (universo real):', u.rows[0].n);

    // quantas dessas tem visitor_id com evento em host de pixel
    const r = await c.query(`select
        count(*) filter (where visitor_id is not null) com_vid,
        count(*) filter (where exists (select 1 from funnel_events fe join afiliado_dominio ad
            on fe.page_url ilike '%'||ad.host||'%' and ad.pixel_token is not null and ad.pixel_token <> ''
            where fe.visitor_id = t.visitor_id and fe.page_url not ilike '%/upsell/%')) resolve_host
        from transactions t
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
          and coalesce(funnel_source,'') <> 'credit_recharge'`, [SKIP]);
    console.log('  das quais: com visitor_id =', r.rows[0].com_vid, '| resolvem host =', r.rows[0].resolve_host);

    // e o codigo do produtor: existe em afiliado_codigos?
    const o = await c.query(`select codigo, grupo from afiliado_codigos where codigo = any($1)`, [ORFAOS]);
    console.log('orfaos ja cadastrados:', JSON.stringify(o.rows));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
