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

    await q('colunas afiliado_codigos', `select column_name from information_schema.columns where table_name='afiliado_codigos' order by ordinal_position`);
    await q('colunas afiliado_config', `select column_name from information_schema.columns where table_name='afiliado_config' order by ordinal_position`);

    // existe algum codigo PPA ligado a email? tenta colunas comuns
    await q('afiliado_codigos amostra', `select * from afiliado_codigos limit 5`);
    await q('afiliado_config amostra', `select * from afiliado_config limit 5`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
