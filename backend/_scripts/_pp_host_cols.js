const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const col = await c.query(`select table_name, column_name from information_schema.columns
        where table_schema='public' and column_name ilike '%host%'`);
    console.log('colunas com host:'); console.log(JSON.stringify(col.rows, null, 2));

    const ce = await c.query(`select column_name from information_schema.columns where table_name='afiliado_codigos_estado'`);
    console.log('\nafiliado_codigos_estado:'); console.log(JSON.stringify(ce.rows.map(r => r.column_name)));

    // o painel registra qual base o afiliado escolheu?
    const t = await c.query(`select table_name from information_schema.tables where table_schema='public'
        and (table_name ilike '%link%' or table_name ilike '%acesso%' or table_name ilike '%clique%')`);
    console.log('\ntabelas de link/acesso:'); console.log(JSON.stringify(t.rows));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
