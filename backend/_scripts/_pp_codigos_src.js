const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const r = await c.query(`select upper(coalesce(raw_data->'metadata'->>'src', raw_data->'metadata'->>'ref')) cod,
        count(*) n,
        bool_or(exists (select 1 from afiliado_codigos ac where ac.codigo = upper(coalesce(raw_data->'metadata'->>'src', raw_data->'metadata'->>'ref')))) existe_codigo
        from transactions where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
          and coalesce(raw_data->'metadata'->>'src', raw_data->'metadata'->>'ref') ilike 'PPA%'
        group by 1 order by n desc`, [SKIP]);
    console.log('codigos src/ref das barradas:');
    for (const x of r.rows) console.log(`  ${x.cod} | ${x.n} vendas | existe em afiliado_codigos: ${x.existe_codigo}`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
