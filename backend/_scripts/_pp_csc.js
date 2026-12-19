const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    // o funil cashclub (/csc/) roda em quais hosts?
    const h = await c.query(`select split_part(regexp_replace(page_url,'^https?://',''),'/',1) host, count(*) n
        from funnel_events where page_url ilike '%/csc/%' group by 1 order by n desc limit 10`);
    console.log('hosts do funil csc:'); console.log(JSON.stringify(h.rows, null, 2));

    // vendas Hub AI recentes: tem algum dado de dominio?
    const v = await c.query(`select transaction_id, created_at, raw_data->'metadata'->>'src' src,
        raw_data->>'url_tracking' ut, visitor_id,
        (raw_data->'metadata'->>'utm_source') utm
        from transactions where upper(raw_data->'product'->>'code')='PPPBFSJS'
        order by created_at desc limit 8`);
    console.log('\nvendas Hub AI recentes:'); console.log(JSON.stringify(v.rows, null, 2));

    // cashlot.pro apareceu alguma vez?
    const cl = await c.query(`select count(*) n from transactions where raw_data::text ilike '%cashlot%'`);
    console.log('\ntransacoes citando cashlot:', cl.rows[0].n);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
