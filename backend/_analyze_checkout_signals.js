const { Pool } = require('pg');

async function analyzeCheckoutSignals() {
    const pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false }
    });
    
    try {
        console.log('🔍 ANALISANDO SINAIS DE FUNIL NA URL DO CHECKOUT\n');
        
        // Ver estrutura da tabela checkout_sessions
        const cols = await pool.query(`
            SELECT column_name, data_type 
            FROM information_schema.columns 
            WHERE table_name = 'checkout_sessions'
            ORDER BY ordinal_position
        `);
        console.log('Colunas de checkout_sessions:');
        cols.rows.forEach(c => console.log(`  - ${c.column_name} (${c.data_type})`));
        
        // Ver amostras recentes com URL/params
        console.log('\n📊 Buscando amostras recentes...\n');
        const sample = await pool.query(`
            SELECT *
            FROM checkout_sessions
            WHERE created_at > NOW() - INTERVAL '24 hours'
            ORDER BY created_at DESC
            LIMIT 5
        `);
        
        sample.rows.forEach((row, i) => {
            console.log(`--- Sessão ${i+1} ---`);
            Object.keys(row).forEach(k => {
                let v = row[k];
                if (v && typeof v === 'object') v = JSON.stringify(v).slice(0, 300);
                else if (typeof v === 'string' && v.length > 200) v = v.slice(0, 200) + '...';
                if (v !== null && v !== '') console.log(`  ${k}: ${v}`);
            });
            console.log('');
        });
        
    } catch (e) {
        console.error('❌ Erro:', e.message);
    } finally {
        await pool.end();
    }
}

analyzeCheckoutSignals();
