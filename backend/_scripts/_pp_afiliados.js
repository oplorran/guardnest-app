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
    const r = await c.query(`
        select id, body
        from postback_logs
        where created_at >= now() - interval '180 minutes'
          and content_type = 'perfectpay_webhook'
          and (body->>'code') is not null
          and (body->>'code') not like 'TESTE%'
          and (body->>'code') not like 'PPCPMTESTE%'
        order by id`);

    console.log('webhooks reais analisados:', r.rows.length);

    const tipos = new Map();
    const comSrc = [];
    const comAfiliadoNaComissao = [];

    for (const row of r.rows) {
        const d = row.body;
        const code = d.code;
        const src = d.metadata ? d.metadata.src : null;
        const sck = d.metadata ? d.metadata.sck : null;
        if (src) comSrc.push({ code, src, sck });

        const com = Array.isArray(d.commission) ? d.commission : [];
        for (const x of com) {
            const t = x.affiliation_type_enum_key || '(nulo)';
            tipos.set(t, (tipos.get(t) || 0) + 1);
        }
        const afil = com.filter((x) => (x.affiliation_type_enum_key || '') === 'affiliate' || (x.affiliation_type_enum_key || '') === 'affiliated');
        if (afil.length) comAfiliadoNaComissao.push({ code, afiliados: afil.map((a) => a.affiliation_code) });
    }

    console.log('\n== tipos de afiliacao na comissao');
    console.log([...tipos.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} = ${v}`).join('\n'));

    console.log('\n== vendas com metadata.src preenchido:', comSrc.length);
    const porSrc = new Map();
    for (const x of comSrc) porSrc.set(x.src, (porSrc.get(x.src) || 0) + 1);
    console.log([...porSrc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${k} = ${v}`).join('\n') || '(nenhum)');

    console.log('\n== vendas com afiliado (nao produtor) na comissao:', comAfiliadoNaComissao.length);
    console.log(JSON.stringify(comAfiliadoNaComissao.slice(0, 10), null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
