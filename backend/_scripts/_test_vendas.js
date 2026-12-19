'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

async function run() {
    console.log('=== DOMINIOS DO AFILIADO ===');
    const r1 = await pool.query(`
        SELECT host, status, pixel_id,
               pixel_token IS NOT NULL AND pixel_token <> '' AS token,
               tiktok_pixel_id
          FROM afiliado_dominio
         WHERE email = 'gabrielgus2512@gmail.com'
    `);
    console.table(r1.rows);

    console.log('\n=== MAPA PRODUTO → PIXEL ===');
    const r2 = await pool.query(`
        SELECT produto_codigo, host
          FROM afiliado_produto_pixel
         WHERE email = 'gabrielgus2512@gmail.com'
         ORDER BY host, produto_codigo
    `);
    console.table(r2.rows);

    console.log('\n=== VENDAS ===');
    const r3 = await pool.query(`
        SELECT transaction_id,
               raw_data->'product'->>'code' AS prod_code,
               raw_data->'product'->>'name' AS prod_name,
               raw_data->'plan'->>'name'    AS plan_name,
               raw_data->'metadata'->>'src'  AS src,
               raw_data->'metadata'->>'aff_host' AS aff_host,
               product,
               created_at
          FROM transactions
         WHERE transaction_id IN ('PPCPMTB5HOM7HCQMN7','PPCPMTB5HOM1ACTMH4')
    `);
    console.table(r3.rows);

    console.log('\n=== CAPI LOGS (últimas entradas dessas vendas) ===');
    try {
        const r4 = await pool.query(`
            SELECT transaction_id, pixel_id, event_name, origem, resultado,
                   created_at
              FROM capi_logs
             WHERE transaction_id IN ('PPCPMTB5HOM7HCQMN7','PPCPMTB5HOM1ACTMH4')
             ORDER BY created_at DESC
             LIMIT 20
        `);
        console.table(r4.rows);
    } catch (e) {
        console.log('(tabela capi_logs indisponível ou coluna diferente: ' + e.message.slice(0, 80) + ')');
    }

    console.log('\n=== SIMULAÇÃO DO ROTEAMENTO ===');
    const pp = require('../src/services/afiliado-produto-pixel');
    for (const tx of r3.rows) {
        const code = (tx.prod_code || '').toUpperCase();
        const nome = tx.prod_name || '';
        const plano = tx.plan_name || '';
        const pixel = await pp.pixelDoProduto('gabrielgus2512@gmail.com', code, nome, plano);
        console.log(`${tx.transaction_id} (prod_code=${code}, prod_name=${nome}):`);
        if (pixel) {
            console.log(`  → host=${pixel.host}, pixel=${pixel.pixel_id}, token=${pixel.pixel_token ? 'sim' : 'nao'}`);
        } else {
            console.log('  → SEM MATCH (nenhum domínio declarado para este produto)');
        }
    }

    await pool.end();
}

run().catch(e => { console.error(e); process.exit(1); });
