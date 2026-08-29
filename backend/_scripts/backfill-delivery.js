/**
 * Backfill post-purchase access emails for approved buyers who never got one.
 *
 * Root cause: RESEND_FROM was invalid ("ZapSpy.ai", no address), so delivery via
 * Resend threw 422 and fell back to AC — which only covers gram + spy DE/PT/IT,
 * leaving spy EN/ES/FR buyers with no access email. Now that RESEND_FROM is fixed,
 * re-run delivery for approved buyers with no ac_delivery_sent record.
 *
 * Env: DATABASE_URL, RESEND_API_KEY, RESEND_FROM, DELIVERY_VIA=resend
 *      (AC_API_URL/AC_API_KEY optional — only used for the fallback path)
 *
 * Usage:
 *   node _scripts/backfill-delivery.js dry-run
 *   node _scripts/backfill-delivery.js send
 */

const pool = require('../src/database');
const delivery = require('../src/services/delivery');

const mode = process.argv[2] || 'dry-run';

function isInsta(product) {
  const n = String(product || '').toLowerCase();
  return n.includes('gram detect') || n.includes('gram esp') || n.includes('gram espia') || n.includes('gram espion');
}

async function main() {
  const r = await pool.query(`
    SELECT DISTINCT ON (LOWER(t.email))
           t.email, t.name, t.phone, t.product,
           COALESCE(t.funnel_language,'en') AS lang, t.created_at
    FROM transactions t
    WHERE t.status='approved' AND t.email IS NOT NULL AND t.email <> ''
      AND NOT EXISTS (SELECT 1 FROM ac_delivery_sent d WHERE LOWER(d.email)=LOWER(t.email))
    ORDER BY LOWER(t.email), t.created_at DESC
  `);

  const buyers = r.rows.map(b => ({
    email: b.email,
    name: b.name || '',
    phone: b.phone || '',
    lang: String(b.lang || 'en').toLowerCase(),
    funnelType: isInsta(b.product) ? 'gram' : 'spy',
    product: b.product,
  }));

  console.log(`Buyers missing access email: ${buyers.length}`);
  for (const b of buyers) {
    console.log(`  ${b.email} · ${b.funnelType}/${b.lang} · "${b.product || ''}"`);
  }

  if (mode !== 'send') {
    console.log('\n(dry-run) nothing sent. Run with "send" to deliver.');
    await pool.end().catch(() => {});
    return;
  }

  console.log(`\nDELIVERY_VIA=${process.env.DELIVERY_VIA} · RESEND_FROM=${process.env.RESEND_FROM}\n`);
  let ok = 0, fail = 0;
  for (const b of buyers) {
    const res = await delivery.sendDeliveryEmail({
      email: b.email,
      funnelType: b.funnelType,
      language: b.lang,
      productType: 'front',
      name: b.name,
      phone: b.phone,
    });
    if (res.sent) { ok++; console.log(`  ✓ ${b.email} via ${res.via}`); }
    else { fail++; console.log(`  ✗ ${b.email} — ${res.reason}${res.detail ? ' (' + res.detail + ')' : ''}`); }
    await new Promise(r => setTimeout(r, 400));
  }
  console.log(`\nDone. sent=${ok} failed=${fail}`);
  await pool.end().catch(() => {});
}

main().catch(e => { console.error(e); process.exit(1); });
