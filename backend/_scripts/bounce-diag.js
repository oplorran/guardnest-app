const p = require('../src/database');
(async () => {
  const byDom = await p.query(`
    SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') AS frm,
           count(*) FILTER (WHERE event_type='email.sent')::int AS sent,
           count(*) FILTER (WHERE event_type='email.delivered')::int AS delivered,
           count(*) FILTER (WHERE event_type='email.bounced')::int AS bounced
    FROM resend_events
    WHERE created_at > now() - interval '6 hours'
      AND raw->'data'->>'from' ILIKE ANY (ARRAY['%agenciagram.com%','%myperfil.com%'])
    GROUP BY 1 ORDER BY 1`);
  console.log('by domain (6h):', JSON.stringify(byDom.rows, null, 2));

  const reasons = await p.query(`
    SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') AS frm,
           raw->'data'->'bounce'->>'type' AS b_type,
           raw->'data'->'bounce'->>'subType' AS b_subtype,
           left(coalesce(raw->'data'->'bounce'->>'message', raw->'data'->>'bounce', ''), 140) AS msg,
           count(*)::int n
    FROM resend_events
    WHERE event_type='email.bounced' AND created_at > now() - interval '6 hours'
    GROUP BY 1,2,3,4 ORDER BY n DESC LIMIT 20`);
  console.log('\nbounce reasons:', JSON.stringify(reasons.rows, null, 2));

  const sample = await p.query(`
    SELECT email_to, left(raw::text, 400) AS raw_snippet
    FROM resend_events
    WHERE event_type='email.bounced' AND created_at > now() - interval '6 hours'
      AND raw->'data'->>'from' ILIKE '%agenciagram.com%'
    ORDER BY created_at DESC LIMIT 3`);
  console.log('\nagenciagram bounce samples:', JSON.stringify(sample.rows, null, 2));
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
