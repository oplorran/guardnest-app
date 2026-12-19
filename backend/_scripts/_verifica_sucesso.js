const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const r = await c.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url
        from capi_purchase_logs where created_at >= now() - interval '25 minutes'
          and pixel_id is not null and pixel_id <> '' order by created_at desc`);
    for (const x of r.rows) {
        console.log(`${x.capi_success ? 'OK  ' : 'FALHA'} | ${x.pixel_id} | ${x.pixel_name} | ${x.event_source_url}`);
    }
    console.log('\ntotal:', r.rows.length, '| ok:', r.rows.filter((x) => x.capi_success).length);
    const erro = await c.query(`select capi_response from capi_purchase_logs
        where created_at >= now() - interval '25 minutes' and pixel_id is not null and pixel_id <> ''
          and coalesce(capi_success,false) = false limit 3`);
    console.log('resposta das falhas:', JSON.stringify(erro.rows, null, 2).slice(0, 600));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
