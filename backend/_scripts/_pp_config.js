const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const col = await c.query(`select column_name from information_schema.columns where table_name='afiliado_config'`);
    console.log('colunas afiliado_config:', JSON.stringify(col.rows.map(r => r.column_name)));
    const r = await c.query(`select * from afiliado_config limit 20`);
    console.log('\nconfig:'); console.log(JSON.stringify(r.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
