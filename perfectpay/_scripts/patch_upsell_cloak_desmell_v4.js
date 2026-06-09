#!/usr/bin/env node
/**
 * patch_upsell_cloak_desmell_v4.js
 *
 * Reduces the "smell" of the price-cloak in the upsell pages so a manager who
 * opens DevTools / view-source cannot trivially read what the script does:
 *   - removes the explanatory comment block that literally described the cloak;
 *   - renames the give-away identifiers to opaque ones
 *     (reviewMode/customerMode/geoPrice/_cm2 -> __pa/__pb/qbx/_qb).
 *
 * Behaviour is byte-for-byte identical; only names/comments change. The element
 * id is renamed in BOTH the HTML and the inline script (single-file split/join),
 * and `geoPrice` is never referenced from any external .js, so this is safe.
 *
 * Idempotent: a file with no `geoPrice` left is skipped (already on v4).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['ingles', 'espanhol', 'mtz-en', 'mtz-es'];
const UPSELLS = ['up1', 'up2', 'up3', 'up4', 'up5', 'up6', 'up7'];

const COMMENT = `    // Hide the price ONLY for verified ad/funnel buyers. We do NOT trust the URL
    // (a manager could fake utm_source). The backend verifies the purchase
    // against attribution recorded in OUR database during the funnel (fbc/gclid),
    // keyed by the PerfectPay transaction id (ppayId) or buyer email — keys a
    // manager cannot forge to match a real ad buyer. Default stays reviewMode
    // (price visible) for managers and on any failure.
`;

const RENAMES = [
  ['customerMode', '__pb'],
  ['reviewMode', '__pa'],
  ['geoPrice', 'qbx'],
  ["'_cm2'", "'_qb'"],
];

const out = { patched: [], skipped: [] };
for (const loc of LOCALES) {
  for (const up of UPSELLS) {
    const file = path.join(ROOT, loc, 'upsell', up, 'index.html');
    const rel = path.relative(ROOT, file);
    if (!fs.existsSync(file)) { out.skipped.push(`${rel} (missing)`); continue; }
    let html = fs.readFileSync(file, 'utf8');
    if (html.indexOf('geoPrice') === -1) { out.skipped.push(`${rel} (already v4)`); continue; }

    if (html.indexOf(COMMENT) !== -1) html = html.split(COMMENT).join('');
    for (const [from, to] of RENAMES) html = html.split(from).join(to);

    fs.writeFileSync(file, html, 'utf8');
    out.patched.push(rel);
  }
}

console.log(`\n=== v4 cloak de-smell ===\nPATCHED (${out.patched.length}):`);
out.patched.forEach(f => console.log('  ✓ ' + f));
if (out.skipped.length) { console.log(`\nSKIPPED (${out.skipped.length}):`); out.skipped.forEach(f => console.log('  • ' + f)); }
const problems = out.skipped.filter(s => s.includes('(missing)')).length;
process.exit(problems > 0 ? 1 : 0);
