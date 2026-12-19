const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const col = await c.query(`select column_name, data_type from information_schema.columns
        where table_name='afiliado_codigos' order by ordinal_position`);
    console.log('colunas afiliado_codigos:'); console.log(JSON.stringify(col.rows.map(r => r.column_name)));

    const r = await c.query(`select * from afiliado_codigos where codigo in ('PPA269KQ','PPA269L5')`);
    console.log('\ncodigos:'); console.log(JSON.stringify(r.rows, null, 2));

    // todos os codigos do mesmo grupo/afiliado
    const g = await c.query(`select * from afiliado_codigos where grupo ilike '%gabrielgus%' order by codigo`);
    console.log('\ntodos os codigos do afiliado:'); console.log(JSON.stringify(g.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
