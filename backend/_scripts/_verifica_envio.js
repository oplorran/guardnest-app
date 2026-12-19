const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const r = await c.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url, created_at
        from capi_purchase_logs
        where created_at >= now() - interval '20 minutes' and pixel_name <> 'SKIPPED_NOT_META'
        order by created_at desc limit 25`);
    console.log('enviados nos ultimos 20 min: ' + r.rows.length);
    const porPixel = {};
    for (const x of r.rows) porPixel[x.pixel_id] = (porPixel[x.pixel_id] || 0) + 1;
    console.log('agrupado por pixel:', JSON.stringify(porPixel, null, 2));
    console.log('sucessos:', r.rows.filter((x) => x.capi_success).length, '| falhas:', r.rows.filter((x) => !x.capi_success).length);
    console.log('\namostra:'); console.log(JSON.stringify(r.rows.slice(0, 5), null, 2));
    const tod = await c.query(`select pixel_id, count(*) n from capi_purchase_logs
        where created_at >= now() - interval '20 minutes' group by 1 order by n desc`);
    console.log('\ntodos os pixels tocados:'); console.log(JSON.stringify(tod.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
