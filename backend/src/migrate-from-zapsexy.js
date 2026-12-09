/**
 * One-time data migration: s_zapsexy_online → s_guardnest_app (same Cúpula server).
 * Runs once after initDatabase, then marks itself complete with a flag table.
 * Safe to run multiple times — skips if already done.
 */
const { Pool } = require('pg');
const destPool = require('./database');

const SRC_CONN = 'postgresql://s_zapsexy_online:38bfaf86050d39119efd0d750e912a6783f4@127.0.0.1:5432/s_zapsexy_online';

const FULL_TABLES = [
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

const DATE_TABLES = [
  { table: 'transactions', where: "created_at >= '2026-11-01'" },
  { table: 'leads',        where: "created_at >= '2026-11-01'" },
];

async function migrate() {
  // Check if already migrated
  try {
    await destPool.query(`CREATE TABLE IF NOT EXISTS _migration_done (key TEXT PRIMARY KEY, done_at TIMESTAMPTZ DEFAULT NOW())`);
    const check = await destPool.query(`SELECT 1 FROM _migration_done WHERE key = 'zapsexy_nov_dec'`);
    if (check.rows.length > 0) {
      console.log('✅ [migrate-zapsexy] Already migrated, skipping.');
      return;
    }
  } catch (e) {
    console.error('[migrate-zapsexy] Flag table error:', e.message);
  }

  const src = new Pool({ connectionString: SRC_CONN, ssl: false, max: 3 });

  try {
    await src.query('SELECT 1');
    console.log('🔗 [migrate-zapsexy] Connected to s_zapsexy_online');
  } catch (e) {
    console.error('❌ [migrate-zapsexy] Cannot connect to source:', e.message);
    try { await src.end(); } catch (_) {}
    return;
  }

  async function tableExists(pool, t) {
    const r = await pool.query(`SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1`, [t]);
    return r.rows.length > 0;
  }

  async function getCols(pool, t) {
    const r = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t]);
    return r.rows.map(c => c.column_name);
  }

  async function copyTable(table, where) {
    if (!(await tableExists(src, table))) { console.log(`⏭️  [migrate] ${table}: not in source`); return; }
    if (!(await tableExists(destPool, table))) { console.log(`⏭️  [migrate] ${table}: not in dest`); return; }

    const srcCols = await getCols(src, table);
    const destCols = await getCols(destPool, table);
    const cols = srcCols.filter(c => destCols.includes(c));
    if (!cols.length) return;

    const q = where ? `SELECT count(*) FROM ${table} WHERE ${where}` : `SELECT count(*) FROM ${table}`;
    const total = parseInt((await src.query(q)).rows[0].count);
    console.log(`📦 [migrate] ${table}${where ? ' (' + where + ')' : ''}: ${total} rows`);
    if (!total) return;

    const colNames = cols.map(c => `"${c}"`).join(',');
    const ph = cols.map((_, i) => `$${i + 1}`).join(',');
    let inserted = 0, offset = 0;
    const BATCH = 500;

    while (offset < total) {
      const sel = where
        ? `SELECT ${colNames} FROM ${table} WHERE ${where} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`
        : `SELECT ${colNames} FROM ${table} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`;
      const rows = (await src.query(sel)).rows;
      if (!rows.length) break;

      for (const row of rows) {
        try {
          await destPool.query(`INSERT INTO ${table} (${colNames}) VALUES (${ph}) ON CONFLICT DO NOTHING`, cols.map(c => row[c]));
          inserted++;
        } catch (_) {}
      }
      offset += BATCH;
    }
    console.log(`✅ [migrate] ${table}: ${inserted}/${total} inserted`);
  }

  try {
    console.log('\n🚀 [migrate-zapsexy] Starting affiliate + sales migration...');
    for (const t of FULL_TABLES) await copyTable(t, null);
    for (const { table, where } of DATE_TABLES) await copyTable(table, where);
    
    await destPool.query(`INSERT INTO _migration_done (key) VALUES ('zapsexy_nov_dec') ON CONFLICT DO NOTHING`);
    console.log('🎉 [migrate-zapsexy] Migration complete!\n');
  } catch (e) {
    console.error('❌ [migrate-zapsexy] Error:', e.message);
  } finally {
    try { await src.end(); } catch (_) {}
  }
}

module.exports = { migrate };
