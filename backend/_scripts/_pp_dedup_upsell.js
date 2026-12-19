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
    for (const code of CODES) {
        const t = await c.query('select email, product, value from transactions where transaction_id = $1', [code]);
        if (!t.rows.length) continue;
        const { email, product, value } = t.rows[0];
        const antes = await c.query(`select transaction_id, product, created_at from capi_purchase_logs
            where email = $1 and created_at < (select created_at from transactions where transaction_id = $2)`,[email, code]);
        const mesmoProdutoAntes = await c.query(`select transaction_id, product from capi_purchase_logs where email = $1 and product = $2`,[email, product]);
        console.log(`${code} | ${product} | ${value} | capi_antes=${antes.rows.length} | mesmo_produto_em_capi=${mesmoProdutoAntes.rows.length}`);
        if (mesmoProdutoAntes.rows.length) console.log('   mesmo produto já logado:', mesmoProdutoAntes.rows.map(r => r.transaction_id).join(','));
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
