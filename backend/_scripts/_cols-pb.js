'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const c = await pool.query(
        "SELECT table_name, column_name, data_type FROM information_schema.columns " +
        "WHERE table_name IN ('postback_logs','zapspy_recharges') ORDER BY table_name, ordinal_position");
    let t = '';
    for (const x of c.rows) {
        if (x.table_name !== t) { t = x.table_name; console.log('\n--- ' + t); }
        console.log('   ' + x.column_name + ' : ' + x.data_type);
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
