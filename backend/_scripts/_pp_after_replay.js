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
        try {
            const r = await c.query(sql);
            console.log('== ' + label);
            console.log(JSON.stringify(r.rows, null, 2));
        } catch (e) {
            console.log('== ' + label + ' ERRO: ' + e.message);
        }
    };

    await q('tabelas candidatas', `select table_name from information_schema.tables where table_schema='public' and (table_name ilike '%postback%' or table_name ilike '%capi%' or table_name ilike '%log%') order by 1`);
    await q('transacoes por dia (16-18)', `select date(created_at) d, count(*) from transactions where created_at >= '2026-12-16' group by 1 order by 1`);
    await q('total transactions', `select count(*) from transactions`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
