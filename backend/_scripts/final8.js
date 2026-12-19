require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT transaction_id, status, created_at FROM transactions
         WHERE transaction_id LIKE '%PP_PG_PG_%' OR transaction_id LIKE 'PP_PG_%PG_%'
         ORDER BY created_at DESC LIMIT 8`);
    console.log('--- tx com id duplicado PG_PG ---');
    rows.forEach(r => console.log(r.created_at.toISOString().slice(5,16), r.transaction_id, r.status));

    const { rows: q } = await pool.query(`
        SELECT COUNT(*) n FROM transactions WHERE transaction_id LIKE '%PG_PG_%'`);
    console.log('total PG_PG:', q[0].n);

    const { rows: ch } = await pool.query(`
        SELECT body::jsonb->'body'->'data'->>'code' c, body::jsonb->'body'->'data'->>'globalOrderId' g,
               COUNT(*) n, MAX(created_at) ultimo
          FROM postback_logs WHERE created_at > now() - interval '3 hours'
         GROUP BY 1,2 ORDER BY n DESC LIMIT 10`);
    console.log('\n--- chargebacks repetidos hoje (code/globalOrderId) ---');
    ch.forEach(r => console.log('code=' + r.c, '| global=' + r.g, '| n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
