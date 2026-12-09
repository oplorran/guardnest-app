const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });

async function check() {
  const tables = [
    'afiliado_codigos', 'afiliado_config', 'afiliado_dominio',
    'afiliado_codigos_estado', 'afiliado_codigos_notas', 'afiliado_tentativas',
    'transactions', 'leads',
    'paggins_afiliado_produtos', 'paggins_produto_codigo', 'paggins_produtos'
  ];
  const results = ['=== DATA CHECK ' + new Date().toISOString() + ' ==='];
  for (const t of tables) {
    try {
      const r = await pool.query(`SELECT count(*) FROM ${t}`);
      results.push(`${t}: ${r.rows[0].count} rows`);
    } catch(e) {
      results.push(`${t}: ERROR - ${e.message}`);
    }
  }
  const out = results.join('\n');
  console.log(out);
  try {
    const dir = path.join(__dirname, 'public');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '_diag.txt'), out);
    console.log('Wrote _diag.txt');
  } catch(e) {
    console.error('Could not write file:', e.message);
  }
  await pool.end();
}
check().catch(e => { console.error('diag error:', e.message); process.exit(0); });
