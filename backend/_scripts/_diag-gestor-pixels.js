require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    const t = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name ILIKE '%gestor%'");
    console.log('tabelas gestor:', t.rows.map(r => r.table_name));
    for (const tb of t.rows) {
      const cols = await p.query('SELECT column_name FROM information_schema.columns WHERE table_name=$1', [tb.table_name]);
      console.log(tb.table_name, 'colunas:', cols.rows.map(c => c.column_name).join(','));
      const rows = await p.query('SELECT * FROM ' + tb.table_name + ' LIMIT 40');
      for (const row of rows.rows) {
        const s = JSON.stringify(row);
        console.log('  ', alvo.some(a => s.includes(a)) ? '[TEM ALVO]' : '         ', s.slice(0, 300));
      }
    }
    const m = await p.query("SELECT * FROM app_settings WHERE value LIKE '%1497004422492073%' OR value LIKE '%2315047346005214%' OR value LIKE '%1501461672081981%' OR key ILIKE '%mirror%' OR key ILIKE '%pixel%'");
    console.log('--- app_settings:', m.rows.length);
    for (const row of m.rows) console.log(' ', row.key, '|', String(row.value).slice(0, 300));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
