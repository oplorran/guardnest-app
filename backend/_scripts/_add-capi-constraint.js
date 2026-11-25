const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    console.log('1) Adicionando UNIQUE constraint em transaction_id...');
    await pool.query(`
        ALTER TABLE capi_purchase_logs
        ADD CONSTRAINT capi_purchase_logs_transaction_id_key UNIQUE (transaction_id)
    `);
    console.log('   ✅ UNIQUE constraint criada');

    console.log('2) Verificando...');
    const c = await pool.query(`
        SELECT conname, contype, pg_get_constraintdef(oid) AS def
        FROM pg_constraint
        WHERE conrelid = 'capi_purchase_logs'::regclass
    `);
    c.rows.forEach(r => console.log('  ', r.conname, r.contype, r.def));

    const idx = await pool.query(`
        SELECT indexname FROM pg_indexes WHERE tablename = 'capi_purchase_logs'
    `);
    console.log('   Índices:', idx.rows.map(i => i.indexname).join(', '));

    console.log('\n✅ Pronto! O catch-up agora consegue gravar logs com ON CONFLICT.');
    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
