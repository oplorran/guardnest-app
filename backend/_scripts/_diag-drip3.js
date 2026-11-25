require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const ids = ['01a20d90-4c81-7365-804b-2ba3c6e01d2f', '01a20dc4-28c8-780f-8683-34bc3b0ed3ac', '01a20d14-d832-76b8-924c-02ac3caeabda', '01a20d2d-cf38-79b3-bfb4-cbb84c01d0f6'];
(async () => {
  try {
    for (const t of ['resend_events', 'email_tracking_events']) {
      const cols = await p.query("SELECT column_name FROM information_schema.columns WHERE table_name=$1", [t]);
      console.log(t, 'colunas:', cols.rows.map(r => r.column_name).join(','));
      const c = await p.query('SELECT * FROM ' + t + ' ORDER BY 1 DESC LIMIT 8').catch(() => ({ rows: [] }));
      for (const row of c.rows) console.log(' ', JSON.stringify(row).slice(0, 260));
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
