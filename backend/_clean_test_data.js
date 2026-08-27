const { Pool } = require('pg');

async function cleanTestData() {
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
        console.log('🗑️ LIMPANDO DADOS DE TESTE\n');
        
        // Primeiro mostrar o que será deletado
        const preview = await pool.query(`
            SELECT transaction_id, email, value, status, created_at
            FROM transactions
            WHERE email = ANY($1)
              AND created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC
        `, [testEmails]);
        
        console.log(`Transações a deletar: ${preview.rows.length}`);
        preview.rows.forEach(r => {
            console.log(`  - ${r.transaction_id} | ${r.email} | $${r.value} | ${r.status}`);
        });
        
        // Deletar transações
        const delTx = await pool.query(`
            DELETE FROM transactions
            WHERE email = ANY($1)
              AND created_at > NOW() - INTERVAL '24 hours'
        `, [testEmails]);
        console.log(`\n✅ ${delTx.rowCount} transações deletadas`);
        
        // Deletar checkout_sessions dos testes
        const delSessions = await pool.query(`
            DELETE FROM checkout_sessions
            WHERE email = ANY($1)
              AND created_at > NOW() - INTERVAL '24 hours'
        `, [testEmails]).catch(e => ({ rowCount: 0, error: e.message }));
        console.log(`✅ ${delSessions.rowCount || 0} checkout_sessions deletadas`);
        
        // Deletar subscription_charges dos testes
        const delCharges = await pool.query(`
            DELETE FROM subscription_charges
            WHERE customer_email = ANY($1)
        `, [testEmails]).catch(e => ({ rowCount: 0, error: e.message }));
        console.log(`✅ ${delCharges.rowCount || 0} subscription_charges deletadas`);
        
        console.log('\n✅ LIMPEZA CONCLUÍDA');
        
    } catch (e) {
        console.error('❌ Erro:', e.message);
    } finally {
        await pool.end();
    }
}

cleanTestData();
