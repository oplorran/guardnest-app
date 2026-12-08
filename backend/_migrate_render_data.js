/**
 * One-time migration: copies affiliate + transaction data from Render → local Cúpula DB.
 * Run once on boot, then remove.
 */
const { Pool } = require('pg');

const RENDER_URL = 'postgresql://guardnest_db_user:QBN9hbnrHeeZOcWhBu7RQPObZm8tARv4@dpg-dc12cujl550s73d6ebo0-a.virginia-postgres.render.com/guardnest_db';
const LOCAL_URL  = process.env.DATABASE_URL;

if (!LOCAL_URL) { console.error('❌ DATABASE_URL not set'); process.exit(1); }

const src  = new Pool({ connectionString: RENDER_URL, ssl: { rejectUnauthorized: false } });
const dest = new Pool({ connectionString: LOCAL_URL,  ssl: false });

const AFFILIATE_TABLES = [
  'afiliado_codigos',
  'afiliado_codigos_estado',
  'afiliado_codigos_notas',
  'afiliado_config',
  'afiliado_dominio',
  'afiliado_tentativas',
  'paggins_afiliado_produtos',
  'paggins_produto_codigo',
  'paggins_produtos',
];

const DATE_FILTER_TABLES = [
  { table: 'transactions', dateCol: 'created_at', where: "created_at >= '2026-11-01'" },
  { table: 'leads',        dateCol: 'created_at', where: "created_at >= '2026-11-01'" },
];

async function tableExists(pool, table) {
  const r = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_name = $1 LIMIT 1`, [table]
  );
  return r.rows.length > 0;
}

async function getColumns(pool, table) {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position`, [table]
  );
  return r.rows.map(c => c.column_name);
}

async function copyFullTable(table) {
  const existsSrc = await tableExists(src, table);
  if (!existsSrc) { console.log(`⏭️  ${table}: not in source, skip`); return; }

  const existsDest = await tableExists(dest, table);
  if (!existsDest) {
    console.log(`⏭️  ${table}: not in destination, skip`);
    return;
  }

  const srcCols  = await getColumns(src, table);
  const destCols = await getColumns(dest, table);
  const cols = srcCols.filter(c => destCols.includes(c));

  if (cols.length === 0) { console.log(`⏭️  ${table}: no matching columns`); return; }

  const countRes = await src.query(`SELECT count(*) FROM ${table}`);
  const total = parseInt(countRes.rows[0].count);
  console.log(`📦 ${table}: ${total} rows, ${cols.length} cols`);

  if (total === 0) return;

  const BATCH = 500;
  let offset = 0;
  let inserted = 0;

  while (offset < total) {
    const rows = await src.query(`SELECT ${cols.map(c => `"${c}"`).join(',')} FROM ${table} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`);
    if (rows.rows.length === 0) break;

    for (const row of rows.rows) {
      const vals = cols.map(c => row[c]);
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
      const colNames = cols.map(c => `"${c}"`).join(',');
      try {
        await dest.query(
          `INSERT INTO ${table} (${colNames}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
          vals
        );
        inserted++;
      } catch (e) {
        // skip duplicates or constraint errors
      }
    }

    offset += BATCH;
    process.stdout.write(`  → ${Math.min(offset, total)}/${total}\r`);
  }
  console.log(`✅ ${table}: ${inserted} rows inserted`);
}

async function copyFilteredTable({ table, dateCol, where }) {
  const existsSrc = await tableExists(src, table);
  if (!existsSrc) { console.log(`⏭️  ${table}: not in source, skip`); return; }

  const existsDest = await tableExists(dest, table);
  if (!existsDest) { console.log(`⏭️  ${table}: not in destination, skip`); return; }

  const srcCols  = await getColumns(src, table);
  const destCols = await getColumns(dest, table);
  const cols = srcCols.filter(c => destCols.includes(c));

  if (cols.length === 0) { console.log(`⏭️  ${table}: no matching columns`); return; }

  const countRes = await src.query(`SELECT count(*) FROM ${table} WHERE ${where}`);
  const total = parseInt(countRes.rows[0].count);
  console.log(`📦 ${table} (${where}): ${total} rows, ${cols.length} cols`);

  if (total === 0) return;

  const BATCH = 500;
  let offset = 0;
  let inserted = 0;

  while (offset < total) {
    const rows = await src.query(
      `SELECT ${cols.map(c => `"${c}"`).join(',')} FROM ${table} WHERE ${where} ORDER BY "${dateCol}" LIMIT ${BATCH} OFFSET ${offset}`
    );
    if (rows.rows.length === 0) break;

    for (const row of rows.rows) {
      const vals = cols.map(c => row[c]);
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
      const colNames = cols.map(c => `"${c}"`).join(',');
      try {
        await dest.query(
          `INSERT INTO ${table} (${colNames}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
          vals
        );
        inserted++;
      } catch (e) {
        // skip duplicates or constraint errors
      }
    }

    offset += BATCH;
    process.stdout.write(`  → ${Math.min(offset, total)}/${total}\r`);
  }
  console.log(`✅ ${table}: ${inserted} rows inserted`);
}

async function main() {
  console.log('🚀 === MIGRATE RENDER → CÚPULA ===');
  console.log(`Source:  Render`);
  console.log(`Dest:    ${LOCAL_URL.replace(/:[^:@]+@/, ':***@')}`);
  console.log('');

  try {
    await src.query('SELECT 1');
    console.log('✅ Connected to Render (source)');
  } catch (e) {
    console.error('❌ Cannot connect to Render:', e.message);
    process.exit(0); // don't block server boot
  }

  try {
    await dest.query('SELECT 1');
    console.log('✅ Connected to local DB (destination)');
  } catch (e) {
    console.error('❌ Cannot connect to local DB:', e.message);
    process.exit(0);
  }

  console.log('\n--- Affiliate tables (full copy) ---');
  for (const t of AFFILIATE_TABLES) {
    await copyFullTable(t);
  }

  console.log('\n--- Sales & leads (Nov/Dec 2026) ---');
  for (const t of DATE_FILTER_TABLES) {
    await copyFilteredTable(t);
  }

  console.log('\n🎉 Migration complete!');
  await src.end();
  await dest.end();
}

main().catch(e => {
  console.error('Migration error:', e.message);
  process.exit(0); // don't block server
});
