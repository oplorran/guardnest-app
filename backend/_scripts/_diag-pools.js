require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = `SELECT client_addr, count(*) FILTER (WHERE state='idle') idle,
                  count(*) FILTER (WHERE state='active') active,
                  min(backend_start)::text primeiro
             FROM pg_stat_activity
            WHERE datname = current_database() AND client_addr IS NOT NULL
            GROUP BY 1 HAVING count(*) FILTER (WHERE state='idle') > 0 ORDER BY idle DESC`;
(async () => {
  try {
    for (let i = 1; i <= 2; i++) {
      const r = await p.query(q);
      console.log('--- amostra', i, '(pools ociosos):');
      for (const row of r.rows) console.log('  ', row.client_addr, 'idle', row.idle, 'active', row.active, 'desde', row.primeiro);
      await new Promise((s) => setTimeout(s, 12000));
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
