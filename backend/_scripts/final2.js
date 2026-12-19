require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at::date d,
               COALESCE(body::jsonb->>'sale_status_enum', body::jsonb->'body'->>'sale_status_enum', 'wrap:' || (body::jsonb->>'event')) st,
               COUNT(*) n
          FROM postback_logs WHERE created_at > now() - interval '8 days'
         GROUP BY 1,2 ORDER BY 1 DESC, n DESC`);
    console.log('--- status recebidos por dia ---');
    rows.forEach(r => console.log(r.d.toISOString().slice(0,10), '|', r.st, '|', r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
