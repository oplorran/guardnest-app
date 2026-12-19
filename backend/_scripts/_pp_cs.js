const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const col = await c.query(`select column_name, data_type from information_schema.columns
        where table_name='cs_pageviews' order by ordinal_position`);
    console.log('colunas cs_pageviews:'); console.log(JSON.stringify(col.rows, null, 2));

    const h = await c.query(`select host, count(*) n, max(created_at) ultimo from cs_pageviews group by 1 order by n desc limit 15`);
    console.log('\nhosts em cs_pageviews:'); console.log(JSON.stringify(h.rows, null, 2));

    const ck = await c.query(`select count(*) n from cs_pageviews where host ilike '%cashlot%'`);
    console.log('\ncashlot em cs_pageviews:', ck.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
