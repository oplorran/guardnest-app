const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const d = await c.query(`select host, status, pixel_id, (pixel_token is not null and pixel_token <> '') tok
        from afiliado_dominio where lower(email)='viniciuscorreiaperini@gmail.com'`);
    console.log('dominios do vinicius:', JSON.stringify(d.rows, null, 2));

    const cod = await c.query(`select codigo, grupo, funil, email from afiliado_codigos where codigo='VINICI8087'`);
    console.log('\ncodigo VINICI8087:', JSON.stringify(cod.rows, null, 2));

    const m = await c.query(`select * from afiliado_produto_pixel where lower(email)='viniciuscorreiaperini@gmail.com'`);
    console.log('\nmapa dele:', JSON.stringify(m.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
