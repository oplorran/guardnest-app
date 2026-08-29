/**
 * (Re)seed the cold-blast domain pool (resend_blast_domains) after the DB reset.
 * Only the NEW warmup domains go here — NOT xaimonitor.com (transactional/access).
 *
 * Env: DATABASE_URL
 * Usage: node _scripts/seed-blast-domains.js
 */
const pool = require('../src/database');

const DOMAINS = [
  { from_email: 'team@agenciagram.com', from_name: 'ZapSpy.ai' },
  { from_email: 'team@myperfil.com',    from_name: 'ZapSpy.ai' },
];

(async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS resend_blast_domains (
      from_email TEXT PRIMARY KEY,
      from_name TEXT NOT NULL DEFAULT 'ZapSpy.ai',
      active BOOLEAN NOT NULL DEFAULT true,
      warmup_day INTEGER NOT NULL DEFAULT 0,
      added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_ramp_eval DATE,
      last_note TEXT
  )`).catch(() => {});

  for (const d of DOMAINS) {
    await pool.query(
      `INSERT INTO resend_blast_domains (from_email, from_name, active, warmup_day)
       VALUES ($1,$2,true,0)
       ON CONFLICT (from_email) DO UPDATE SET from_name=$2, active=true`,
      [d.from_email, d.from_name]
    );
    console.log(`  upserted ${d.from_name} <${d.from_email}> (active, warmup_day=0 -> cap 50/day)`);
  }
  const r = await pool.query('SELECT from_email, from_name, active, warmup_day FROM resend_blast_domains ORDER BY added_at');
  console.log('\nPool now:', JSON.stringify(r.rows, null, 2));
  await pool.end().catch(() => {});
})().catch(e => { console.error(e); process.exit(1); });
