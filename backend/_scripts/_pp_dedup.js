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

    // duplicidade de evento Purchase enviado ao Meta no replay
    await q('transaction_id duplicado em capi (2h)', `select transaction_id, count(*) n
        from capi_purchase_logs where created_at >= now() - interval '120 minutes' and capi_success = true
        group by 1 having count(*) > 1 order by 2 desc limit 10`);

    await q('event_id duplicado', `select event_id, count(*) n, count(distinct transaction_id) txs
        from capi_purchase_logs where created_at >= now() - interval '120 minutes' and capi_success = true
        group by 1 having count(*) > 1 order by 2 desc limit 10`);

    await q('pixels usados no replay', `select coalesce(pixel_name,'(vazio)') p, count(*) from capi_purchase_logs
        where created_at >= now() - interval '120 minutes' group by 1 order by 2 desc`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
