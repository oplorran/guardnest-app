const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const col = await c.query(`select column_name, data_type from information_schema.columns
        where table_name='afiliado_dominio' order by ordinal_position`);
    console.log('colunas afiliado_dominio:'); console.log(JSON.stringify(col.rows, null, 2));

    const todas = await c.query(`select * from afiliado_dominio where email='gabrielgus2512@gmail.com'`);
    console.log('\nlinhas do afiliado:'); console.log(JSON.stringify(todas.rows, null, 2));

    // Hub AI (PPPBFSJS) existe em algum outro campo de afiliado_dominio?
    const h = await c.query(`select count(*) n from afiliado_dominio
        where codigo is not null`);
    console.log('\nok');
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
