const { Pool } = require('pg');

async function findTestSales() {
    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    });
    
    const testEmails = [
        'abdulreigns32@gmail.com',
        'feddyomondy@gmail.com',
        'joejohnsmithe@gmail.com',
        'lillirae@hotmail.com'
    ];
    
    try {
        const result = await pool.query(`
            SELECT transaction_id, email, name, product, value, status, created_at
            FROM transactions
            WHERE email = ANY($1)
              AND created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC
        `, [testEmails]);
        
        console.log('🎯 VENDAS DE TESTE ENCONTRADAS:', result.rows.length);
        console.log('');
        
        result.rows.forEach((row, i) => {
            console.log(`${i+1}. ${row.transaction_id}`);
            console.log(`   Email: ${row.email}`);
            console.log(`   Nome: ${row.name}`);
            console.log(`   Produto: ${row.product}`);
            console.log(`   Valor: $${row.value}`);
            console.log(`   Status: ${row.status}`);
            console.log(`   Data: ${row.created_at}`);
            console.log('');
        });
        
        // Salvar para reembolso
        const fs = require('fs');
        fs.writeFileSync('_test_sales_to_refund.json', JSON.stringify(result.rows, null, 2));
        console.log('💾 Lista salva em _test_sales_to_refund.json');
        
        // Instruções de reembolso
        console.log('\n📋 INSTRUÇÕES PARA REEMBOLSO:');
        console.log('1. Acesse o painel da PerfectPay/CenterPag');
        console.log('2. Vá em Vendas/Transações');
        console.log('3. Busque cada transaction_id acima');
        console.log('4. Clique em Reembolsar/Estornar');
        console.log('5. Confirme o reembolso total');
        
    } catch (e) {
        console.error('❌ Erro:', e.message);
    } finally {
        await pool.end();
    }
}

findTestSales();
