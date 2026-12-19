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

    await q('colunas postback_logs', `select column_name from information_schema.columns where table_name='postback_logs' order by ordinal_position`);
    await q('postbacks ultimas 3h', `select count(*) from postback_logs where created_at >= now() - interval '3 hours'`);
    await q('postbacks por hora hoje', `select to_char(date_trunc('hour', created_at),'HH24:00') h, count(*) from postback_logs where created_at >= '2026-12-18' group by 1 order by 1`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
