const path = require('path');
const R = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(R, '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await pool.query("select host, pixel_id, case when coalesce(pixel_token,'')='' then 'SEM_TOKEN' else 'com_token' end as tk, status from afiliado_dominio where host ilike '%infidelit%'");
    console.log(JSON.stringify(r.rows, null, 1));
  } catch (e) { console.log('ERR', e.message); }
  process.exit(0);
})();
