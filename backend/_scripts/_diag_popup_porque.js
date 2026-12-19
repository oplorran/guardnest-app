'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    // vendas com _paggins (Cash Club) que tenham codigo de afiliado em algum lugar
    const r = await pool.query(`
        SELECT raw_data->'_paggins'->'data'->>'affiliateCode' aff,
               raw_data->'_paggins'->'data'->>'affiliateId' aff_id,
               raw_data->'metadata'->>'src' src,
               raw_data->'product'->>'name' nome,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND raw_data->'_paggins' IS NOT NULL
           AND (raw_data->'product'->>'name' ILIKE '%cash%')
         GROUP BY 1,2,3,4 ORDER BY n DESC LIMIT 15`);
    console.log('cashclub com afiliado:', JSON.stringify(r.rows, null, 1));

    // paggins_afiliado_produtos: todos os produtos do VINICI8087 e o funil/canal
    const ap = await pool.query(`
        SELECT p.id, p.nome, p.funil, p.ativo, ap.codigo
          FROM paggins_afiliado_produtos ap
          JOIN paggins_produtos p ON p.id = ap.produto_id
         WHERE ap.codigo = 'VINICI8087'`);
    console.log('\nprodutos do afiliado no painel Paggins:', JSON.stringify(ap.rows, null, 1));

    // vendas PPA% (fonte do catalogo do popup) por nome
    const cat = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') codigo,
               raw_data->'product'->>'name' nome,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND raw_data->'metadata'->>'src' LIKE 'PPA%'
           AND raw_data->'product'->>'code' IS NOT NULL
         GROUP BY 1,2 ORDER BY n DESC LIMIT 15`);
    console.log('\nbase do catalogo do popup (src PPA%):', JSON.stringify(cat.rows, null, 1));

    // quantas vendas tem product.code null
    const nul = await pool.query(`
        SELECT COUNT(*)::int total,
               COUNT(*) FILTER (WHERE raw_data->'product'->>'code' IS NULL)::int sem_code,
               COUNT(*) FILTER (WHERE raw_data->'metadata'->>'src' LIKE 'PPA%')::int com_src_ppa
          FROM transactions WHERE created_at >= NOW() - INTERVAL '180 days'`);
    console.log('\ncontagens 180d:', JSON.stringify(nul.rows[0]));
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
