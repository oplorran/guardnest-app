require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows: dom } = await pool.query(`
        SELECT email, host, status, pixel_id, length(coalesce(pixel_token,'')) toklen,
               updated_at_x.atualizado_em
          FROM afiliado_dominio ad
          LEFT JOIN LATERAL (SELECT ad2.atualizado_em FROM afiliado_dominio ad2 WHERE ad2.host = ad.host LIMIT 1) updated_at_x ON true
         WHERE email = 'gabrielgus2512@gmail.com' OR host IN ('infidelit.com','cashlot.pro')`);
    console.log('--- dominios dele ---');
    dom.forEach(r => console.log(r.email, '|', r.host, '| px=' + r.pixel_id, '| tok=' + r.toklen, '| status=' + r.status, '|', String(r.atualizado_em).slice(0, 10)));

    const { rows: rec } = await pool.query(`
        SELECT transaction_id, status, product, created_at, value
          FROM transactions
         WHERE created_at > now() - interval '3 days'
           AND (raw_data::text ILIKE '%GABRIE9726%' OR raw_data::text ILIKE '%PPA269KQ%')
         ORDER BY created_at DESC LIMIT 30`);
    console.log('\n--- transacoes 3 dias com o codigo ---');
    rec.forEach(r => console.log(r.created_at.toISOString().slice(5, 16), r.transaction_id, r.status, (r.product || '-').slice(0, 28), 'R$' + r.value));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
