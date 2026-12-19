const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const d = await c.query(`select host, status, pixel_id, pixel_token
        from afiliado_dominio where host in ('gramspy.online','gramplus.online','howgetrichnow.online')`);
    console.log(JSON.stringify(d.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
