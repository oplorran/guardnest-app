const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    // 1) Verificar schema atual
    const cols = await pool.query(`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_name = 'capi_purchase_logs'
        ORDER BY ordinal_position
    `);
    console.log('=== Colunas de capi_purchase_logs ===');
    cols.rows.forEach(c => console.log(' ', c.column_name.padEnd(25), c.data_type.padEnd(20), c.is_nullable));

    // 2) Verificar constraints existentes
    const constraints = await pool.query(`
        SELECT conname, contype, pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE conrelid = 'capi_purchase_logs'::regclass
    `);
    console.log('\n=== Constraints ===');
    if (constraints.rows.length === 0) {
        console.log('  NENHUMA constraint!');
    } else {
        constraints.rows.forEach(c => console.log(' ', c.conname, c.contype, c.def));
    }

    // 3) Verificar índices
    const idx = await pool.query(`
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE tablename = 'capi_purchase_logs'
    `);
    console.log('\n=== Índices ===');
    if (idx.rows.length === 0) {
        console.log('  NENHUM índice!');
    } else {
        idx.rows.forEach(i => console.log(' ', i.indexname, '->', i.indexdef));
    }

    // 4) Verificar duplicatas antes de criar constraint
    const dupes = await pool.query(`
        SELECT transaction_id, COUNT(*) AS cnt
        FROM capi_purchase_logs
        GROUP BY transaction_id
        HAVING COUNT(*) > 1
        ORDER BY cnt DESC
        LIMIT 10
    `);
    console.log('\n=== Duplicatas (top 10) ===');
    if (dupes.rows.length === 0) {
        console.log('  Nenhuma duplicata');
    } else {
        dupes.rows.forEach(d => console.log(' ', d.transaction_id, ':', d.cnt, 'vezes'));
    }

    // 5) Total de registros
    const total = await pool.query('SELECT COUNT(*) FROM capi_purchase_logs');
    console.log('\nTotal registros:', total.rows[0].count);

    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
