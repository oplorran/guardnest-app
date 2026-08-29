const p = require('../src/database');
(async () => {
  const disp = await p.query(`
    SELECT sender, count(*)::int n, max(sent_at)::text last
    FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent'
      AND sent_at > now() - interval '2 hours'
    GROUP BY sender ORDER BY n DESC`);
  console.log('blast_resend sent (last 2h) by sender:', JSON.stringify(disp.rows, null, 2));

  const ev = await p.query(`
    SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') AS frm,
           event_type, count(*)::int n
    FROM resend_events
    WHERE created_at > now() - interval '2 hours'
      AND raw->'data'->>'from' ILIKE ANY (ARRAY['%agenciagram.com%','%myperfil.com%'])
    GROUP BY 1,2 ORDER BY 1,2`);
  console.log('\nResend events (last 2h, warmup domains):', JSON.stringify(ev.rows, null, 2));
  await p.end();
})();
