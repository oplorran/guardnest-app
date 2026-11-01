'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const t = await pool.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema='public' " +
        "AND (table_name LIKE '%email%' OR table_name LIKE '%resend%' OR table_name LIKE '%supress%' " +
        "OR table_name LIKE '%suppress%' OR table_name LIKE '%unsub%' OR table_name LIKE '%bounce%') ORDER BY 1");
    console.log('\n— tabelas de e-mail: ' + t.rows.map(x => x.table_name).join(', '));
    for (const x of t.rows) {
        const c = await pool.query(
            "SELECT column_name FROM information_schema.columns WHERE table_name=$1 ORDER BY ordinal_position",
            [x.table_name]);
        const n = await pool.query('SELECT count(*)::int n FROM ' + x.table_name);
        console.log('\n  ' + x.table_name + '  (' + n.rows[0].n + ' linhas)');
        console.log('     ' + c.rows.map(y => y.column_name).join(', '));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
