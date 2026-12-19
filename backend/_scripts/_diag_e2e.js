const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const t = await c.query(`select transaction_id, status, product, email,
        raw_data->'metadata'->>'aff_host' aff_host, created_at
        from transactions where transaction_id like 'PP_TESTE_AFFHOST_%' order by created_at desc limit 3`);
    console.log('transacoes de teste:'); console.log(JSON.stringify(t.rows, null, 2));

    const ids = t.rows.map((r) => r.transaction_id);
    if (ids.length) {
        const l = await c.query(`select transaction_id, pixel_id, pixel_name, capi_success, event_source_url
            from capi_purchase_logs where transaction_id = any($1)`, [ids]);
        console.log('logs de CAPI:'); console.log(JSON.stringify(l.rows, null, 2));

        const g = await c.query(`select transaction_id, event_name, blocked_reason, created_at
            from capi_event_logs where event_id like any($1) order by created_at desc`, [ids.map((i) => 'perfectpay_' + i.replace('PP_', '') + '%')]);
        console.log('eventos:'); console.log(JSON.stringify(g.rows, null, 2));
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
