require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const ids = ['38e6fad0-0d3b-46f0-9fa8-af78458975f2', '3587203e-9cbe-40f6-83c3-d61beb086714'];
(async () => {
  try {
    const t = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name ILIKE '%event%'");
    console.log('tabelas evento:', t.rows.map(r => r.table_name));
    for (const r of t.rows) {
      const c = await p.query('SELECT * FROM ' + r.table_name + ' WHERE ticket_id = ANY($1) ORDER BY 1', [ids]).catch(() => ({ rows: [], err: 1 }));
      if (c.rows.length) for (const row of c.rows) console.log(r.table_name, JSON.stringify(row));
    }
    const m = await p.query('SELECT ticket_id, sender, author_email, created_at, left(body,40) b FROM zapspy_ticket_messages WHERE ticket_id = ANY($1) ORDER BY created_at', [ids]);
    console.log('--- todas as mensagens:');
    for (const row of m.rows) console.log(JSON.stringify(row));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
