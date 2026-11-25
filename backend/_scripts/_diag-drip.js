require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query(`
      SELECT id, protocol, email, language, status, drip_stage, drip_fails, drip_last_at, created_at,
             (SELECT count(*) FROM zapspy_ticket_messages m WHERE m.ticket_id = t.id AND m.author_email = 'agent:Drip') AS drip_msgs
        FROM zapspy_tickets t
       WHERE t.protocol IN ('REF-MWNJC89DIAQW','REF-MWNE7ZL12484','REF-MWN358ZS6TZ0','REF-MWN1EBJ2V4BU','REF-MWN15HGBBCJ4')
       ORDER BY t.protocol`);
    for (const row of r.rows) console.log(JSON.stringify(row));
    const m = await p.query(`
      SELECT ticket_id, created_at, left(body, 45) b
        FROM zapspy_ticket_messages
       WHERE ticket_id IN (SELECT id FROM zapspy_tickets WHERE protocol IN ('REF-MWNJC89DIAQW','REF-MWNE7ZL12484','REF-MWN358ZS6TZ0','REF-MWN1EBJ2V4BU','REF-MWN15HGBBCJ4'))
         AND author_email = 'agent:Drip'
       ORDER BY ticket_id, created_at`);
    console.log('--- mensagens do drip:', m.rows.length);
    for (const row of m.rows) console.log(JSON.stringify(row));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
