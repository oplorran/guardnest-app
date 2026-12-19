const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

c.connect()
    .then(() =>
        c.query(`select column_name, data_type
                 from information_schema.columns
                 where table_name = 'transactions'
                 order by ordinal_position`)
    )
    .then((r) => {
        console.log(r.rows.map((x) => x.column_name).join(', '));
        return c.end();
    })
    .catch((e) => {
        console.log('ERRO', e.message);
        process.exit(1);
    });
