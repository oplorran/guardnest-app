require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const a = await p.query('SELECT count(*) n, min(created_at) desde, max(created_at) ultimo FROM mymoney_leads');
    console.log('mymoney_leads:', JSON.stringify(a.rows[0]));
    const b = await p.query('SELECT * FROM mymoney_leads ORDER BY created_at DESC LIMIT 5');
    for (const r of b.rows) console.log(JSON.stringify(r));
    const c = await p.query('SELECT * FROM paggins_produtos LIMIT 20');
    console.log('produtos:', JSON.stringify(c.rows, null, 1).slice(0, 1500));
    const d = await p.query('SELECT * FROM mymoney_buyer_fp ORDER BY id DESC LIMIT 10');
    console.log('buyer_fp:', JSON.stringify(d.rows, null, 1).slice(0, 1200));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
