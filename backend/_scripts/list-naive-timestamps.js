const p = require('../src/database');
(async () => {
  const r = await p.query(`
    SELECT c.table_name, c.column_name, c.data_type
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'timestamp without time zone'
    ORDER BY c.table_name, c.column_name`);
  console.log('naive timestamp columns (timestamp WITHOUT time zone):', r.rowCount);
  console.log(JSON.stringify(r.rows, null, 2));

  // Row counts for the affected tables to gauge migration cost.
  const tables = [...new Set(r.rows.map(x => x.table_name))];
  for (const tb of tables) {
    const c = await p.query(`SELECT count(*)::int n FROM "${tb}"`).catch(e => ({ rows: [{ n: 'ERR ' + e.message }] }));
    console.log(`  ${tb}: ${c.rows[0].n} rows`);
  }
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
