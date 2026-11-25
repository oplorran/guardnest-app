require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const alvo = ['2315047346005214', '1497004422492073', '1501461672081981', '726299943423075'];
(async () => {
  try {
    const cols = await p.query("SELECT column_name FROM information_schema.columns WHERE table_name='afiliado_dominio'");
    console.log('colunas:', cols.rows.map(r => r.column_name).join(','));
    const tot = await p.query('SELECT count(*) n FROM afiliado_dominio');
    console.log('linhas na tabela:', tot.rows[0].n);
    const r = await p.query("SELECT host, status, pixel_id, (pixel_token IS NOT NULL AND pixel_token <> '') tem_token FROM afiliado_dominio WHERE pixel_id = ANY($1) ORDER BY pixel_id, host", [alvo]);
    console.log('--- dominios com esses pixels:', r.rows.length);
    for (const row of r.rows) console.log(' ', row.pixel_id, '|', row.host, '|', row.status, '| token:', row.tem_token);
    const sem = await p.query("SELECT count(*) n FROM afiliado_dominio WHERE (pixel_id IS NULL OR pixel_id='') ");
    console.log('dominios SEM pixel:', sem.rows[0].n);
    const amostra = await p.query("SELECT host, status, pixel_id FROM afiliado_dominio ORDER BY atualizado_em DESC LIMIT 25");
    console.log('--- ultimos 25 cadastros (host | status | pixel):');
    for (const row of amostra.rows) console.log(' ', row.host, '|', row.status, '|', row.pixel_id || '(vazio)');
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
