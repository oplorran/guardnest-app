require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query("SELECT value FROM app_settings WHERE key='gestor_domains'");
    const v = String(r.rows[0].value);
    const ids = [...new Set(v.match(/\b\d{15,16}\b/g) || [])];
    console.log('IDs de pixel dentro de gestor_domains:', ids.join(', ') || '(nenhum)');
    console.log('--- trecho cru (primeiros 1200):');
    console.log(v.slice(0, 1200));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
