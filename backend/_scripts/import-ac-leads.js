/**
 * Recover leads from ActiveCampaign into the funnel `leads` table.
 *
 * The Railway DB was lost; AC still holds the full contact base (~609k),
 * segmented by language + stage. This pulls the real people-segments
 * (leads / abandoned checkout / cancelled / refund / buyers / insta / console)
 * for the requested languages, de-dupes by email, skips AC opt-outs
 * (status != active) and Resend suppressions, and upserts into `leads` so the
 * existing blast-v3 audience query picks them up automatically.
 *
 * Env: DATABASE_URL, AC_API_URL, AC_API_KEY
 *
 * Usage:
 *   node _scripts/import-ac-leads.js dry-run                 # counts only, no writes
 *   node _scripts/import-ac-leads.js dry-run --only=en
 *   node _scripts/import-ac-leads.js import                  # real import (en+es)
 *   node _scripts/import-ac-leads.js import --only=es
 *   node _scripts/import-ac-leads.js import --limit-per-list=1000   # cap for testing
 */

const { Pool } = require('pg');

const AC_API_URL = (process.env.AC_API_URL || '').replace(/\/$/, '');
const AC_API_KEY = process.env.AC_API_KEY || '';

const args = process.argv.slice(2);
const mode = args[0] || 'dry-run';
const flags = {};
for (const a of args.slice(1)) {
  const m = a.match(/^--([^=]+)=?(.*)$/);
  if (m) flags[m[1]] = m[2] === '' ? true : m[2];
}
const ONLY = flags.only ? String(flags.only).toLowerCase() : null; // 'en' | 'es'
const LIMIT_PER_LIST = flags['limit-per-list'] ? parseInt(flags['limit-per-list'], 10) : null;

// Stages that represent real people-segments we want as recipients.
// 'activity' (openers/clickers/recovery/cross) are campaign subsets already
// covered by the base lists, so we skip them to avoid redundant API pulls.
const INCLUDE_STAGES = new Set(['lead', 'abandon', 'cancelled', 'refund', 'buyer', 'insta', 'console']);

function classify(name) {
  const n = String(name || '').toLowerCase();
  // Drop other languages entirely.
  if (/(franc[eê]s|italiano|alem[aã]o|portugu[eê]s|\bfr\b|\bit\b|\bde\b|\bpt\b)/.test(n)) return null;
  let lang = null;
  if (/(espanhol|\bes\b)/.test(n)) lang = 'es';
  else if (/(ingl[eê]s|\ben\b)/.test(n)) lang = 'en';
  if (!lang) return null;

  let stage;
  if (/comprou/.test(n)) stage = 'buyer';
  else if (/console/.test(n)) stage = 'console';
  else if (/insta/.test(n)) stage = 'insta';
  else if (/(openers|clickers|recovery|cross zap|blast)/.test(n)) stage = 'activity';
  else if (/(reembolso|refund)/.test(n)) stage = 'refund';
  else if (/(cancelad|cancelled)/.test(n)) stage = 'cancelled';
  else if (/(abandon|carrinho)/.test(n)) stage = 'abandon';
  else if (/(leads|funil)/.test(n)) stage = 'lead';
  else stage = 'other';
  return { lang, stage };
}

async function ac(endpoint) {
  const url = `${AC_API_URL}/api/3/${endpoint}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'Api-Token': AC_API_KEY, 'Accept': 'application/json' } });
      if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
      const raw = await res.text();
      if (!res.ok) { console.error(`AC ${res.status} ${endpoint}: ${raw.slice(0, 160)}`); return null; }
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      if (attempt === 4) { console.error(`AC fail ${endpoint}: ${e.message}`); return null; }
      await sleep(800 * (attempt + 1));
    }
  }
  return null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getAllLists() {
  const lists = [];
  let offset = 0;
  for (;;) {
    const d = await ac(`lists?limit=100&offset=${offset}`);
    if (!d || !d.lists || d.lists.length === 0) break;
    lists.push(...d.lists.map(l => ({ id: l.id, name: l.name })));
    offset += 100;
    await sleep(120);
    if (d.lists.length < 100) break;
  }
  return lists;
}

// status=1 → only ACTIVE subscribers on the list (skips unsub/bounced/unconfirmed)
async function listActiveTotal(listId) {
  const d = await ac(`contacts?listid=${listId}&status=1&limit=1`);
  return d && d.meta && d.meta.total ? Number(d.meta.total) : 0;
}

async function main() {
  if (!AC_API_URL || !AC_API_KEY) { console.error('Missing AC_API_URL / AC_API_KEY'); process.exit(1); }
  if (!process.env.DATABASE_URL) { console.error('Missing DATABASE_URL'); process.exit(1); }

  console.log(`Mode: ${mode}${ONLY ? ' · only=' + ONLY : ''}${LIMIT_PER_LIST ? ' · limit-per-list=' + LIMIT_PER_LIST : ''}\n`);

  const allLists = await getAllLists();
  const selected = [];
  for (const l of allLists) {
    const c = classify(l.name);
    if (!c) continue;
    if (!INCLUDE_STAGES.has(c.stage)) continue;
    if (ONLY && c.lang !== ONLY) continue;
    selected.push({ ...l, ...c });
  }

  console.log(`Lists selected: ${selected.length} (of ${allLists.length})`);
  const perLang = {};
  for (const s of selected) {
    perLang[s.lang] = perLang[s.lang] || { lists: 0, sum_active: 0, stages: {} };
    perLang[s.lang].lists++;
  }

  // Tally active totals per list (dry-run summary — SUM overcounts because a
  // person can be on multiple lists; the real import de-dupes to unique).
  console.log('\nCounting active contacts per selected list...');
  for (const s of selected) {
    s.active = await listActiveTotal(s.id);
    perLang[s.lang].sum_active += s.active;
    perLang[s.lang].stages[s.stage] = (perLang[s.lang].stages[s.stage] || 0) + s.active;
    await sleep(120);
  }

  console.log('\n=== Selected lists ===');
  for (const s of selected.sort((a, b) => b.active - a.active)) {
    console.log(`  [${s.lang}] ${s.stage.padEnd(9)} · ${String(s.active).padStart(7)} · ${s.name} (id ${s.id})`);
  }
  console.log('\n=== Per-language (SUM of list memberships, NOT unique) ===');
  for (const [lang, v] of Object.entries(perLang)) {
    console.log(`  ${lang.toUpperCase()}: ${v.lists} lists · ~${v.sum_active} memberships`);
    console.log(`     stages: ${JSON.stringify(v.stages)}`);
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  const existing = await pool.query('SELECT COUNT(*)::int n FROM leads');
  const sup = await pool.query('SELECT COUNT(*)::int n FROM resend_suppressions').catch(() => ({ rows: [{ n: 0 }] }));
  console.log(`\nCurrent leads in DB: ${existing.rows[0].n} · suppressions: ${sup.rows[0].n}`);

  if (mode === 'dry-run') {
    console.log('\n(dry-run) No rows written. Run with "import" to execute.');
    await pool.end();
    return;
  }

  // ---- Real import ----
  const seen = new Set(
    (await pool.query('SELECT DISTINCT LOWER(email) e FROM leads WHERE email IS NOT NULL')).rows.map(r => r.e)
  );
  const suppressed = new Set(
    (await pool.query('SELECT DISTINCT lower(email) e FROM resend_suppressions').catch(() => ({ rows: [] }))).rows.map(r => r.e)
  );
  console.log(`Loaded ${seen.size} existing + ${suppressed.size} suppressed emails.\n`);

  let inserted = 0, skippedDup = 0, skippedSup = 0, skippedBad = 0;
  const BATCH = [];

  let skippedBounce = 0;
  const FALLBACK_CDATE = '2024-06-01T00:00:00Z'; // old enough to stay out of the 48h auto-dispatch window
  // Clamp created_at to >=3 days old so NOTHING matches the funnel_abandon 48h
  // auto-dispatch window (incl. the one-shot startup dispatch). Recovered leads
  // are driven by the manual, validated blast — not the legacy AC auto-dispatch.
  const CUTOFF = Date.now() - 3 * 24 * 60 * 60 * 1000;

  async function flush() {
    if (BATCH.length === 0) return;
    const cols = 7; const vals = []; const ph = [];
    BATCH.forEach((row, i) => {
      const b = i * cols;
      ph.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7})`);
      vals.push(row.email, row.name || null, '', row.lang, 'recovered_ac', 'recovered_' + row.stage, row.cdate);
    });
    await pool.query(
      `INSERT INTO leads (email, name, whatsapp, funnel_language, funnel_source, status, created_at) VALUES ${ph.join(',')}`,
      vals
    );
    inserted += BATCH.length;
    BATCH.length = 0;
  }

  // Pull ACTIVE (1) + auto-cleanup UNSUBSCRIBED (2). status=3 (bounced) is never
  // requested, and we also drop any contact flagged bounced_hard as extra safety.
  for (const s of selected) {
    let pulled = 0;
    process.stdout.write(`\n[${s.lang}/${s.stage}] ${s.name} (id ${s.id}) `);
    for (const st of [1, 2]) {
      let offset = 0;
      for (;;) {
        const d = await ac(`contacts?listid=${s.id}&status=${st}&limit=100&offset=${offset}`);
        const rows = (d && d.contacts) || [];
        if (rows.length === 0) break;
        for (const ct of rows) {
          const email = String(ct.email || '').trim().toLowerCase();
          if (!email || !email.includes('@') || email.length > 254) { skippedBad++; continue; }
          if (String(ct.bounced_hard) === '1') { skippedBounce++; continue; }
          if (suppressed.has(email)) { skippedSup++; continue; }
          if (seen.has(email)) { skippedDup++; continue; }
          seen.add(email);
          let cdate = (ct.cdate && /^\d{4}-\d{2}-\d{2}/.test(ct.cdate)) ? ct.cdate : FALLBACK_CDATE;
          if (new Date(cdate).getTime() > CUTOFF) cdate = FALLBACK_CDATE;
          BATCH.push({ email, name: (ct.firstName || '').trim() || null, lang: s.lang, stage: s.stage, cdate });
          if (BATCH.length >= 500) await flush();
        }
        pulled += rows.length;
        offset += 100;
        process.stdout.write('.');
        await sleep(130);
        if (LIMIT_PER_LIST && pulled >= LIMIT_PER_LIST) break;
        if (rows.length < 100) break;
      }
      if (LIMIT_PER_LIST && pulled >= LIMIT_PER_LIST) break;
    }
    process.stdout.write(` pulled=${pulled}`);
  }
  await flush();

  console.log(`\n\n=== IMPORT DONE ===`);
  console.log(`  inserted (unique new): ${inserted}`);
  console.log(`  skipped duplicate:     ${skippedDup}`);
  console.log(`  skipped suppressed:    ${skippedSup}`);
  console.log(`  skipped bounced_hard:  ${skippedBounce}`);
  console.log(`  skipped invalid:       ${skippedBad}`);
  const after = await pool.query("SELECT funnel_language lang, COUNT(*)::int n FROM leads WHERE funnel_source='recovered_ac' GROUP BY 1 ORDER BY 2 DESC");
  console.log(`  recovered_ac by lang:  ${JSON.stringify(after.rows)}`);
  await pool.end();
}

main().catch(e => { console.error(e); process.exit(1); });
