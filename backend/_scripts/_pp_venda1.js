const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    // onde esta o _fbp da venda 1?
    const r = await c.query(`select
        raw_data->'metadata'->>'_fbp' md_fbp,
        raw_data->>'_fbp' raiz_fbp,
        raw_data->'metadata'->>'_fbc' md_fbc,
        raw_data->'metadata'->>'fbp' md_fbp2,
        raw_data->'customer'->>'email' cust_email,
        (select string_agg(k, ',') from jsonb_object_keys(raw_data) k) chaves_raiz,
        (select string_agg(k, ',') from jsonb_object_keys(raw_data->'metadata') k) chaves_md
        from transactions where transaction_id='PP_PPCPMTB5HOM7HCQMN7'`);
    console.log(JSON.stringify(r.rows[0], null, 2));

    // o produto Hub AI e de qual dominio? PPPBFSJS
    const d = await c.query(`select host, email, pixel_id from afiliado_dominio where email='gabrielgus2512@gmail.com'`);
    console.log('\ndominios/pixels do afiliado:'); console.log(JSON.stringify(d.rows, null, 2));

    // Hub AI (PPPBFSJS) historicamente aparece em qual dominio?
    const h = await c.query(`select split_part(regexp_replace(fe.page_url,'^https?://',''),'/',1) host, count(*) n
        from transactions t join funnel_events fe on fe.visitor_id = t.visitor_id
        where upper(t.raw_data->'product'->>'code') = 'PPPBFSJS'
        group by 1 order by n desc limit 5`);
    console.log('\ndominios onde Hub AI (PPPBFSJS) aparece:'); console.log(JSON.stringify(h.rows, null, 2));

    // e o GramScope (PPPBFSK2)?
    const h2 = await c.query(`select split_part(regexp_replace(fe.page_url,'^https?://',''),'/',1) host, count(*) n
        from transactions t join funnel_events fe on fe.visitor_id = t.visitor_id
        where upper(t.raw_data->'product'->>'code') = 'PPPBFSK2'
        group by 1 order by n desc limit 5`);
    console.log('\ndominios onde GramScope (PPPBFSK2) aparece:'); console.log(JSON.stringify(h2.rows, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
