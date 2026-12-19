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
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('resultado CAPI 2h', `select capi_success, lead_found, match_method, count(*)
        from capi_purchase_logs where created_at >= now() - interval '120 minutes'
        group by 1,2,3 order by 4 desc`);

    await q('amostra eventos sem sucesso', `select id, transaction_id, product, match_method, capi_response
        from capi_purchase_logs where created_at >= now() - interval '120 minutes' and capi_success is not true limit 3`);

    await q('eventos recebidos pelo fb', `select fb_events_received, count(*) from capi_purchase_logs
        where created_at >= now() - interval '120 minutes' group by 1 order by 2 desc`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
