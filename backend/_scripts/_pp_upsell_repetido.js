const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const CODES = ['PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKDH3BDNH','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOKOB54G7A','PP_PPCPMTB5HOLAC4H3UX','PP_PPCPMTB5HOLDHI58LG','PP_PPCPMTB5HOLDIAF9DP','PP_PPCPMTB5HOLE6M5UR1','PP_PPCPMTB5HOM0C1Z0ID','PP_PPCPMTB5HOM1ACTMH4'];

(async () => {
    await c.connect();
    console.log('code | produto | compras anteriores do MESMO email | status CAPI anterior');

    for (const code of CODES) {
        const t = await c.query('select email, product, value, created_at from transactions where transaction_id = $1', [code]);
        if (!t.rows.length) continue;
        const { email, product, created_at } = t.rows[0];

        // compras anteriores do mesmo email (qualquer produto) na tabela transactions
        const ant = await c.query(`select transaction_id, product, status from transactions
            where lower(email) = lower($1) and created_at < $2 order by created_at`,[email, created_at]);

        // a primeira compra do email teve evento CAPI?
        const primeira = ant.rows[0];
        let capiPrimeira = 'sem-compra-anterior';
        if (primeira) {
            const k = await c.query('select match_method, capi_success from capi_purchase_logs where transaction_id in ($1,$2)',[primeira.transaction_id, primeira.transaction_id.replace(/^PP_/,'')]);
            capiPrimeira = k.rows.length ? `${k.rows[0].match_method}/${k.rows[0].capi_success}` : 'SEM LOG';
        }
        console.log(`${code} | ${product} | ${ant.rows.length} | ${capiPrimeira}`);
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
