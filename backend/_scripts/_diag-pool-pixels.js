require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    const t = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND (table_name ILIKE '%setting%' OR table_name ILIKE '%config%')");
    console.log('tabelas:', t.rows.map(r => r.table_name));
    for (const r of t.rows) {
      const cols = await p.query('SELECT column_name FROM information_schema.columns WHERE table_name=$1', [r.table_name]);
      const nomes = cols.rows.map(c => c.column_name);
      const temKey = nomes.find(n => /key|chave|name|nome/i.test(n));
      if (!temKey) continue;
      const rows = await p.query(`SELECT * FROM ${r.table_name} WHERE ${temKey} ILIKE '%pixel%'`);
      for (const row of rows.rows) console.log(r.table_name, '|', JSON.stringify(row).slice(0, 900));
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
