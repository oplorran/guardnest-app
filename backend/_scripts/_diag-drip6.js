require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    const r = await p.query(`
      SELECT to_char(created_at,'YYYY-MM-DD') d, event_type, count(*) n
        FROM resend_events
       WHERE subject ILIKE '%refund has been approved%'
         AND event_type IN ('email.sent','email.delivered')
         AND created_at > now() - interval '12 days'
       GROUP BY 1,2 ORDER BY 1 DESC, 2`);
    for (const row of r.rows) console.log(row.d, row.event_type, row.n);
    const dup = await p.query(`
      SELECT d, enviados, destinatarios FROM (
        SELECT to_char(created_at,'YYYY-MM-DD') d, count(*) enviados, count(DISTINCT email_to) destinatarios
          FROM resend_events
         WHERE subject ILIKE '%refund has been approved%' AND event_type = 'email.sent'
           AND created_at > now() - interval '12 days'
         GROUP BY 1) x ORDER BY d DESC`);
    console.log('--- enviados x destinatarios (razao 2 = duplicado):');
    for (const row of dup.rows) console.log(row.d, 'enviados', row.enviados, 'destinos', row.destinatarios);
  } catch (e) { console.log('ERRO', e.message); }
  finally { p.end(); }
})();
