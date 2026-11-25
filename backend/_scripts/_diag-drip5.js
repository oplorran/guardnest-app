require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query(`SELECT client_addr, application_name, state, count(*) n,
                                    min(backend_start) desde, max(query_start) ultima_query
                               FROM pg_stat_activity
                              WHERE datname = current_database() AND client_addr IS NOT NULL
                              GROUP BY 1,2,3 ORDER BY n DESC`);
    for (const row of r.rows) console.log(JSON.stringify(row));
    const t = await p.query(`
      SELECT protocol, count(*) n, array_agg(id) ids
        FROM zapspy_tickets
       WHERE email IN ('bjork.cindy@yahoo.com','ortiza2603@gmail.com','sapud7@gmail.com','appygetme@gmail.com','mattvigil_2810@icloud.com')
       GROUP BY protocol ORDER BY protocol`);
    console.log('--- tickets por protocolo:');
    for (const row of t.rows) console.log(row.protocol, row.n);
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
