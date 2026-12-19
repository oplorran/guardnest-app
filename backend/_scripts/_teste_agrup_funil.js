'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
const fr = require('../src/lib/funnel-registry');
const cp = require('../src/lib/credit-product');
(async () => {
    const funnels = fr.list();
    const caseSql = funnels.map((f) => `WHEN (${fr.get(f.key).txWhere}) THEN '${f.key}'`).join('\n         ');
    const creditSql = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%' OR product ILIKE '%console boost%')`;
    const { rows } = await pool.query(`
        WITH base AS (
          SELECT upper(raw_data->'product'->>'code') AS codigo,
                 CASE
                   WHEN ${creditSql} THEN 'credits'
                   ${caseSql}
                   ELSE 'outros'
                 END AS funil
            FROM transactions
           WHERE raw_data->'product'->>'code' IS NOT NULL
             AND created_at >= NOW() - INTERVAL '180 days'
             AND upper(raw_data->'metadata'->>'src') LIKE 'PPA%'
        )
        SELECT codigo, funil, COUNT(*)::int n FROM base GROUP BY 1,2 ORDER BY 1, n DESC
    `);
    const porCod = {};
    for (const r of rows) { (porCod[r.codigo] = porCod[r.codigo] || []).push([r.funil, r.n]); }
    const grupos = {};
    for (const [cod, arr] of Object.entries(porCod)) {
        const dom = arr.sort((a, b) => b[1] - a[1])[0][0];
        (grupos[dom] = grupos[dom] || []).push(cod);
    }
    for (const [k, v] of Object.entries(grupos)) console.log(k, '->', v.length, 'codigos:', v.join(','));
    console.log('\ntest isCreditProduct:', cp.isCreditProduct('Créditos Gram Espião', 'PPPBF78R'));
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
