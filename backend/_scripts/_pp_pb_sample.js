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
    const r = await c.query(`select id, content_type, left(body::text, 400) as b from postback_logs where created_at >= now() - interval '120 minutes' order by id limit 3`);
    for (const row of r.rows) {
        console.log('--- id', row.id, '| ct:', row.content_type);
        console.log(row.b);
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
