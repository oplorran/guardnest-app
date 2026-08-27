const { Pool } = require('pg');

async function findAllTestSales() {
    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    });
    
    try {
        console.log('🔍 BUSCANDO TODAS AS VENDAS DE HOJE (27/08)\n');
        
        // Buscar TODAS as transações de hoje
        const result = await pool.query(`
            SELECT 
                transaction_id,
                email,
                name,
                product,
                value,
                status,
                created_at
            FROM transactions
            WHERE DATE(created_at) = CURRENT_DATE
            ORDER BY created_at DESC
        `);
        
        console.log(`Total de vendas hoje: ${result.rows.length}\n`);
        
        // Agrupar por email para identificar padrões
        const byEmail = {};
        result.rows.forEach(row => {
            if (!byEmail[row.email]) byEmail[row.email] = [];
            byEmail[row.email].push(row);
        });
        
        // Mostrar emails com múltiplas vendas (suspeito de teste)
        console.log('📧 EMAILS COM MÚLTIPLAS VENDAS HOJE:\n');
        Object.entries(byEmail).forEach(([email, sales]) => {
            if (sales.length > 1) {
                console.log(`${email}: ${sales.length} vendas`);
                sales.forEach(s => {
                    console.log(`   - ${s.transaction_id} | $${s.value} | ${s.status} | ${s.created_at.toLocaleTimeString()}`);
                });
                console.log('');
            }
        });
        
        // Buscar especificamente as vendas dos nossos testes (últimas 6 horas)
        console.log('\n🎯 VENDAS NAS ÚLTIMAS 6 HORAS (horário dos testes):\n');
        
        const recentResult = await pool.query(`
            SELECT 
                transaction_id,
                email,
                name,
                product,
                value,
                status,
                created_at
            FROM transactions
            WHERE created_at > NOW() - INTERVAL '6 hours'
            ORDER BY created_at DESC
        `);
        
        recentResult.rows.forEach((row, i) => {
            const isTest = ['abdulreigns32@gmail.com', 'feddyomondy@gmail.com', 'joejohnsmithe@gmail.com', 'lillirae@hotmail.com'].includes(row.email);
            const marker = isTest ? '🧪 TESTE' : '✅ REAL';
            console.log(`${i+1}. ${marker} | ${row.transaction_id} | ${row.email} | $${row.value} | ${row.status} | ${row.created_at.toLocaleTimeString()}`);
        });
        
    } catch (e) {
        console.error('❌ Erro:', e.message);
    } finally {
        await pool.end();
    }
}

findAllTestSales();
