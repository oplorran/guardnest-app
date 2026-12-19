const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    // das 127: formato do visitor_id e se existe em funnel_events
    const r = await c.query(`select
        case when visitor_id is null then '(null)'
             when visitor_id like 'insta^_%' escape '^' then 'insta_*'
             when visitor_id like 'v^_%' escape '^' then 'v_*'
             else 'outro: ' || left(visitor_id, 14) end fmt,
        count(*) n,
        count(*) filter (where exists (select 1 from funnel_events fe where fe.visitor_id = t.visitor_id)) em_eventos
        from transactions t
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
        group by 1 order by n desc`, [SKIP]);
    console.log('formatos de visitor_id nas barradas:'); console.log(JSON.stringify(r.rows, null, 2));

    // e os funnel_source / language dessas vendas
    const f = await c.query(`select funnel_source, count(*) n from transactions
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
        group by 1 order by n desc limit 10`, [SKIP]);
    console.log('funnel_source:'); console.log(JSON.stringify(f.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
