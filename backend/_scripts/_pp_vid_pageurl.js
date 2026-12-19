const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const CODES = ['PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOB54G7A','PP_PPCPMTB5HOLAC4H3UX','PP_PPCPMTB5HOLDHI58LG','PP_PPCPMTB5HOLDIAF9DP','PP_PPCPMTB5HOLE6M5UR1','PP_PPCPMTB5HOM0C1Z0ID','PP_PPCPMTB5HOM1ACTMH4','PP_PPCPMTB5HOKDH3BDNH'];

(async () => {
    await c.connect();
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('colunas funnel_events', `select column_name from information_schema.columns where table_name='funnel_events' order by ordinal_position`);

    console.log('\n== resolve visitor_id -> page_url nessas 13 vendas');
    for (const code of CODES) {
        const t = await c.query(`select visitor_id, raw_data->'metadata'->>'sck' sck from transactions where transaction_id=$1`, [code]);
        if (!t.rows.length) continue;
        const vid = t.rows[0].visitor_id;
        if (!vid) { console.log(`${code} | SEM visitor_id | sck=${t.rows[0].sck}`); continue; }
        const ev = await c.query(`select page_url, created_at from funnel_events where visitor_id=$1 and page_url is not null order by created_at desc limit 3`, [vid]);
        console.log(`${code} | vid=${vid} | eventos com page_url=${ev.rows.length} | ${ev.rows.map((r) => r.page_url).join(' , ') || '-'}`);
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
