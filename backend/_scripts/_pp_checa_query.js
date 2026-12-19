const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

// reproduz EXATAMENTE a query do catch-up (facebook-capi.js:1238)
const SQL = `SELECT ad.host, ad.pixel_id
               FROM afiliado_codigos ac
               JOIN afiliado_dominio ad ON ad.email = REPLACE(ac.grupo, 'e:', '')
              WHERE ac.codigo = $1
                AND ad.pixel_id IS NOT NULL AND ad.pixel_id <> ''
                AND ad.pixel_token IS NOT NULL AND ad.pixel_token <> ''`;

(async () => {
    await c.connect();

    const g = await c.query(`select codigo, grupo from afiliado_codigos where codigo in ('PPA269L5','PPA269JB','PPA269KQ')`);
    console.log('== grupo desses codigos'); console.log(JSON.stringify(g.rows, null, 2));

    console.log('\n== a query do catch-up resolve?');
    for (const code of ['PPA269L5', 'PPA269JB', 'PPA269KQ', 'PPA269NH']) {
        const r = await c.query(SQL, [code]);
        console.log(`${code} -> ${r.rows.length} dominio(s): ${r.rows.map((x) => x.host).join(', ') || 'NADA'}`);
    }

    // o raw_data das 13 tem commission com affiliate?
    const raw = await c.query(`select transaction_id,
        jsonb_array_length(coalesce(raw_data->'commission','[]'::jsonb)) n_comm,
        raw_data->'commission' com
        from transactions where transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M')`);
    console.log('\n== raw_data guarda commission?'); console.log(JSON.stringify(raw.rows, null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
