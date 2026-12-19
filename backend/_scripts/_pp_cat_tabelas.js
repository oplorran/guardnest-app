const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    for (const t of ['paggins_produtos', 'paggins_produto_codigo', 'paggins_afiliado_produtos']) {
        const col = await c.query(`select column_name from information_schema.columns where table_name=$1 order by ordinal_position`, [t]);
        const n = await c.query(`select count(*) n from ${t}`);
        console.log(`\n${t} (${n.rows[0].n} linhas):`, JSON.stringify(col.rows.map(r => r.column_name)));
        const am = await c.query(`select * from ${t} limit 3`);
        console.log(JSON.stringify(am.rows, null, 2).slice(0, 700));
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
