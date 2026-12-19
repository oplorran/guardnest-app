const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const r = await c.query(`select
        count(*) total,
        count(*) filter (where exists (select 1 from jsonb_array_elements(coalesce(raw_data->'commission','[]'::jsonb)) x
              where x->>'affiliation_type_enum_key' = 'affiliate')) com_afiliado,
        count(*) filter (where coalesce(raw_data->'metadata'->>'src','') ilike 'PPA%' or coalesce(raw_data->'metadata'->>'ref','') ilike 'PPA%') src_ppa,
        count(*) filter (where visitor_id is not null) com_vid
        from transactions where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)`, [SKIP]);
    console.log(JSON.stringify(r.rows[0], null, 2));

    const h = await c.query(`select count(*) n from capi_event_logs where transaction_id in (
        select transaction_id from transactions where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1))`, [SKIP]);
    console.log('ja teem log de CAPI:', h.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
