'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const c = await pool.query(`SELECT column_name, data_type FROM information_schema.columns
                                 WHERE table_name='ac_self_release' ORDER BY ordinal_position`);
    console.log('\ncolunas de ac_self_release:');
    for (const x of c.rows) console.log('   ' + x.column_name.padEnd(16) + x.data_type);
    const col = c.rows.find(x => /time|date/.test(x.data_type))?.column_name;
    const n = await pool.query(`SELECT count(*)::int n${col ? `, max(${col}) u` : ''} FROM ac_self_release`);
    console.log('\n   registros: ' + n.rows[0].n + (col ? '   último: ' + n.rows[0].u : ''));
    if (col) {
        const r = await pool.query(`SELECT count(*)::int n FROM ac_self_release WHERE ${col} > now()-interval '2 hours'`);
        console.log('   nas últimas 2h: ' + r.rows[0].n);
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
