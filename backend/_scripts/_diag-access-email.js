require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const t = await p.query("SELECT to_regclass('public.mymoney_access_sent') c");
    console.log('tabela:', t.rows[0].c);
    if (t.rows[0].c) {
      const c = await p.query('SELECT count(*) n, min(created_at) desde, max(created_at) ultimo FROM mymoney_access_sent');
      console.log('total:', JSON.stringify(c.rows[0]));
      const r = await p.query('SELECT * FROM mymoney_access_sent ORDER BY created_at DESC LIMIT 15');
      for (const row of r.rows) console.log(JSON.stringify(row));
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
