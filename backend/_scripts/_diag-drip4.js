require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query(`
      SELECT to_char(created_at,'YYYY-MM-DD HH24:MI') t, event_type, email_to, left(subject,50) s
        FROM resend_events
       WHERE email_to IN ('bjork.cindy@yahoo.com','ortiza2603@gmail.com','sapud7@gmail.com','appygetme@gmail.com','mattvigil_2810@icloud.com')
         AND subject ILIKE '%refund has been approved%'
       ORDER BY created_at`);
    console.log('eventos aprovado:', r.rows.length);
    for (const row of r.rows) console.log(row.t, '|', row.event_type, '|', row.email_to);
    const c = await p.query("SELECT count(*) n, max(created_at) ult FROM resend_events WHERE subject ILIKE '%refund has been approved%'");
    console.log('total historico aprovados:', JSON.stringify(c.rows[0]));
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
