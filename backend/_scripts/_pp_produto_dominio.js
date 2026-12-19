const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    // Hub AI (PPPBFSJS) e GramScope (PPPBFSK2): por qual dominio vendem?
    for (const code of ['PPPBFSJS', 'PPPBFSK2']) {
        const r = await c.query(`select coalesce(split_part(regexp_replace(fe.page_url,'^https?://',''),'/',1),'(sem url)') host, count(*) n
            from transactions t left join funnel_events fe on fe.visitor_id = t.visitor_id
            where upper(t.raw_data->'product'->>'code') = $1 group by 1 order by n desc limit 6`, [code]);
        console.log('produto ' + code + ':'); console.log(JSON.stringify(r.rows, null, 2));
    }

    // produtos distintos por dominio do afiliado (via funnel_events)
    const m = await c.query(`select split_part(regexp_replace(fe.page_url,'^https?://',''),'/',1) host,
        upper(t.raw_data->'product'->>'code') pcode, count(*) n
        from transactions t join funnel_events fe on fe.visitor_id = t.visitor_id
        where upper(t.raw_data->'product'->>'code') is not null
          and (fe.page_url ilike '%infidelit.com%' or fe.page_url ilike '%cashlot.pro%')
        group by 1,2 order by 1, n desc`);
    console.log('\nprodutos por dominio:'); console.log(JSON.stringify(m.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
