const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const r = await c.query(`select visitor_id, created_at, funnel_language from leads
        where lower(email)='akokooilmaritime@gmail.com' order by created_at desc limit 5`);
    console.log('leads da venda 1:'); console.log(JSON.stringify(r.rows, null, 2));

    for (const row of r.rows) {
        if (!row.visitor_id) continue;
        const e = await c.query(`select page_url, created_at from funnel_events where visitor_id=$1 order by created_at asc limit 5`, [row.visitor_id]);
        console.log(`\neventos de ${row.visitor_id}:`); console.log(JSON.stringify(e.rows, null, 2));
    }

    // coluna host existe em funnel_events?
    const col = await c.query(`select column_name from information_schema.columns where table_name='funnel_events' and column_name in ('host','page_url','page')`);
    console.log('\ncolunas relevantes:', JSON.stringify(col.rows));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
