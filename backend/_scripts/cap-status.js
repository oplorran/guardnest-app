const p = require('../src/database');
(async () => {
  const setting = await p.query(`SELECT value FROM app_settings WHERE key='blast_daily_max'`).catch(() => ({ rows: [] }));
  console.log('app_settings.blast_daily_max:', setting.rows[0] ? setting.rows[0].value : '(unset)');
  console.log('env BLAST_DAILY_MAX:', process.env.BLAST_DAILY_MAX || '(unset)');

  const tot = await p.query(`
    SELECT COUNT(*)::int n FROM email_dispatch_log
    WHERE status='sent' AND sent_at > NOW() - INTERVAL '24 hours'
      AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'`);
  console.log('\nsentLast24h (counts toward global cap):', tot.rows[0].n);

  const byCat = await p.query(`
    SELECT category, COUNT(*)::int n, max(sent_at)::text last FROM email_dispatch_log
    WHERE status='sent' AND sent_at > NOW() - INTERVAL '24 hours' AND category LIKE 'blast_%'
    GROUP BY category ORDER BY n DESC`);
  console.log('\nby category (24h):', JSON.stringify(byCat.rows, null, 2));

  const ramp = await p.query(`SELECT key, value FROM app_settings WHERE key IN ('blast_ramp_last_eval','blast_ramp_last_note')`).catch(() => ({ rows: [] }));
  console.log('\nramp:', JSON.stringify(ramp.rows, null, 2));
  await p.end();
})();
