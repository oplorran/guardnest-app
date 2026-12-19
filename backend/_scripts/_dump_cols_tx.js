'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    // onde está o funil da venda?
    const cols = await pool.query(`select column_name from information_schema.columns where table_name='transactions' order by ordinal_position`);
    console.log('transactions cols:', cols.rows.map(r => r.column_name).join(', '));

    const fe = await pool.query(`select column_name from information_schema.columns where table_name='funnel_events' order by ordinal_position`);
    console.log('\nfunnel_events cols:', fe.rows.map(r => r.column_name).join(', '));

    // distribuição dos códigos por valor de funnel_language (todos, não só PPA)
    const r = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') AS codigo,
               array_agg(DISTINCT coalesce(funnel_language,'?')) AS langs,
               COUNT(*)::int AS n
          FROM transactions
         WHERE raw_data->'product'->>'code' IS NOT NULL
           AND created_at >= NOW() - INTERVAL '180 days'
         GROUP BY 1 ORDER BY n DESC LIMIT 60
    `);
    r.rows.forEach(x => console.log(x.codigo, '|', x.langs.join(','), '|', x.n));
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
