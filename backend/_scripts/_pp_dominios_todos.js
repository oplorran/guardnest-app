const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const d = await c.query(`select host, email, pixel_id, case when pixel_token is null or pixel_token='' then 'SEM TOKEN' else 'ok' end tok from afiliado_dominio order by email`);
    console.log('== todos os dominios cadastrados (' + d.rows.length + ')');
    console.log(JSON.stringify(d.rows, null, 2));
    const l = await c.query(`select count(*) n from afiliado_dominio where email='logusempreendimentosdigitais@gmail.com'`);
    console.log('dominios do PRODUTOR (logus):', l.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
