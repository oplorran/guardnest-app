const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const r = await c.query(`select raw_data->>'url_tracking' ut, raw_data->>'checkout_type_enum' ct,
        raw_data->>'academy_access_url' aa from transactions where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    console.log('url_tracking:', JSON.stringify(r.rows[0], null, 2));

    // quantas vendas tem url_tracking util?
    const q = await c.query(`select count(*) total,
        count(*) filter (where raw_data->>'url_tracking' is not null and raw_data->>'url_tracking' <> '') com_ut
        from transactions where created_at >= now() - interval '7 days' and status='approved'`);
    console.log('\nvendas 7d:', JSON.stringify(q.rows[0]));

    const ex = await c.query(`select transaction_id, left(raw_data->>'url_tracking', 160) ut from transactions
        where raw_data->>'url_tracking' like 'http%' order by created_at desc limit 5`);
    console.log('\namostra url_tracking:'); console.log(JSON.stringify(ex.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
