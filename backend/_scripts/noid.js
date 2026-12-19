require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at,
               body::jsonb->'body'->'data'->>'globalOrderId' g,
               body::jsonb->'body'->'data'->>'orderId' oid,
               body::jsonb->'body'->'data'->>'status' st,
               body::jsonb->'body'->'data'->>'productName' prod
          FROM postback_logs
         WHERE created_at > now() - interval '3 hours'
           AND body::jsonb->'body'->'data'->>'globalOrderId' IS NULL
         ORDER BY created_at DESC LIMIT 15`);
    console.log('sem globalOrderId hoje:', rows.length);
    rows.forEach(r => console.log(r.created_at.toISOString().slice(11, 16), '| g=' + r.g, '| orderId=' + String(r.oid).slice(0, 12), '| st=' + r.st, '|', String(r.prod).slice(0, 24)));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
