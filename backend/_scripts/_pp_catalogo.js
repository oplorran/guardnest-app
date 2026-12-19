const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const t = await c.query(`select table_name from information_schema.tables where table_schema='public'
        and (table_name ilike '%produt%' or table_name ilike '%catalog%')`);
    console.log('tabelas de produto:', JSON.stringify(t.rows));

    // produtos reais que aparecem nas vendas (catalogo de fato)
    const p = await c.query(`select upper(raw_data->'product'->>'code') pcode,
        max(raw_data->'product'->>'name') nome, count(*) n
        from transactions where raw_data->'product'->>'code' is not null
        group by 1 order by n desc limit 30`);
    console.log('\nprodutos que vendem:'); console.log(JSON.stringify(p.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
