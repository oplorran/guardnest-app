const { Pool } = require('pg');

const prodPool = new Pool({
    connectionString: 'postgresql://guardnest_db_user:QBN9hbnrHeeZOcWhBu7RQPObZm8tARv4@dpg-dc12cujl550s73d6ebo0.virginia-postgres.render.com/guardnest_db',
    ssl: { rejectUnauthorized: false }
});

async function run() {
    try {
        const res = await prodPool.query('SELECT 1 as test');
        console.log('Connected!', res.rows);
        
        // Check affiliate tables structure
        const tables = ['afiliado_codigos', 'afiliado_config', 'afiliado_dominio', 
                       'afiliado_codigos_estado', 'afiliado_codigos_notas', 'afiliado_tentativas'];
        
        for (const t of tables) {
            try {
                const cols = await prodPool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`, [t]);
                const count = await prodPool.query(`SELECT count(*) FROM ${t}`);
                console.log(`\n--- ${t} (${count.rows[0].count} rows) ---`);
                cols.rows.forEach(c => console.log(`  ${c.column_name}: ${c.data_type}`));
            } catch(e) {
                console.log(`\n--- ${t}: ERROR ${e.message} ---`);
            }
        }
        
        // Check transactions count for Nov/Dec
        const txCount = await prodPool.query(`SELECT count(*) FROM transactions WHERE created_at >= '2026-11-01'`);
        console.log(`\n--- transactions (Nov/Dec 2026): ${txCount.rows[0].count} rows ---`);
        const txCols = await prodPool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'transactions' ORDER BY ordinal_position`);
        txCols.rows.forEach(c => console.log(`  ${c.column_name}: ${c.data_type}`));
        
    } catch(e) {
        console.error('Error:', e.message);
    } finally {
        await prodPool.end();
    }
}
run();
