const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    // Primeiro: quantas transações estão pendentes de CAPI?
    const missing = await pool.query(`
        SELECT t.transaction_id, t.email, t.product, t.value, t.status,
               t.funnel_language, t.created_at,
               t.fbc IS NOT NULL AS has_fbc, t.fbp IS NOT NULL AS has_fbp
        FROM transactions t
        LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
        WHERE t.status = 'approved' 
          AND c.transaction_id IS NULL
          AND t.created_at >= NOW() - INTERVAL '7 days'
          AND t.email IS NOT NULL
        ORDER BY t.created_at DESC
    `);

    console.log('=== Transações aprovadas sem CAPI (últimos 7 dias) ===');
    console.log('Total:', missing.rows.length);
    missing.rows.forEach(r => console.log(
        ' ', r.transaction_id.padEnd(15),
        '|', r.email.substring(0, 30).padEnd(30),
        '|', (r.product || '').substring(0, 40).padEnd(40),
        '| $' + r.value,
        '| fbc:', r.has_fbc, '| fbp:', r.has_fbp,
        '|', r.created_at.toISOString().substring(0, 16)
    ));

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
