const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

(async () => {
    await c.connect();
    const r = await c.query(`select host, pixel_id, left(pixel_token,12) tok from afiliado_dominio
        where email='gabrielgus2512@gmail.com' order by host`);
    console.log('== pixels dos 2 dominios do afiliado');
    console.log(JSON.stringify(r.rows, null, 2));

    const iguais = new Set(r.rows.map((x) => x.pixel_id)).size;
    console.log('\npixels distintos:', iguais, '| dominios:', r.rows.length);

    // esses pixel_ids aparecem em outro afiliado?
    const col = await c.query(`select pixel_id, count(*) n, string_agg(host,',') hosts from afiliado_dominio group by 1 having count(*)>1`);
    console.log('\npixels compartilhados entre dominios:', JSON.stringify(col.rows, null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
