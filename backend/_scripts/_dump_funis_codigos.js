'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    const cols = await pool.query(`select column_name from information_schema.columns
        where table_name='transactions' and column_name in ('funnel','funnel_language','product','page_url') order by 1`);
    console.log('cols transactions:', cols.rows.map(r => r.column_name).join(','));

    const r = await pool.query(`
        SELECT upper(t.raw_data->'product'->>'code') AS codigo,
               t.raw_data->'product'->>'name' AS nome,
               t.funnel_language AS lang,
               COUNT(*)::int AS n
          FROM transactions t
         WHERE t.raw_data->'product'->>'code' IS NOT NULL
           AND t.created_at >= NOW() - INTERVAL '180 days'
           AND upper(t.raw_data->'product'->>'code') IN (SELECT upper(t2.raw_data->'product'->>'code')
                FROM transactions t2
                WHERE t2.created_at >= NOW() - INTERVAL '180 days'
                  AND t2.raw_data->'metadata'->>'src' LIKE 'PPA%')
         GROUP BY 1,2,3
         ORDER BY 1, n DESC
    `);
    console.log('linhas:', r.rows.length);
    for (const x of r.rows) console.log(x.codigo, '|', x.lang, '|', x.n, '|', x.nome);

    // amostra de nomes por funnel_language
    const l = await pool.query(`SELECT funnel_language, COUNT(*)::int n FROM transactions
        WHERE created_at >= NOW() - INTERVAL '180 days' GROUP BY 1 ORDER BY 2 DESC`);
    console.log('\nfunnel_language:', JSON.stringify(l.rows));
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
