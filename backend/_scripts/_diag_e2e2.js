const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const t = await c.query(`select transaction_id, status, product, email,
        raw_data->'metadata'->>'aff_host' aff_host, raw_data->>'code' code_raw, created_at
        from transactions where email like 'teste.affhost.%' order by created_at desc limit 5`);
    console.log('por email:'); console.log(JSON.stringify(t.rows, null, 2));

    const ids = t.rows.map((r) => r.transaction_id);
    if (ids.length) {
        const l = await c.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url, created_at
            from capi_purchase_logs where transaction_id = any($1)`, [ids]);
        console.log('logs de CAPI:'); console.log(JSON.stringify(l.rows, null, 2));
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
