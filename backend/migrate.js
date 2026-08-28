/**
 * Database migration script
 * Run this to create/update tables
 * 
 * v1: Initial leads table
 * v2: Added name and funnel_language columns to leads
 * v3: Added funnel_language column to transactions
 */

require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

async function migrate() {
    console.log('🔄 Running database migrations...');
    
    try {
        // Create leads table (v1)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS leads (
                id SERIAL PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                whatsapp VARCHAR(50) NOT NULL,
                target_phone VARCHAR(50),
                target_gender VARCHAR(20),
                status VARCHAR(50) DEFAULT 'new',
                notes TEXT,
                ip_address VARCHAR(45),
                referrer TEXT,
                user_agent TEXT,
                created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('✅ Table "leads" created/verified');
        
        // Migration v2: Add name column if not exists
        try {
            await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS name VARCHAR(255);`);
            console.log('✅ Column "name" added/verified');
        } catch (e) {
            console.log('ℹ️ Column "name" already exists or cannot be added');
        }
        
        // Migration v2: Add funnel_language column if not exists
        try {
            await pool.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS funnel_language VARCHAR(10) DEFAULT 'en';`);
            console.log('✅ Column "funnel_language" added/verified');
        } catch (e) {
            console.log('ℹ️ Column "funnel_language" already exists or cannot be added');
        }
        
        // Create indexes for better performance
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
        `);
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);
        `);
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
        `);
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_leads_funnel_language ON leads(funnel_language);
        `);
        console.log('✅ Indexes created/verified');
        
        // Migration v3: Add funnel_language column to transactions if not exists
        try {
            await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS funnel_language VARCHAR(10) DEFAULT 'en';`);
            console.log('✅ Column "funnel_language" added/verified in transactions');
        } catch (e) {
            console.log('ℹ️ Column "funnel_language" in transactions already exists or cannot be added');
        }
        
        // Create index for transactions funnel_language.
        // Em banco NOVO a tabela "transactions" ainda não existe (quem cria é o
        // server.js no boot). Sem este guard, o CREATE INDEX estoura com
        // 'relation "transactions" does not exist', o migrate sai com status 1 e
        // o `&&` impede o server.js de subir. Envolvido em try/catch, a migration
        // segue e o server cria a tabela normalmente no arranque.
        try {
            await pool.query(`
                CREATE INDEX IF NOT EXISTS idx_transactions_funnel_language ON transactions(funnel_language);
            `);
            console.log('✅ Transactions indexes created/verified');
        } catch (e) {
            console.log('ℹ️ Tabela "transactions" ainda não existe — o server.js a cria no boot. (ok)');
        }
        
        console.log('');
        console.log('🎉 Migration completed successfully!');
        console.log('');
        console.log('Your database is ready. You can now start the server:');
        console.log('  npm start');
        
    } catch (error) {
        console.error('❌ Migration failed:', error.message);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

migrate();
