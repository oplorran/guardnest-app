const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const t = await c.query(`select table_name from information_schema.tables
        where table_schema='public' and (table_name ilike '%afiliado%' or table_name ilike '%dominio%')`);
    console.log('tabelas de afiliado/dominio:', JSON.stringify(t.rows));

    // a venda 1 e 2: qual codigo em cada, e o funil do codigo
    const v = await c.query(`select t.transaction_id, t.raw_data->'metadata'->>'src' src, ac.funil, ac.nome
        from transactions t left join afiliado_codigos ac on ac.codigo = t.raw_data->'metadata'->>'src'
        where t.transaction_id in ('PP_PPCPMTB5HOM7HCQMN7','PP_PPCPMTB5HOM1ACTMH4')`);
    console.log('\ncodigo/funil por venda:'); console.log(JSON.stringify(v.rows, null, 2));

    // o painel do afiliado guarda qual dominio para qual funil?
    const p = await c.query(`select table_name from information_schema.tables where table_schema='public'
        and table_name in ('afiliado_dominios_log','afiliados','afiliado_pixels')`);
    console.log('\noutras:', JSON.stringify(p.rows));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
