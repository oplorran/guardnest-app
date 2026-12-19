const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
(async () => {
    await c.connect();
    const ids = (await c.query(`select transaction_id from transactions where email like 'teste.affhost.%' or email like 'teste.final.%'`)).rows.map((r) => r.transaction_id);
    console.log('removendo', ids.length, 'transacoes de teste:', ids.join(', '));
    if (ids.length) {
        const d1 = await c.query(`delete from capi_purchase_logs where transaction_id = any($1)`, [ids]);
        const d2 = await c.query(`delete from transactions where transaction_id = any($1)`, [ids]);
        console.log('capi removidos:', d1.rowCount, '| transacoes removidas:', d2.rowCount);
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
