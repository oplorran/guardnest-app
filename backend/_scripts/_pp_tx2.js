const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const sql = `select id, code, status, sale_amount, buyer_email, product_name, src, created_at
             from transactions
             where code like 'PPCPMTESTE%'
             order by id desc limit 5`;

c.connect()
    .then(() => c.query(sql))
    .then((r) => {
        console.log(JSON.stringify(r.rows, null, 2));
        return c.end();
    })
    .catch((e) => {
        console.log('ERRO', e.message);
        process.exit(1);
    });
