'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const c = await pool.query(
        "SELECT column_name, data_type FROM information_schema.columns " +
        "WHERE table_name='transactions' ORDER BY ordinal_position");
    console.log('\n— colunas de transactions:');
    console.log('   ' + c.rows.map(x => x.column_name).join(', '));
    const s = await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name='transactions' " +
        "AND (column_name ILIKE '%src%' OR column_name ILIKE '%source%' OR column_name ILIKE '%utm%' " +
        "OR column_name ILIKE '%origin%' OR column_name ILIKE '%camp%')");
    console.log('\n— candidatas a "fonte": ' + (s.rows.map(x => x.column_name).join(', ') || '(nenhuma)'));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
