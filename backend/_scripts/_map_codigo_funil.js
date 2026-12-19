'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
const fr = require('../src/lib/funnel-registry');
(async () => {
    const funnels = fr.list();
    const { rows } = await pool.query(`
        SELECT upper(t.raw_data->'product'->>'code') AS codigo,
               MAX(t.raw_data->'product'->>'name') AS nome,
               COUNT(*)::int AS n,
               array_agg(DISTINCT coalesce(t.funnel_language,'?')) AS langs
          FROM transactions t
         WHERE t.raw_data->'product'->>'code' IS NOT NULL
           AND t.created_at >= NOW() - INTERVAL '180 days'
         GROUP BY 1 HAVING COUNT(*) >= 2 ORDER BY n DESC
    `);
    for (const r of rows) {
        const { rows: hit } = await pool.query(`
            SELECT ${funnels.map((f, i) => `SUM(CASE WHEN ${f.title ? '' : ''}${(fr.get(f.key).txWhere)} THEN 1 ELSE 0 END)::int AS f${i}`).join(',')}
              FROM transactions
             WHERE upper(raw_data->'product'->>'code') = $1
               AND created_at >= NOW() - INTERVAL '180 days'`, [r.codigo]);
        const counts = funnels.map((f, i) => [f.key, hit[0]['f' + i]]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
        console.log(r.codigo, '|', (r.nome || '').slice(0, 48).padEnd(48), '|', r.n, '|', counts.map(c => c[0] + ':' + c[1]).join(' '));
    }
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
