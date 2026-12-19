const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
(async () => {
    await c.connect();
    const t = await c.query(`select transaction_id, visitor_id visitor, raw_data from transactions
        where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)`, [SKIP]);

    let viaHost = 0, viaCodigo = 0, uniao = 0, sobra = 0;

    for (const row of t.rows) {
        const rd = row.raw_data || {}; const md = rd.metadata || {};
        const comm = Array.isArray(rd.commission) ? rd.commission : [];
        const codigo = (comm.find((x) => x && x.affiliation_type_enum_key === 'affiliate') || {}).affiliation_code
            || md.src || md.ref || null;

        // 1) host pelo visitor_id
        let host = 0;
        if (row.visitor) {
            const r = await c.query(`select 1 from funnel_events fe join afiliado_dominio ad
                on fe.page_url ilike '%' || ad.host || '%' and ad.pixel_token is not null and ad.pixel_token <> ''
                where fe.visitor_id=$1 and fe.page_url not ilike '%/upsell/%' limit 1`, [row.visitor]);
            host = r.rows.length;
        }
        // 2) codigo -> dominio com pixel
        let cod = 0;
        if (codigo) {
            const r = await c.query(`select 1 from afiliado_codigos ac join afiliado_dominio ad
                on ad.email = replace(ac.grupo,'e:','') and ad.pixel_token is not null and ad.pixel_token <> ''
                where ac.codigo=$1 limit 1`, [String(codigo).toUpperCase()]);
            cod = r.rows.length;
        }
        if (host) viaHost++;
        if (cod) viaCodigo++;
        if (host || cod) uniao++; else sobra++;
    }

    console.log('barradas 7d:', t.rows.length);
    console.log('resolvem por HOST:', viaHost, '| por CODIGO:', viaCodigo, '| uniao:', uniao);
    console.log('SEM nenhuma resolucao (manter skip):', sobra);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
