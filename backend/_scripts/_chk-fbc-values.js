const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    const r = await pool.query(`
        SELECT t.transaction_id, t.email,
               t.fbc, t.fbp,
               t.raw_data->'metadata'->>'utm_source' AS md_utm,
               t.raw_data->'metadata'->>'_fbc' AS md_fbc,
               t.raw_data->'venda'->>'utm_source' AS v_utm,
               t.raw_data->'venda'->>'_fbc' AS v_fbc,
               t.raw_data->>'utm_source' AS root_utm,
               t.raw_data->>'_fbc' AS root_fbc,
               t.raw_data->>'fbclid' AS root_fbclid
        FROM transactions t
        LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
        WHERE t.status = 'approved' 
          AND c.transaction_id IS NULL
          AND t.created_at >= NOW() - INTERVAL '7 days'
          AND t.email IS NOT NULL
        ORDER BY t.created_at DESC
    `);
    console.log('=== fbc/utm values para transações pendentes ===');
    r.rows.forEach(x => {
        console.log(`\n${x.transaction_id} (${x.email}):`);
        console.log(`  t.fbc     = ${x.fbc || 'NULL'}`);
        console.log(`  t.fbp     = ${x.fbp || 'NULL'}`);
        console.log(`  md.utm    = ${x.md_utm || 'NULL'}`);
        console.log(`  md._fbc   = ${x.md_fbc || 'NULL'}`);
        console.log(`  v.utm     = ${x.v_utm || 'NULL'}`);
        console.log(`  v._fbc    = ${x.v_fbc || 'NULL'}`);
        console.log(`  root.utm  = ${x.root_utm || 'NULL'}`);
        console.log(`  root._fbc = ${x.root_fbc || 'NULL'}`);
        console.log(`  fbclid    = ${x.root_fbclid || 'NULL'}`);
        
        // Simula hasPaidMetaSignal
        const fbc = x.fbc || x.md_fbc || x.v_fbc || x.root_fbc || null;
        const utmSource = x.md_utm || x.v_utm || x.root_utm || null;
        const fbclid = x.root_fbclid || null;
        const hasFbc = fbc && /^fb\.1\./i.test(String(fbc));
        const hasFbclid = fbclid && String(fbclid).trim().length > 0;
        const PAID_META_SOURCE = /^(fb|facebook|ig|instagram|meta|an)([._-]|$)/i;
        const hasUtm = utmSource && PAID_META_SOURCE.test(utmSource);
        const signal = hasFbc || hasFbclid || hasUtm;
        console.log(`  >>> hasPaidMetaSignal = ${signal} (fbc_ok=${hasFbc}, fbclid=${hasFbclid}, utm_ok=${hasUtm})`);
    });

    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
