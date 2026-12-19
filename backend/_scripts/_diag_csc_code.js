'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    // 1) Alguma transacao tem product.code e nome cashclub?
    const a = await pool.query(`
        SELECT raw_data->'product'->>'code' code,
               raw_data->'product'->>'name' nome,
               COUNT(*)::int n
          FROM transactions
         WHERE raw_data->'product'->>'name' ILIKE '%cashclub%'
         GROUP BY 1,2 ORDER BY n DESC LIMIT 20`);
    console.log('cashclub por product.code (todo periodo):', JSON.stringify(a.rows, null, 1));

    // 2) Alguma venda tem metadata.src com PPA% e nome cashclub?
    const b = await pool.query(`
        SELECT raw_data->'product'->>'code' code,
               raw_data->'metadata'->>'src' src,
               raw_data->'metadata'->>'aff' aff,
               COUNT(*)::int n
          FROM transactions
         WHERE (raw_data->'product'->>'name' ILIKE '%cashclub%'
                OR raw_data->'metadata'->>'src' ILIKE 'PPA%')
           AND raw_data->'metadata'->>'src' IS NOT NULL
         GROUP BY 1,2,3 ORDER BY n DESC LIMIT 10`);
    console.log('\ncom src PPA:', JSON.stringify(b.rows, null, 1));

    // 3) Chaves de metadata diferentes que aparecem em vendas cashclub
    const c = await pool.query(`
        SELECT DISTINCT jsonb_object_keys(raw_data->'metadata') k
          FROM transactions WHERE raw_data->'product'->>'name' ILIKE '%cashclub%'`);
    console.log('\nmetadata keys cashclub:', JSON.stringify(c.rows.map(r => r.k)));

    // 4) Onde o codigo do afiliado aparece em vendas cashclub?
    const d = await pool.query(`
        SELECT raw_data->'raw_data'->'commission' com, COUNT(*)::int n
          FROM transactions WHERE raw_data->'product'->>'name' ILIKE '%cashclub%'
         GROUP BY 1 LIMIT 5`);
    console.log('\ncommission em cashclub:', JSON.stringify(d.rows, null, 1));

    // 5) paggins_produto_codigo para os produtos do vinicius
    const e = await pool.query(`
        SELECT pc.produto_id, pc.codigo, p.nome, pc.grupo
          FROM paggins_produto_codigo pc
          JOIN paggins_produtos p ON p.id = pc.produto_id
         WHERE pc.grupo = 'e:viniciuscorreiaperini@gmail.com'`);
    console.log('\npaggins_produto_codigo do vinicius:', JSON.stringify(e.rows, null, 1));

    // 6) transactions com codigo VINICI8087 ou PPA261* (codigos dele) e nome cashclub
    const f = await pool.query(`
        SELECT upper(raw_data->'product'->>'code') code,
               raw_data->'product'->>'name' nome,
               raw_data->'metadata'->>'src' src,
               COUNT(*)::int n
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '180 days'
           AND raw_data->'metadata'->>'src' IS NOT NULL
           AND (raw_data->'product'->>'name' ILIKE '%cash%' OR raw_data->'metadata'->>'src' IN ('VINICI8087'))
         GROUP BY 1,2,3 ORDER BY n DESC LIMIT 20`);
    console.log('\nvendas cash ou VINICI8087:', JSON.stringify(f.rows, null, 1));

    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
