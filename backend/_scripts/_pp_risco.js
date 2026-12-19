const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const CODES = ['PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOK96G1PYP','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKDH3BDNH','PP_PPCPMTB5HOKJKL8517','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOKOB54G7A','PP_PPCPMTB5HOLAC4H3UX','PP_PPCPMTB5HOLAC6EL39','PP_PPCPMTB5HOLDHI58LG','PP_PPCPMTB5HOLDIAF9DP','PP_PPCPMTB5HOLDHJTQGQ','PP_PPCPMTB5HOLDHKTKWU','PP_PPCPMTB5HOLE6P6ARH','PP_PPCPMTB5HOLE6ONFRV','PP_PPCPMTB5HOLE6M5UR1','PP_PPCPMTB5HOM0C1Z0ID','PP_PPCPMTB5HOM1ACTMH4','PP_PPCPMTB5HOM0C5NH5C','PP_PPCPMTB5HOLL25EYXP','PP_PPCPMTB5HOM7HCQMN7'];

(async () => {
    await c.connect();
    let comCodigo = 0, soPorVid = 0, semNada = 0, bloqueadas = 0;

    for (const code of CODES) {
        const t = await c.query(`select visitor_id, raw_data->'product'->>'code' pcode,
            (select count(*) from jsonb_array_elements(coalesce(raw_data->'commission','[]'::jsonb)) x
              where x->>'affiliation_type_enum_key'='affiliate') tem_afil
            from transactions where transaction_id=$1`, [code]);
        if (!t.rows.length) { console.log(code, 'NAO EXISTE'); continue; }
        const { visitor_id, pcode, tem_afil } = t.rows[0];

        let viaCodigo = 0;
        if (Number(tem_afil) > 0) {
            const cd = await c.query(`select c.codigo from jsonb_array_elements((select raw_data->'commission' from transactions where transaction_id=$1)) x
                join afiliado_codigos c on c.codigo = x->>'affiliation_code'
                join afiliado_dominio ad on ad.email = replace(c.grupo,'e:','') and ad.pixel_token is not null`, [code]);
            viaCodigo = cd.rows.length;
        }

        let viaVid = 0;
        if (visitor_id) {
            const v = await c.query(`select 1 from funnel_events fe
                join afiliado_dominio ad on fe.page_url ilike '%'||ad.host||'%' and ad.pixel_token is not null
                where fe.visitor_id=$1 and fe.page_url not ilike '%/upsell/%' limit 1`, [visitor_id]);
            viaVid = v.rows.length;
        }

        const SKIP = ['PPPBFSK2','PPPBFSK3','PPPBFSK4','PPPBFSK5','PPPBFSJO','PPPBFSJP','PPPBFSJQ','PPPBFSPA','PPPBFSP8'];
        const bloq = SKIP.includes(String(pcode || '').toUpperCase());

        if (viaCodigo) comCodigo++;
        else if (viaVid) soPorVid++;
        else semNada++;
        if (bloq) bloqueadas++;
    }

    console.log(`\ntotal analisado: ${CODES.length}`);
    console.log('resolve por CODIGO de afiliado:', comCodigo);
    console.log('resolve so por visitor_id -> page_url:', soPorVid);
    console.log('NAO resolve (cairia no pixel padrao):', semNada);
    console.log('bloqueadas por LOVETRACK_SKIP_CODES:', bloqueadas);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
