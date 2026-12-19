const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const cols = await c.query(`select column_name from information_schema.columns where table_name='capi_purchase_logs' order by 1`);
    console.log('colunas capi_purchase_logs:', cols.rows.map((x) => x.column_name).join(', '));

    const a = await c.query(`select count(*) n from capi_purchase_logs cl
        where cl.transaction_id in (select transaction_id from transactions
          where status='approved' and created_at >= now() - interval '7 days'
            and upper(coalesce(raw_data->'product'->>'code','')) = any($1))`, [SKIP]);
    console.log('as 127 ja tem log em capi_purchase_logs:', a.rows[0].n);

    // qualquer evento com o codigo dessas vendas no event_id
    const b = await c.query(`select count(distinct l.id) n from capi_event_logs l
        where exists (select 1 from transactions t where t.status='approved'
          and t.created_at >= now() - interval '7 days'
          and upper(coalesce(t.raw_data->'product'->>'code','')) = any($1)
          and l.event_id like 'perfectpay_' || replace(t.transaction_id,'PP_','') || '%')`, [SKIP]);
    console.log('eventos ja disparados p/ essas vendas:', b.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
