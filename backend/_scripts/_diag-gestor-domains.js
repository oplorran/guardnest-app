require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    for (const key of ['gestor_domains', 'front_domains', 'checkout_gateway']) {
      const r = await p.query('SELECT value FROM app_settings WHERE key=$1', [key]);
      const v = String(r.rows[0] ? r.rows[0].value : '');
      console.log('===', key, '| tam', v.length);
      for (const a of alvo) if (v.includes(a)) console.log('   BATE:', a);
      let j = null;
      try { j = JSON.parse(v); } catch (_) {}
      const hosts = [];
      const walk = (o) => {
        if (typeof o === 'string') { if (/\./.test(o) && o.length < 80) hosts.push(o); return; }
        if (Array.isArray(o)) { o.forEach(walk); return; }
        if (o && typeof o === 'object') Object.keys(o).forEach((k) => { if (k.includes('.')) hosts.push(k); walk(o[k]); });
      };
      walk(j === null ? v : j);
      console.log('   hosts:', [...new Set(hosts)].slice(0, 40).join(', ').slice(0, 900));
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
