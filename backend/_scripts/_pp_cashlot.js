const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const h = await c.query(`select split_part(regexp_replace(page_url,'^https?://',''),'/',1) host, count(*) n
        from funnel_events where created_at >= now() - interval '3 days' group by 1 order by n desc limit 15`);
    console.log('hosts com eventos (3d):'); console.log(JSON.stringify(h.rows, null, 2));

    const ca = await c.query(`select count(*) n, min(created_at) primeiro, max(created_at) ultimo
        from funnel_events where page_url ilike '%cashlot%'`);
    console.log('\neventos cashlot.pro:', JSON.stringify(ca.rows[0]));

    const cb = await c.query(`select count(*) n, min(created_at) primeiro from leads where page_url ilike '%cashlot%'`);
    console.log('leads cashlot:', JSON.stringify(cb.rows[0]));

    // vendas recentes do afiliado: tem visitante? de qual host?
    const v = await c.query(`select transaction_id, created_at, raw_data->'metadata'->>'src' src, visitor_id
        from transactions where (raw_data->'metadata'->>'src' like 'PPA269%%' or raw_data->'metadata'->>'ref' like 'PPA269%%')
        and created_at >= now() - interval '4 days' order by created_at desc limit 10`);
    console.log('\nvendas do afiliado 4d:'); console.log(JSON.stringify(v.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
