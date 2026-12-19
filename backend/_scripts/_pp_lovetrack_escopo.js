const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_lovetrack_web',
    user: 's_lovetrack_web',
    password: '4496821dfe3cdfd15962cead49854210a3b3',
});

(async () => {
    await c.connect();
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('todas as transactions daqui', `select transaction_id, product, status, created_at from transactions order by created_at desc limit 15`);
    await q('tabelas de postback aqui', `select table_name from information_schema.tables where table_schema='public' and table_name ilike '%postback%'`);
    await q('postbacks por dia', `select date(created_at) d, count(*) n from postback_logs group by 1 order by 1 desc limit 10`);
    await q('capi por dia', `select date(created_at) d, count(*) n from capi_purchase_logs group by 1 order by 1 desc limit 10`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
