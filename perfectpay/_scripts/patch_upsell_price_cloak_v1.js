#!/usr/bin/env node
/**
 * patch_upsell_price_cloak_v1.js
 *
 * Replaces the naive "has any URL param → customerMode" trigger on the
 * EN/ES upsell pages with a server-backed decision:
 *   - default = reviewMode (price visible) so a PerfectPay manager who buys
 *     via the raw checkout link always sees the price;
 *   - only switches to customerMode (price hidden) when /api/upsell-mode
 *     confirms the buyer carries a paid-click signal (fbc / gclid / paid utm),
 *     or when the sticky _cm flag is already set earlier in the chain.
 *
 * It also makes customerMode hide #geoPrice (since reviewMode now runs first).
 *
 * Pure string replacement with per-file verification: a file is only written
 * when BOTH anchors match exactly once. Anything else is reported and skipped.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['ingles', 'espanhol', 'mtz-en', 'mtz-es'];
const UPSELLS = ['up1', 'up2', 'up3', 'up4', 'up5', 'up6', 'up7'];

const CUSTOMER_OLD = `    function customerMode() {
        localStorage.setItem('_cm', '1');
        var buy = document.querySelector('.btn-mega');`;

const CUSTOMER_NEW = `    function customerMode() {
        localStorage.setItem('_cm', '1');
        var pe = document.getElementById('geoPrice'); if (pe) pe.style.display = 'none';
        var buy = document.querySelector('.btn-mega');`;

const DECISION_OLD = `    var hasParams = window.location.search.length > 1;
    var hasFlag = localStorage.getItem('_cm') === '1';
    if (hasParams || hasFlag) { customerMode(); } else { reviewMode(); }`;

const DECISION_NEW = `    var ZS_API = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
    if (localStorage.getItem('_cm') === '1') {
        customerMode();
    } else {
        reviewMode();
        var zsp = new URLSearchParams(window.location.search);
        var zsVid = zsp.get('vid') || zsp.get('visitorId') || '';
        var zsEmail = zsp.get('email') || '';
        if (zsVid || zsEmail) {
            fetch(ZS_API + '/api/upsell-mode?vid=' + encodeURIComponent(zsVid) + '&email=' + encodeURIComponent(zsEmail))
                .then(function(r){ return r.json(); })
                .then(function(d){ if (d && d.mode === 'customer') customerMode(); })
                .catch(function(){});
        }
    }`;

function countOccurrences(haystack, needle) {
    let n = 0, i = 0;
    while ((i = haystack.indexOf(needle, i)) !== -1) { n++; i += needle.length; }
    return n;
}

const results = { patched: [], skipped: [], missing: [] };

for (const locale of LOCALES) {
    for (const up of UPSELLS) {
        const file = path.join(ROOT, locale, 'upsell', up, 'index.html');
        if (!fs.existsSync(file)) { results.missing.push(path.relative(ROOT, file)); continue; }

        let html = fs.readFileSync(file, 'utf8');
        const rel = path.relative(ROOT, file);

        const cCount = countOccurrences(html, CUSTOMER_OLD);
        const dCount = countOccurrences(html, DECISION_OLD);

        // Idempotency: already patched?
        if (html.indexOf("getElementById('geoPrice'); if (pe)") !== -1 &&
            html.indexOf('/api/upsell-mode') !== -1) {
            results.skipped.push(`${rel} (already patched)`);
            continue;
        }

        if (cCount !== 1 || dCount !== 1) {
            results.skipped.push(`${rel} (customerMode x${cCount}, decision x${dCount} — expected 1/1)`);
            continue;
        }

        html = html.replace(CUSTOMER_OLD, CUSTOMER_NEW).replace(DECISION_OLD, DECISION_NEW);
        fs.writeFileSync(file, html, 'utf8');
        results.patched.push(rel);
    }
}

console.log('\n=== Upsell price-cloak patch ===');
console.log(`PATCHED (${results.patched.length}):`);
results.patched.forEach(f => console.log('  ✓ ' + f));
if (results.skipped.length) {
    console.log(`\nSKIPPED (${results.skipped.length}):`);
    results.skipped.forEach(f => console.log('  • ' + f));
}
if (results.missing.length) {
    console.log(`\nMISSING (${results.missing.length}):`);
    results.missing.forEach(f => console.log('  ✗ ' + f));
}
const problems = results.skipped.filter(s => !s.includes('already patched')).length + results.missing.length;
process.exit(problems > 0 ? 1 : 0);
