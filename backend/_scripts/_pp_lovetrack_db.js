const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_lovetrack_web',
    user: 's_lovetrack_web',
    password: '4496821dfe3cdfd15962cead49854210a3b3',
});

(async () => {
    await c.connect();
    const q = async (label, sql, p) => {
        try { const r = await c.query(sql, p); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('transactions tem as 13?', `select count(*) n from transactions where transaction_id like 'PP_PPCPMTB5HOK%'`);
    await q('essas vendas existem aqui?', `select transaction_id, product, status from transactions
        where transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2')`);
    await q('capi_purchase_logs das 13', `select transaction_id, match_method, capi_success from capi_purchase_logs
        where transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2')`);
    await q('total transactions aqui', `select count(*) n from transactions`);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
