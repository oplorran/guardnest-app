const { Pool } = require('pg');

async function verifyEmailDump() {
    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    });
    
    try {
        console.log('📧 VERIFICANDO EMAIL DUMP (últimas 24h)\n');
        
        // Verificar tabela checkout_email_pairs
        const pairs = await pool.query(`
            SELECT email_original, email_checkout, created_at, page
            FROM checkout_email_pairs
            WHERE created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC
            LIMIT 20
        `).catch(e => ({ rows: [], error: e.message }));
        
        if (pairs.error) {
            console.log('⚠️ Tabela checkout_email_pairs:', pairs.error);
        } else {
            console.log(`✅ Pares de email capturados (24h): ${pairs.rows.length}`);
            pairs.rows.slice(0, 10).forEach(r => {
                console.log(`  - Real: ${r.email_original} → Checkout: ${r.email_checkout} | ${new Date(r.created_at).toLocaleTimeString()}`);
            });
        }
        
        // Contar total
        const total = await pool.query(`
            SELECT COUNT(*) as total,
                   COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour') as last_hour,
                   COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours') as last_24h,
                   MAX(created_at) as latest
            FROM checkout_email_pairs
        `).catch(e => ({ rows: [{ error: e.message }] }));
        
        console.log('\n📊 ESTATÍSTICAS:');
        if (total.rows[0].error) {
            console.log('  Erro:', total.rows[0].error);
        } else {
            console.log(`  Total geral: ${total.rows[0].total}`);
            console.log(`  Última hora: ${total.rows[0].last_hour}`);
            console.log(`  Últimas 24h: ${total.rows[0].last_24h}`);
            console.log(`  Mais recente: ${total.rows[0].latest ? new Date(total.rows[0].latest).toLocaleString('pt-BR') : 'nunca'}`);
        }
        
    } catch (e) {
        console.error('❌ Erro:', e.message);
    } finally {
        await pool.end();
    }
}

verifyEmailDump();
