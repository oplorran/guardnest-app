const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
p.query(`
  SELECT column_name FROM information_schema.columns 
  WHERE table_name='leads' 
    AND (column_name ILIKE '%fbc%' OR column_name ILIKE '%gclid%' 
         OR column_name ILIKE '%utm%' OR column_name ILIKE '%token%' 
         OR column_name ILIKE '%visitor%' OR column_name ILIKE '%email%')
  ORDER BY column_name
`).then(r => {
    console.log('Colunas relevantes de leads:');
    console.log(r.rows.map(x => '  - ' + x.column_name).join('\n'));
    p.end();
}).catch(e => { console.error(e.message); p.end(); });
