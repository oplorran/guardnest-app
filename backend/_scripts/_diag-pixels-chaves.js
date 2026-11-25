require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    const k = await p.query('SELECT key, length(value) tam, updated_at FROM app_settings ORDER BY key');
    console.log('app_settings (todas as chaves):');
    for (const row of k.rows) console.log(' ', row.key, '| tam', row.tam);
    const t = await p.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name ILIKE '%afiliado%'");
    console.log('tabelas afiliado:', t.rows.map(r => r.table_name));
    for (const tb of t.rows) {
      const cols = await p.query('SELECT column_name, data_type FROM information_schema.columns WHERE table_name=$1', [tb.table_name]);
      console.log(tb.table_name, '->', cols.rows.map(c => c.column_name).join(','));
    }
    const g = await p.query("SELECT 'pixel' o, count(*) n FROM afiliado_dominio WHERE pixel_id = ANY($1)", [alvo]);
    console.log('dominios cadastrados com algum dos 4 IDs:', g.rows[0].n);
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
