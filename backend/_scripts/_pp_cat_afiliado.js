const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    // produtos vendidos COM código de afiliado (o que importa no popup)
    const p = await c.query(`select upper(t.raw_data->'product'->>'code') pcode,
        max(t.raw_data->'product'->>'name') nome, count(*) n
        from transactions t
        where t.raw_data->'metadata'->>'src' like 'PPA%'
          and t.raw_data->'product'->>'code' is not null
        group by 1 order by n desc limit 40`);
    console.log('produtos vendidos via afiliado:'); console.log(JSON.stringify(p.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
