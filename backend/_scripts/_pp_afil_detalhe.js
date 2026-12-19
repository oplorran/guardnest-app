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
          and exists (
            select 1 from jsonb_array_elements(coalesce(body->'commission','[]'::jsonb)) x
            where x->>'affiliation_type_enum_key' = 'affiliate'
          )
        order by id`);

    const STATUS = { 1: 'pending', 2: 'approved', 3: 'in_process', 4: 'in_mediation', 5: 'rejected', 6: 'cancelled', 7: 'refunded', 9: 'chargeback' };
    const porAfil = new Map();
    const porStatus = new Map();
    const linhas = [];

    for (const row of r.rows) {
        const d = row.body;
        const afil = (d.commission || []).filter((x) => x.affiliation_type_enum_key === 'affiliate').map((x) => x.affiliation_code);
        const st = STATUS[Number(d.sale_status_enum)] || 'outro';
        for (const a of afil) porAfil.set(a, (porAfil.get(a) || 0) + 1);
        porStatus.set(st, (porStatus.get(st) || 0) + 1);
        linhas.push({ code: d.code, afil: afil.join(','), status: st, produto: d.product && d.product.name, valor: d.sale_amount, src: d.metadata && d.metadata.src, data: d.date_approved || d.date_created });
    }

    console.log('== vendas com afiliado por afiliado');
    console.log([...porAfil.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} = ${v}`).join('\n'));

    console.log('\n== por status');
    console.log([...porStatus.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} = ${v}`).join('\n'));

    console.log('\n== aprovadas de afiliado (detalhe)');
    const aprovadas = linhas.filter((l) => l.status === 'approved');
    console.log('total aprovadas:', aprovadas.length);
    console.log(JSON.stringify(aprovadas.map((l) => ({ ...l })).slice(0, 50), null, 2));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
