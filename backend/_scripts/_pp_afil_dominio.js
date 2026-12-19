const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

(async () => {
    await c.connect();
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('tabelas de afiliado', `select table_name from information_schema.tables where table_schema='public' and table_name ilike '%afiliad%' order by 1`);
    await q('colunas afiliado_dominio', `select column_name from information_schema.columns where table_name='afiliado_dominio' order by ordinal_position`);
    await q('linhas afiliado_dominio', `select email, host, status, pixel_id is not null tem_pixel, pixel_token is not null tem_token from afiliado_dominio order by email`);
    await q('colunas tabela afiliados (se existir)', `select column_name from information_schema.columns where table_name in ('afiliados','affiliates') order by table_name, ordinal_position`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
