'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    // 1. Buscar pela src do afiliado
    console.log('=== Vendas recentes src=PPA269KQ ===');
    const r1 = await pool.query(`
        SELECT transaction_id,
               raw_data->'product'->>'code' AS prod_code,
               raw_data->'product'->>'name' AS prod_name,
               product,
               raw_data->'metadata'->>'src' AS src,
               raw_data->'metadata'->>'aff_host' AS aff_host,
               created_at
          FROM transactions
         WHERE raw_data->'metadata'->>'src' LIKE '%PPA269%'
         ORDER BY created_at DESC LIMIT 10
    `);
    console.table(r1.rows);

    // 2. Buscar por código de venda parcial
    console.log('\n=== Vendas PPCPMTB5HOM% ===');
    const r2 = await pool.query(`
        SELECT transaction_id,
               raw_data->'product'->>'code' AS prod_code,
               raw_data->'product'->>'name' AS prod_name,
               product,
               created_at
          FROM transactions
         WHERE transaction_id LIKE 'PPCPMTB5HOM%'
         ORDER BY created_at DESC LIMIT 10
    `);
    console.table(r2.rows);

    // 3. Buscar vendas de ontem com Hub AI ou GramScope
    console.log('\n=== Vendas recentes Hub AI / GramScope ===');
    const r3 = await pool.query(`
        SELECT transaction_id,
               raw_data->'product'->>'code' AS prod_code,
               raw_data->'product'->>'name' AS prod_name,
               product,
               raw_data->'metadata'->>'src' AS src,
               created_at
          FROM transactions
         WHERE created_at >= NOW() - INTERVAL '3 days'
           AND (product ILIKE '%hub ai%' OR product ILIKE '%gramscope%'
                OR raw_data->'product'->>'name' ILIKE '%hub ai%'
                OR raw_data->'product'->>'name' ILIKE '%gramscope%')
         ORDER BY created_at DESC LIMIT 10
    `);
    console.table(r3.rows);

    // 4. Tabela capi_send_logs ou similar
    console.log('\n=== Verificando tabelas de log CAPI ===');
    try {
        const r4 = await pool.query(`
            SELECT table_name FROM information_schema.tables 
             WHERE table_schema = 'public' AND table_name LIKE '%capi%'
        `);
        console.table(r4.rows);
    } catch (e) {
        console.log('Erro: ' + e.message.slice(0, 100));
    }

    pool.end();
})();
