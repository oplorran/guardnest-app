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

    // as 4 linhas de GramScope que EXISTEM
    await q('linhas CAPI de GramScope (qualquer data)', `select transaction_id, pixel_name, match_method, capi_success, created_at
        from capi_purchase_logs where product ilike '%gramscope%' order by id desc limit 10`);

    // o produto dessas 13 existe em capi em outros dias?
    await q('produtos dos 13 em capi (qualquer data)', `select product, count(*) n, max(created_at) ultimo
        from capi_purchase_logs
        where product in ('LoveScope','Backup Message','Gram - Backup Message','GramScope')
        group by 1`);

    // essas 13 vem de qual funil?
    await q('funnel_source dos 13', `select funnel_source, funnel_language, count(*) n from transactions t
        where upper(t.transaction_id) in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKDH3BDNH','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOKOB54G7A','PP_PPCPMTB5HOLAC4H3UX','PP_PPCPMTB5HOLDHI58LG','PP_PPCPMTB5HOLDIAF9DP','PP_PPCPMTB5HOLE6M5UR1','PP_PPCPMTB5HOM0C1Z0ID','PP_PPCPMTB5HOM1ACTMH4')
        group by 1,2`);

    // e os 11 que enviaram?
    await q('funnel_source dos que enviaram', `select funnel_source, funnel_language, count(*) n
        from transactions t where upper(t.transaction_id) in (
          select upper('PP_'||transaction_id) from capi_purchase_logs
          where created_at >= now() - interval '180 minutes' and capi_success)
        or upper(t.transaction_id) in (
          select upper(transaction_id) from capi_purchase_logs
          where created_at >= now() - interval '180 minutes' and capi_success)
        group by 1,2`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
