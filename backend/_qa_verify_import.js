const { Pool } = require('pg');
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  const c = await pool.query("SELECT COUNT(*)::int n FROM leads WHERE funnel_source='recovered_ac'");
  const mm = await pool.query("SELECT MIN(created_at) mn, MAX(created_at) mx FROM leads WHERE funnel_source='recovered_ac'");
  const win = await pool.query("SELECT COUNT(*)::int n FROM leads WHERE funnel_source='recovered_ac' AND created_at > NOW() - INTERVAL '48 hours'");
  const s = await pool.query("SELECT email, name, funnel_language, status, created_at FROM leads WHERE funnel_source='recovered_ac' ORDER BY random() LIMIT 3");
  console.log('recovered_ac count:', c.rows[0].n);
  console.log('created_at min/max:', mm.rows[0].mn, '/', mm.rows[0].mx);
  console.log('within 48h window (auto-dispatch risk):', win.rows[0].n);
  console.log('samples:', JSON.stringify(s.rows, null, 2));
  await pool.end();
})();
