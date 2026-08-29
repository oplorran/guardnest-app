const p = require('../src/database');
const TZ = 'America/Sao_Paulo';
(async () => {
  const dom = await p.query(`SELECT from_email, warmup_day, active, last_ramp_eval::text, last_note FROM resend_blast_domains ORDER BY from_email`);
  console.log('domains:', JSON.stringify(dom.rows, null, 2));

  const byDomLang = await p.query(`
    SELECT sender, language, count(*)::int n, min(sent_at)::text first, max(sent_at)::text last
    FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent'
      AND (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date
    GROUP BY sender, language ORDER BY sender, language`, [TZ]);
  console.log('\nsent today by sender+lang (TZ SP):', JSON.stringify(byDomLang.rows, null, 2));

  // bucketed by minute to see how many driver bursts happened
  const bursts = await p.query(`
    SELECT to_char(date_trunc('minute', sent_at), 'HH24:MI') AS minute, count(*)::int n
    FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent' AND sent_at > now() - interval '3 hours'
    GROUP BY 1 ORDER BY 1`);
  console.log('\nsends per minute:', JSON.stringify(bursts.rows, null, 2));
  await p.end();
})();
