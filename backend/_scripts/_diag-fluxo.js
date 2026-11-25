'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 60000 });

(async () => {
  const tables = ['transactions','zapspy_recharges','email_dispatch_log','resend_events','postback_logs','leads','mymoney_access_sent','mymoney_buyer_fp'];
  console.log('-- CONTAGEM 2 DIAS --');
  for (const t of tables) {
    try {
      const r = await pool.query(`SELECT count(*)::int AS n FROM ${t} WHERE created_at > now() - interval '2 days'`);
      console.log(`  ${t}: ${r.rows[0].n}`);
    } catch (e) { console.log(`  ${t}: ${e.message.substring(0, 80)}`); }
  }

  console.log('\n-- TRANSACTIONS 2d TODOS STATUS --');
  const tx = await pool.query(`SELECT status, count(*)::int AS n FROM transactions WHERE created_at > now() - interval '2 days' GROUP BY 1 ORDER BY 2 DESC`);
  for (const r of tx.rows) console.log(`  ${r.status}: ${r.n}`);

  console.log('\n-- POSTBACK_LOGS (paggins) 2d --');
  const pl = await pool.query(`SELECT count(*)::int AS n FROM postback_logs WHERE content_type = 'paggins_webhook' AND created_at > now() - interval '2 days'`);
  console.log(`  paggins_webhook logs: ${pl.rows[0].n}`);
  const pl2 = await pool.query(`SELECT substring(body::text, 1, 300) AS preview FROM postback_logs WHERE content_type = 'paggins_webhook' AND created_at > now() - interval '2 days' ORDER BY created_at DESC LIMIT 5`);
  for (const r of pl2.rows) console.log(`  ${r.preview}\n`);

  console.log('\n-- POSTBACK_LOGS (qualquer) 2d --');
  const plAll = await pool.query(`SELECT content_type, count(*)::int AS n FROM postback_logs WHERE created_at > now() - interval '2 days' GROUP BY 1 ORDER BY 2 DESC`);
  for (const r of plAll.rows) console.log(`  ${r.content_type}: ${r.n}`);

  console.log('\n-- ÚLTIMO DISPATCH (global) --');
  const ld = await pool.query(`SELECT email, category, status, sent_at FROM email_dispatch_log ORDER BY coalesce(sent_at, dispatched_at) DESC LIMIT 5`);
  for (const r of ld.rows) console.log(`  ${r.sent_at || 'null'} | ${r.category} | ${r.status} | ${r.email}`);

  console.log('\n-- ÚLTIMO RESEND EVENT (global) --');
  try {
    const re = await pool.query(`SELECT event_type, email_to, created_at FROM resend_events ORDER BY created_at DESC LIMIT 5`);
    for (const r of re.rows) console.log(`  ${r.created_at} | ${r.event_type} | ${r.email_to}`);
    if (!re.rows.length) console.log('  (tabela vazia)');
  } catch (e) { console.log(`  ${e.message.substring(0, 80)}`); }

  console.log('\n-- ZAPSPY_RECHARGES 2d (status + provider) --');
  const zr = await pool.query(`SELECT status, provider, count(*)::int AS n FROM zapspy_recharges WHERE created_at > now() - interval '2 days' GROUP BY 1, 2 ORDER BY 3 DESC`);
  for (const r of zr.rows) console.log(`  ${r.status} | ${r.provider || 'null'}: ${r.n}`);

  await pool.end();
})();
