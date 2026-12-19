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

    await q('transacoes ANTIGAS tocadas nas ultimas 2h', `select count(*) as tocadas
        from transactions where updated_at >= now() - interval '120 minutes' and created_at < now() - interval '120 minutes'`);

    await q('status atual dessas antigas', `select status, count(*) from transactions
        where updated_at >= now() - interval '120 minutes' and created_at < now() - interval '120 minutes'
        group by 1 order by 2 desc`);

    await q('duplicatas por transaction_id', `select transaction_id, count(*) n from transactions
        where created_at >= now() - interval '120 minutes' group by 1 having count(*) > 1`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
