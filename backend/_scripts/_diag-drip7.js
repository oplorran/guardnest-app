require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query(`
      SELECT protocol, to_char(drip_last_at,'YYYY-MM-DD HH24:MI:SS') claim, drip_stage, status
        FROM zapspy_tickets
       WHERE protocol IN ('REF-MWNJC89DIAQW','REF-MWNE7ZL12484','REF-MWN358ZS6TZ0','REF-MWN1EBJ2V4BU','REF-MWN15HGBBCJ4','REF-MWIH3LNEN4VX')
       ORDER BY drip_last_at`);
    for (const row of r.rows) console.log(JSON.stringify(row));
    const now = await p.query("SELECT to_char(now(),'YYYY-MM-DD HH24:MI:SS') utc_agora, current_setting('TimeZone') tz");
    console.log(JSON.stringify(now.rows[0]));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
