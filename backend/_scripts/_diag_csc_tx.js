'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    const r = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') codigo,
               raw_data->'product'->>'name' nome,
               raw_data->'metadata'->>'src' src,
               raw_data->'metadata'->>'ref' ref,
               funnel_language lang,
               funnel_source fs,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND (raw_data->'product'->>'name' ILIKE '%cashclub%'
                OR raw_data->'product'->>'name' ILIKE '%cash club%'
                OR raw_data->'metadata'->>'src' IS NOT NULL
                OR raw_data->'metadata'->>'ref' ILIKE '%cash%')
           AND (raw_data->'product'->>'name' ILIKE '%cash%' OR raw_data->'metadata'->>'src' ILIKE '%csc%')
         GROUP BY 1,2,3,4,5,6 ORDER BY n DESC LIMIT 25`);
    console.log('vendas cashclub detalhe:', JSON.stringify(r.rows, null, 1));

    // amostra de campos top-level de uma venda cashclub
    const s = await pool.query(`
        SELECT raw_data FROM transactions
         WHERE raw_data->'product'->>'name' ILIKE '%cashclub%'
           AND created_at >= NOW() - INTERVAL '180 days'
         LIMIT 1`);
    if (s.rows[0]) {
        const rd = typeof s.rows[0].raw_data === 'string' ? JSON.parse(s.rows[0].raw_data) : s.rows[0].raw_data;
        console.log('\namostra raw_data keys:', Object.keys(rd || {}));
        console.log('product:', JSON.stringify(rd.product));
        console.log('metadata:', JSON.stringify(rd.metadata));
        console.log('_paggins:', JSON.stringify(rd._paggins || null));
    } else {
        console.log('\nsem venda cashclub nos 180 dias');
    }

    // vendas de qualquer coisa vinda do csc (metadata.src com csc)
    const csc = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') codigo,
               raw_data->'product'->>'name' nome,
               raw_data->'metadata'->>'src' src,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND (raw_data->'metadata'->>'src' ILIKE '%csc%'
                OR raw_data->'metadata'->>'ref' ILIKE '%csc%')
         GROUP BY 1,2,3 ORDER BY n DESC LIMIT 20`);
    console.log('\nvendas com src/ref csc:', JSON.stringify(csc.rows, null, 1));
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
