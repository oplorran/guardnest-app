/**
 * One-time migration: copies affiliate + transaction data
 * from s_zapsexy_online → s_guardnest_app (both local on Cúpula).
 */
const { Pool } = require('pg');

const SRC_URL  = 'postgresql://s_zapsexy_online:38bfaf86050d39119efd0d750e912a6783f4@127.0.0.1:5432/s_zapsexy_online';
const LOCAL_URL = process.env.DATABASE_URL;

if (!LOCAL_URL) { console.error('❌ DATABASE_URL not set'); process.exit(0); }

const src  = new Pool({ connectionString: SRC_URL,  ssl: false });
const dest = new Pool({ connectionString: LOCAL_URL, ssl: false });

const FULL_COPY_TABLES = [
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
    `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1 LIMIT 1`, [table]
  );
  return r.rows.length > 0;
}

async function getColumns(pool, table) {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [table]
  );
  return r.rows.map(c => c.column_name);
}

async function copyTable(table, where, dateCol) {
  const existsSrc = await tableExists(src, table);
  if (!existsSrc) { console.log(`⏭️  ${table}: not in source, skip`); return; }

  const existsDest = await tableExists(dest, table);
  if (!existsDest) { console.log(`⏭️  ${table}: not in destination, skip`); return; }

  const srcCols  = await getColumns(src, table);
  const destCols = await getColumns(dest, table);
  const cols = srcCols.filter(c => destCols.includes(c));

  if (cols.length === 0) { console.log(`⏭️  ${table}: no matching columns`); return; }

  const q = where
    ? `SELECT count(*) FROM ${table} WHERE ${where}`
    : `SELECT count(*) FROM ${table}`;
  const countRes = await src.query(q);
  const total = parseInt(countRes.rows[0].count);
  const label = where ? `${table} (${where})` : table;
  console.log(`📦 ${label}: ${total} rows, ${cols.length} cols`);

  if (total === 0) return;

  const BATCH = 500;
  let offset = 0;
  let inserted = 0;
  let errors = 0;

  const colNames = cols.map(c => `"${c}"`).join(',');
  const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
  const orderBy = dateCol ? `"${dateCol}"` : '1';

  while (offset < total) {
    const selectQ = where
      ? `SELECT ${colNames} FROM ${table} WHERE ${where} ORDER BY ${orderBy} LIMIT ${BATCH} OFFSET ${offset}`
      : `SELECT ${colNames} FROM ${table} ORDER BY ${orderBy} LIMIT ${BATCH} OFFSET ${offset}`;
    const rows = await src.query(selectQ);
    if (rows.rows.length === 0) break;

    for (const row of rows.rows) {
      const vals = cols.map(c => row[c]);
      try {
        await dest.query(
          `INSERT INTO ${table} (${colNames}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
          vals
        );
        inserted++;
      } catch (e) {
        errors++;
      }
    }

    offset += BATCH;
    if (offset % 2000 === 0 || offset >= total) {
      console.log(`  → ${table}: ${Math.min(offset, total)}/${total} processed, ${inserted} inserted, ${errors} errors`);
    }
  }
  console.log(`✅ ${table}: ${inserted} inserted, ${errors} errors (of ${total} source rows)`);
}

async function main() {
  console.log('🚀 === MIGRATE s_zapsexy_online → s_guardnest_app ===');

  try {
    const r = await src.query('SELECT 1');
    console.log('✅ Connected to source (s_zapsexy_online)');
  } catch (e) {
    console.error('❌ Cannot connect to source:', e.message);
    process.exit(0);
  }

  try {
    await dest.query('SELECT 1');
    console.log('✅ Connected to destination (s_guardnest_app)');
  } catch (e) {
    console.error('❌ Cannot connect to destination:', e.message);
    process.exit(0);
  }

  console.log('\n--- Affiliate tables (full copy) ---');
  for (const t of FULL_COPY_TABLES) {
    await copyTable(t, null, null);
  }

  console.log('\n--- Sales & leads (Nov/Dec 2026) ---');
  for (const item of DATE_FILTER_TABLES) {
    await copyTable(item.table, item.where, item.dateCol);
  }

  console.log('\n🎉 Migration complete!');
  await src.end();
  await dest.end();
}

main().catch(e => {
  console.error('Migration error (non-fatal):', e.message);
  process.exit(0);
});
