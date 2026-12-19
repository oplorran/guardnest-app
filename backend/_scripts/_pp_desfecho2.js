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

    let porHostDireto = 0, semVid = 0, vidSemEvento = 0, semHostComPixel = 0;

    for (const row of t.rows) {
        if (!row.visitor) { semVid++; continue; }
        const ev = await c.query(`select fe.page_url from funnel_events fe
            join afiliado_dominio ad on fe.page_url ilike '%' || ad.host || '%'
                 and ad.pixel_token is not null and ad.pixel_token <> ''
            where fe.visitor_id = $1 and fe.page_url not ilike '%/upsell/%'
            order by fe.created_at desc limit 1`, [row.visitor]);
        if (ev.rows.length) porHostDireto++;
        else {
            const tot = await c.query(`select count(*) n from funnel_events where visitor_id=$1 and page_url is not null`, [row.visitor]);
            if (Number(tot.rows[0].n) === 0) vidSemEvento++; else semHostComPixel++;
        }
    }

    console.log('total barradas 7d:', t.rows.length);
    console.log('resolve page_url -> host com pixel:', porHostDireto);
    console.log('sem visitor_id (irresolvivel):', semVid);
    console.log('visitor_id sem nenhum evento:', vidSemEvento);
    console.log('tem eventos mas nenhum host com pixel:', semHostComPixel);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
