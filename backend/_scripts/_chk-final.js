const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    const r = await pool.query(`
        SELECT transaction_id, pixel_id, capi_success, fb_events_received, match_method, created_at
        FROM capi_purchase_logs
        WHERE created_at >= NOW() - INTERVAL '1 hour'
        ORDER BY created_at DESC
    `);
    console.log('=== Logs CAPI da última hora ===');
    console.log('Total:', r.rows.length);
    r.rows.forEach(x => console.log(
        (x.capi_success ? '✅' : '⏭️'),
        x.transaction_id?.padEnd(25),
        '| px:', (x.pixel_id || '-').padEnd(18),
        '| ev:', x.fb_events_received,
        '| match:', (x.match_method || '-').padEnd(20),
        '|', x.created_at?.toISOString().substring(11, 19)
    ));

    // Checar se ficou algo pendente
    const missing = await pool.query(`
        SELECT COUNT(*) FROM transactions t
        LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
        WHERE t.status = 'approved' AND c.transaction_id IS NULL
          AND t.created_at >= NOW() - INTERVAL '7 days'
          AND t.email IS NOT NULL
    `);
    console.log('\nTransações ainda pendentes de CAPI:', missing.rows[0].count);

    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
