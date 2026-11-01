'use strict';
// READ-ONLY. O console e outro projeto/banco. O que dele chega ate o nosso?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const r = await pool.query(`
        SELECT c.relname tabela, c.reltuples::bigint linhas
          FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relkind='r'
           AND (c.relname ~* 'credit|recharge|console|usage|uso|account|conta|analys|analis|tool|ferrament|spy|scan|report')
         ORDER BY 2 DESC`);
    console.log('\nTABELAS ligadas a console/credito no banco do funil:');
    for (const x of r.rows) console.log('  ' + x.tabela.padEnd(38) + ' ~' + x.linhas + ' linhas');

    console.log('\nCOLUNAS de cada uma:');
    for (const x of r.rows) {
        const c = await pool.query(`SELECT column_name FROM information_schema.columns
                                     WHERE table_name=$1 ORDER BY ordinal_position`, [x.tabela]);
        console.log('  ' + x.tabela + ': ' + c.rows.map(y => y.column_name).join(', '));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
