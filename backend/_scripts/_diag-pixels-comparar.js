require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    const r = await p.query(`
      SELECT d.email, d.host, d.status, d.pixel_id,
             (d.pixel_token IS NOT NULL AND d.pixel_token <> '') tem_token,
             to_char(d.atualizado_em,'YYYY-MM-DD') atualizado,
             (SELECT count(*) FROM afiliado_codigos c WHERE c.email = d.email) codigos
        FROM afiliado_dominio d ORDER BY d.email, d.host`);
    console.log('total cadastros:', r.rows.length);
    for (const row of r.rows) {
      const bate = alvo.includes(String(row.pixel_id || '').trim());
      console.log(bate ? 'BATE ' : '     ', '|', row.email, '|', row.host, '|', row.status, '| pixel:', row.pixel_id || '(vazio)', '| token:', row.tem_token, '| atualizado:', row.atualizado);
    }
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
