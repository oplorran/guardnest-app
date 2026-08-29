/**
 * Snapshot for the AC-lead recovery pipeline: how many leads landed, how many
 * are validated (MillionVerifier), how many are sendable, and blast readiness.
 * Env: DATABASE_URL, NODE_ENV=production
 */
const pool = require('../src/database');

async function q(sql, args = []) { try { return (await pool.query(sql, args)).rows; } catch (e) { return [{ error: e.message }]; } }

(async () => {
  console.log('=== LEADS ===');
  console.log(await q(`SELECT count(*)::int total,
      count(*) FILTER (WHERE funnel_source='recovered_ac')::int recovered_ac,
      count(*) FILTER (WHERE lower(funnel_language) IN ('en','en-us','english',''))::int en,
      count(*) FILTER (WHERE lower(funnel_language) IN ('es','es-es','spanish','espanol'))::int es
    FROM leads`));

  console.log('\n=== recovered_ac by language ===');
  console.log(await q(`SELECT lower(funnel_language) lang, count(*)::int n
    FROM leads WHERE funnel_source='recovered_ac' GROUP BY 1 ORDER BY 2 DESC`));

  console.log('\n=== created_at window (recovered_ac) ===');
  console.log(await q(`SELECT min(created_at)::text mn, max(created_at)::text mx,
      count(*) FILTER (WHERE created_at > now() - interval '48 hours')::int within_48h
    FROM leads WHERE funnel_source='recovered_ac'`));

  console.log('\n=== EMAIL VALIDATION ===');
  console.log(await q(`SELECT count(*)::int total,
      count(*) FILTER (WHERE sendable)::int sendable,
      count(*) FILTER (WHERE NOT sendable)::int not_sendable
    FROM email_validation`));

  console.log('\n=== leads NOT yet validated ===');
  console.log(await q(`SELECT count(*)::int unvalidated
    FROM leads l WHERE l.email IS NOT NULL AND l.email <> ''
      AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email = lower(l.email))`));

  console.log('\n=== BLAST DOMAINS ===');
  console.log(await q(`SELECT from_email, active, warmup_day FROM resend_blast_domains ORDER BY added_at`));

  console.log('\n=== blast_resend sent (last 3 days) ===');
  console.log(await q(`SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date::text day, count(*)::int n
    FROM email_dispatch_log WHERE category='blast_resend' AND status='sent'
      AND sent_at > now() - interval '3 days' GROUP BY 1 ORDER BY 1`));

  console.log('\n=== suppressions ===');
  console.log(await q(`SELECT count(*)::int n FROM resend_suppressions`));

  await pool.end().catch(() => {});
})().catch(e => { console.error(e); process.exit(1); });
