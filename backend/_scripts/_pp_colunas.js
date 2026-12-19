const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const r = await c.query(`select column_name from information_schema.columns
        where table_name='transactions' and (column_name ilike '%host%' or column_name ilike '%dom%'
        or column_name ilike '%origem%' or column_name ilike '%page%' or column_name ilike '%url%')`);
    console.log('colunas de origem em transactions:', JSON.stringify(r.rows));

    const f = await c.query(`select count(*) n from transactions
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)`, [SKIP]);
    console.log('vendas afiliado barradas hoje (7d):', f.rows[0].n);

    const c2 = await c.query(`select count(*) n from transactions
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
          and visitor_id is not null`, [SKIP]);
    console.log('  ...com visitor_id (resolvivel):', c2.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
