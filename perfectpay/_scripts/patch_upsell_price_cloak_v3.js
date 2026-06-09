#!/usr/bin/env node
/**
 * patch_upsell_price_cloak_v3.js
 *
 * Versions the sticky localStorage key from '_cm' to '_cm2'. The old v1 logic
 * set '_cm'=1 for ANY visitor with URL params (which PerfectPay always adds),
 * so that flag got stuck in the browser of managers / direct buyers and kept
 * hiding the price even though the backend correctly returns 'review'. Bumping
 * the key makes every browser ignore the stale flag and re-verify from scratch.
 *
 * Idempotent: skips files already on _cm2; only writes when both occurrences
 * of the old key are present.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['ingles', 'espanhol', 'mtz-en', 'mtz-es'];
const UPSELLS = ['up1', 'up2', 'up3', 'up4', 'up5', 'up6', 'up7'];

const SET_OLD = "localStorage.setItem('_cm', '1')";
const SET_NEW = "localStorage.setItem('_cm2', '1')";
const GET_OLD = "localStorage.getItem('_cm') === '1'";
const GET_NEW = "localStorage.getItem('_cm2') === '1'";

const out = { patched: [], skipped: [] };
for (const loc of LOCALES) {
  for (const up of UPSELLS) {
    const file = path.join(ROOT, loc, 'upsell', up, 'index.html');
    const rel = path.relative(ROOT, file);
    if (!fs.existsSync(file)) { out.skipped.push(`${rel} (missing)`); continue; }
    let html = fs.readFileSync(file, 'utf8');
    if (html.indexOf("getItem('_cm2')") !== -1) { out.skipped.push(`${rel} (already v3)`); continue; }
    if (html.indexOf(SET_OLD) === -1 || html.indexOf(GET_OLD) === -1) {
      out.skipped.push(`${rel} (old keys not found)`); continue;
    }
    html = html.split(SET_OLD).join(SET_NEW).split(GET_OLD).join(GET_NEW);
    fs.writeFileSync(file, html, 'utf8');
    out.patched.push(rel);
  }
}

console.log(`\n=== v3 patch (_cm -> _cm2) ===\nPATCHED (${out.patched.length}):`);
out.patched.forEach(f => console.log('  ✓ ' + f));
if (out.skipped.length) { console.log(`\nSKIPPED (${out.skipped.length}):`); out.skipped.forEach(f => console.log('  • ' + f)); }
const problems = out.skipped.filter(s => !s.includes('already v3')).length;
process.exit(problems > 0 ? 1 : 0);
