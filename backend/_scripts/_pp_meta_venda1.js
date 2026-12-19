const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const r = await c.query(`select jsonb_pretty(raw_data->'metadata') md, jsonb_pretty(raw_data->'tracking') trk
        from transactions where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    console.log('METADATA venda 1:'); console.log(r.rows[0].md);
    console.log('\nTRACKING venda 1:'); console.log(r.rows[0].trk);

    // colunas fbc/fbp na transacao
    const f = await c.query(`select fbc, fbp, visitor_id, funnel_source, funnel_language
        from transactions where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    console.log('\ncolunas fbc/fbp:'); console.log(JSON.stringify(f.rows[0], null, 2));

    // o produto PPPBFSJS vende por qual funil? tem eventos?
    const p = await c.query(`select count(*) n from transactions where upper(raw_data->'product'->>'code')='PPPBFSJS'`);
    console.log('\ntotal de vendas Hub AI:', p.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
