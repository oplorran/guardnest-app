const p = require('../src/database');
(async () => {
  const tot = await p.query(`SELECT count(*)::int n FROM email_validation`);
  const today = await p.query(`SELECT count(*)::int n FROM email_validation WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date`);
  const last = await p.query(`SELECT max(checked_at)::text mx FROM email_validation`);
  const bySend = await p.query(`SELECT sendable, count(*)::int n FROM email_validation GROUP BY 1`);
  console.log('email_validation total:', tot.rows[0].n);
  console.log('validated today (UTC):', today.rows[0].n);
  console.log('last checked_at:', last.rows[0].mx);
  console.log('by sendable:', JSON.stringify(bySend.rows));
  await p.end();
})();
