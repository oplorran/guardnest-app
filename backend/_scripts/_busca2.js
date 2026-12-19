'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    const codes = ['PPCPMTB5HOM7HCQMN7', 'PPCPMTB5HOM1ACTMH4'];
    const withPP = codes.map(c => 'PP_' + c);
    const all = [...codes, ...withPP];

    const r = await pool.query(
        `SELECT transaction_id,
                raw_data->'product'->>'code' AS prod_code,
                raw_data->'product'->>'name' AS prod_name,
                product,
                raw_data->'metadata'->>'src' AS src,
                raw_data->'metadata'->>'aff_host' AS aff_host,
                created_at
           FROM transactions
          WHERE transaction_id = ANY($1::text[])`,
        [all]
    );
    console.log('=== VENDAS ENCONTRADAS ===');
    console.table(r.rows);

    if (!r.rows.length) {
        console.log('\nNão encontrou. Buscando por LIKE...');
        for (const c of codes) {
            const r2 = await pool.query(
                `SELECT transaction_id, raw_data->'product'->>'name' AS prod_name, created_at
                   FROM transactions
                  WHERE transaction_id LIKE $1
                  LIMIT 3`,
                ['%' + c.slice(-8) + '%']
            );
            console.log(`LIKE %${c.slice(-8)}%:`, r2.rows);
        }
    }

    // Simular roteamento para cada venda
    if (r.rows.length) {
        console.log('\n=== SIMULAÇÃO DO ROTEAMENTO ===');
        const pp = require('../src/services/afiliado-produto-pixel');
        for (const tx of r.rows) {
            const pixel = await pp.pixelDoProduto(
                'gabrielgus2512@gmail.com',
                tx.prod_code || '',
                tx.prod_name || '',
                ''
            );
            console.log(`\n${tx.transaction_id}:`);
            console.log(`  produto: ${tx.prod_name} (${tx.prod_code})`);
            console.log(`  src: ${tx.src}`);
            console.log(`  aff_host: ${tx.aff_host}`);
            if (pixel) {
                console.log(`  → ROTEADO para: host=${pixel.host}, pixel=${pixel.pixel_id}`);
            } else {
                console.log(`  → SEM MATCH (não declarado no mapa)`);
            }
        }
    }

    // Verificar logs CAPI dessas vendas
    console.log('\n=== CAPI PURCHASE LOGS ===');
    try {
        const r3 = await pool.query(
            `SELECT * FROM capi_purchase_logs
              WHERE transaction_id = ANY($1::text[])
              ORDER BY created_at DESC LIMIT 20`,
            [all]
        );
        console.table(r3.rows);
    } catch (e) {
        // Tentar por nome diferente
        try {
            const cols = await pool.query(
                `SELECT column_name FROM information_schema.columns
                  WHERE table_name = 'capi_purchase_logs' ORDER BY ordinal_position`
            );
            console.log('Colunas de capi_purchase_logs:');
            console.log(cols.rows.map(c => c.column_name).join(', '));
        } catch (e2) {
            console.log('Erro: ' + e.message.slice(0, 100));
        }
    }

    pool.end();
})();
