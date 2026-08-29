const p = require('../src/database');
(async () => {
  console.log('=== session timezone ===');
  console.log((await p.query(`SHOW timezone`)).rows);

  console.log('\n=== column types ===');
  const cols = await p.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE (table_name, column_name) IN (
      ('email_dispatch_log','sent_at'),
      ('leads','created_at'),
      ('transactions','created_at'),
      ('resend_events','created_at'),
      ('email_validation','checked_at'),
      ('resend_blast_domains','added_at')
    ) ORDER BY table_name, column_name`);
  console.log(JSON.stringify(cols.rows, null, 2));

  console.log('\n=== conversion test on a recent blast_resend row ===');
  const t = await p.query(`
    SELECT sent_at,
           sent_at AT TIME ZONE 'America/Sao_Paulo' AS wrong_if_naive_utc,
           sent_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo' AS correct_if_naive_utc,
           now() AS now_ts,
           now() AT TIME ZONE 'America/Sao_Paulo' AS now_sp
    FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent'
    ORDER BY sent_at DESC LIMIT 1`);
  console.log(JSON.stringify(t.rows, null, 2));

  console.log('\n=== count sent today: buggy vs correct ===');
  const buggy = await p.query(`
    SELECT count(*)::int n FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent'
      AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date`);
  const correct = await p.query(`
    SELECT count(*)::int n FROM email_dispatch_log
    WHERE category='blast_resend' AND status='sent'
      AND (sent_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date`);
  console.log('buggy (col AT TIME ZONE SP):', buggy.rows[0].n, '| correct (UTC->SP):', correct.rows[0].n);

  console.log('\n=== PAUSING: set domains inactive + warmup_day=0 ===');
  const upd = await p.query(`UPDATE resend_blast_domains SET active=false, warmup_day=0 RETURNING from_email, active, warmup_day`);
  console.log(JSON.stringify(upd.rows, null, 2));
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
