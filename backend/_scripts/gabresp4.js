require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows: d } = await pool.query(`
        SELECT date_trunc('day', created_at)::date dia, pixel_name, COUNT(*) n, COUNT(DISTINCT pixel_id) px
          FROM capi_purchase_logs
         WHERE created_at > now() - interval '6 days'
           AND (pixel_name ILIKE '%afiliado%' OR pixel_name ILIKE '%SKIPPED%')
         GROUP BY 1,2 ORDER BY 1 DESC, n DESC`);
    console.log('--- envio por dia ---');
    d.forEach(r => console.log(r.dia.toISOString().slice(0, 10), '|', (r.pixel_name||'-').slice(0,26), '| n=' + r.n));

    const { rows: dom } = await pool.query(`
        SELECT email, host, pixel_id, length(pixel_token) toklen, created_at
          FROM afiliado_dominio
         WHERE email = 'gabrielgus2512@gmail.com' OR host IN ('infidelit.com','cashlot.pro')`);
    console.log('\n--- dominios/pixels dele ---');
    dom.forEach(r => console.log(r.host, '| px=' + r.pixel_id, '| token_len=' + r.toklen, '| ativo=' + r.ativo, '|', r.created_at.toISOString().slice(0,10)));

    const { rows: rec } = await pool.query(`
        SELECT transaction_id, status, product, created_at, value
          FROM transactions
         WHERE created_at > now() - interval '3 days'
           AND raw_data::text ILIKE '%GABRIE9726%'
         ORDER BY created_at DESC`);
    console.log('\n--- transacoes 3 dias com o codigo ---');
    rec.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id, r.status, (r.product||'-').slice(0,28), 'R$' + r.value));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });


