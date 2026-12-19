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
    const r = await c.query(`select id, body from postback_logs
        where content_type = 'PP_ERROR_NO_EMAIL' order by id desc limit 10`);
    for (const row of r.rows) {
        const b = row.body || {};
        console.log(row.id, '|', b.code || b.transactionCode, '|', b.sale_status_enum_key || b.mappedStatus, '|', JSON.stringify(b.customer || b.email || null).slice(0, 120));
    }

    const n = await c.query(`select count(*) from postback_logs where content_type='PP_ERROR_NO_EMAIL'`);
    console.log('\ntotal historico:', n.rows[0].count);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
