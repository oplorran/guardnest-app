'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    const ap = await pool.query(`
        SELECT p.id, p.nome, p.funil, p.checkout_uuid, ap.codigo
          FROM paggins_afiliado_produtos ap
          JOIN paggins_produtos p ON p.id = ap.produto_id
         WHERE ap.codigo = 'VINICI8087'`);
    console.log('paggins_afiliado_produtos (VINICI8087):', JSON.stringify(ap.rows, null, 1));

    const c = await pool.query(`select codigo, funil from afiliado_codigos
        where lower(email)='viniciuscorreiaperini@gmail.com' and funil is not null`);
    const ag = {};
    c.rows.forEach((r) => { ag[r.funil] = (ag[r.funil] || 0) + 1; });
    console.log('\nfunis dos codigos dele:', JSON.stringify(ag));

    const v = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') codigo,
               raw_data->'product'->>'name' nome,
               coalesce(funnel_language,'?') lang,
               raw_data->'metadata'->>'src' src,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND raw_data->'metadata'->>'src' LIKE 'PPA%'
           AND (raw_data->'product'->>'name' ILIKE '%cash%'
                OR raw_data->'product'->>'name' ILIKE '%csc%'
                OR upper(raw_data->'product'->>'code') IN ('PPPBF78R','PPPBF78L'))
         GROUP BY 1,2,3,4 ORDER BY n DESC LIMIT 20`);
    console.log('\nvendas cash/CSC com src PPA:', JSON.stringify(v.rows, null, 1));

    const v2 = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') codigo,
               max(raw_data->'product'->>'name') nome,
               max(funnel_language) lang,
               max(raw_data->'metadata'->>'src') src_exemplo,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND (raw_data->'product'->>'name' ILIKE '%cash%'
                OR raw_data->'product'->>'name' ILIKE '%csc%')
         GROUP BY 1 ORDER BY n DESC LIMIT 20`);
    console.log('\nvendas cash/CSC (todas):', JSON.stringify(v2.rows, null, 1));

    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
