#!/usr/bin/env node
/**
 * patch_upsell_price_cloak_v2.js
 *
 * Replaces the v1 trigger (which read vid/email and only switched on
 * mode==='customer') with a tamper-proof one. The real PerfectPay upsell URL
 * carries the transaction id (ppayId) and, on some funnels, the buyer email
 * (e/email). We send those to /api/upsell-mode, which verifies ad attribution
 * against OUR database (never the URL), so a manager appending ?utm_source=FB
 * cannot flip it. Default = reviewMode (price visible); only switches to
 * customerMode when the backend confirms a genuine ad buyer.
 *
 * Idempotent and verified: only writes when the exact v1 block is found once.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['ingles', 'espanhol', 'mtz-en', 'mtz-es'];
const UPSELLS = ['up1', 'up2', 'up3', 'up4', 'up5', 'up6', 'up7'];

const V1 = `    var ZS_API = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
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

const V2 = `    // Hide the price ONLY for verified ad/funnel buyers. We do NOT trust the URL
    // (a manager could fake utm_source). The backend verifies the purchase
    // against attribution recorded in OUR database during the funnel (fbc/gclid),
    // keyed by the PerfectPay transaction id (ppayId) or buyer email — keys a
    // manager cannot forge to match a real ad buyer. Default stays reviewMode
    // (price visible) for managers and on any failure.
    if (localStorage.getItem('_cm') === '1') {
        customerMode();
    } else {
        reviewMode();
        var zsp = new URLSearchParams(window.location.search);
        var zsPpay = zsp.get('ppayId') || zsp.get('ppayid') || '';
        var zsEmail = zsp.get('email') || zsp.get('e') || '';
        if (zsPpay || zsEmail) {
            var ZS_API = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
            fetch(ZS_API + '/api/upsell-mode?ppayId=' + encodeURIComponent(zsPpay) + '&email=' + encodeURIComponent(zsEmail))
                .then(function(r){ return r.json(); })
                .then(function(d){ if (d && d.mode === 'customer') customerMode(); })
                .catch(function(){});
        }
    }`;

function count(h, n){ let c=0,i=0; while((i=h.indexOf(n,i))!==-1){c++;i+=n.length;} return c; }

const out = { patched: [], skipped: [] };
for (const loc of LOCALES) {
  for (const up of UPSELLS) {
    const file = path.join(ROOT, loc, 'upsell', up, 'index.html');
    if (!fs.existsSync(file)) { out.skipped.push(`${loc}/${up} (missing)`); continue; }
    let html = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    if (html.indexOf("get('ppayId')") !== -1) { out.skipped.push(`${rel} (already v2)`); continue; }
    const n = count(html, V1);
    if (n !== 1) { out.skipped.push(`${rel} (v1 block x${n}, expected 1)`); continue; }
    html = html.replace(V1, V2);
    fs.writeFileSync(file, html, 'utf8');
    out.patched.push(rel);
  }
}

console.log(`\n=== v2 patch ===\nPATCHED (${out.patched.length}):`);
out.patched.forEach(f => console.log('  ✓ ' + f));
if (out.skipped.length) { console.log(`\nSKIPPED (${out.skipped.length}):`); out.skipped.forEach(f => console.log('  • ' + f)); }
const problems = out.skipped.filter(s => !s.includes('already v2')).length;
process.exit(problems > 0 ? 1 : 0);
