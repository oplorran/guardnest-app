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

    let unico = 0, ambiguoComVid = 0, ambiguoSemVid = 0, semDominio = 0;

    for (const row of t.rows) {
        const rd = row.raw_data || {};
        const md = rd.metadata || {};
        const comm = Array.isArray(rd.commission) ? rd.commission : [];
        const codigo = (comm.find((x) => x && x.affiliation_type_enum_key === 'affiliate') || {}).affiliation_code
            || md.src || md.ref || null;

        let hosts = [];
        if (codigo) {
            const r = await c.query(`select ad.host from afiliado_codigos ac
                join afiliado_dominio ad on ad.email = replace(ac.grupo,'e:','')
                where ac.codigo=$1 and ad.pixel_token is not null and ad.pixel_token <> ''`, [String(codigo).toUpperCase()]);
            hosts = r.rows.map((x) => x.host);
        }
        if (!hosts.length) { semDominio++; continue; }
        if (hosts.length === 1) { unico++; continue; }
        if (row.visitor) ambiguoComVid++; else ambiguoSemVid++;
    }

    console.log('total barradas 7d:', t.rows.length);
    console.log('codigo -> 1 dominio (seguro):', unico);
    console.log('codigo -> N dominios COM visitor_id (desempata):', ambiguoComVid);
    console.log('codigo -> N dominios SEM visitor_id (ambiguo):', ambiguoSemVid);
    console.log('codigo desconhecido / sem dominio com pixel:', semDominio);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
