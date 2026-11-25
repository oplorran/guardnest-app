const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    const r = await pool.query(`
        SELECT * FROM capi_purchase_logs
        ORDER BY created_at DESC
        LIMIT 20
    `);
    console.log('=== capi_purchase_logs recentes ===');
    console.log('Total:', r.rows.length);
    r.rows.forEach(x => console.log(
        (x.transaction_id || '').padEnd(25), '|',
        (x.pixel_id || '').padEnd(20), '|',
        (x.result || '').substring(0, 70).padEnd(70), '|',
        x.created_at?.toISOString().substring(0, 19)
    ));

    // Checar as 13 pendentes de antes
    const missing = await pool.query(`
        SELECT t.transaction_id, t.created_at
        FROM transactions t
        LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
        WHERE t.status = 'approved'
          AND c.transaction_id IS NULL
          AND t.created_at >= NOW() - INTERVAL '7 days'
          AND t.email IS NOT NULL
        ORDER BY t.created_at DESC
    `);
    console.log('\n=== Transações aprovadas AINDA sem CAPI ===');
    console.log('Total:', missing.rows.length);
    missing.rows.forEach(x => console.log(
        ' ', x.transaction_id.padEnd(25), '|', x.created_at?.toISOString().substring(0, 19)
    ));

    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
