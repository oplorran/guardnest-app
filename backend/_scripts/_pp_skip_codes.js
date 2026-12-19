const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const SKIP = (process.env.LOVETRACK_SKIP_CODES || 'PPPBFSK2,PPPBFSK3,PPPBFSK4,PPPBFSK5,PPPBFSJO,PPPBFSJP,PPPBFSJQ,PPPBFSPA,PPPBFSP8')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

const CODES = ['PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOK9704WDK','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKDH3BDNH','PP_PPCPMTB5HOKJ0H4IID','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOKOB54G7A','PP_PPCPMTB5HOLAC4H3UX','PP_PPCPMTB5HOLDHI58LG','PP_PPCPMTB5HOLDIAF9DP','PP_PPCPMTB5HOLE6M5UR1','PP_PPCPMTB5HOM0C1Z0ID','PP_PPCPMTB5HOM1ACTMH4'];

(async () => {
    await c.connect();
    const r = await c.query(`select transaction_id, product, raw_data->'product'->>'code' as code
        from transactions where transaction_id = any($1)`, [CODES]);
    let naLista = 0;
    for (const row of r.rows) {
        const na = SKIP.includes(String(row.code || '').toUpperCase());
        if (na) naLista++;
        console.log(`${na ? 'EXCLUIDO POR DESIGN' : 'DEVERIA TER ENVIADO'} | ${row.product} | codigo=${row.code}`);
    }
    console.log(`\n${naLista}/${r.rows.length} estao em LOVETRACK_SKIP_CODES`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
