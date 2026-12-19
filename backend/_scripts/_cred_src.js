'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    const r = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') AS codigo,
               raw_data->'metadata'->>'src' AS src,
               raw_data->'product'->>'name' AS nome,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND (raw_data->'product'->>'code') IN ('PPPBF78R','PPPBF78L','PPPBFSJQ','PPPBFSK5','PPPBFB5D','PPPBFB5E')
         GROUP BY 1,2,3 ORDER BY n DESC LIMIT 20`);
    console.log(JSON.stringify(r.rows, null, 1));
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
