#!/usr/bin/env node
/**
 * patch_upsell_cloak_retry_v5.js
 *
 * Fixes the price-cloak RACE on one-click upsells.
 *
 * The upsell page renders the instant PerfectPay approves the card — often
 * BEFORE PerfectPay's webhook has written the sale to our DB. The previous
 * client did a SINGLE /api/upsell-mode check: if it lost that race it got
 * { mode: 'review' }, showed the price, and never re-checked. So a genuine ad
 * buyer (e.g. oplorran@gmail.com, fbc=Yes) saw the price on up1.
 *
 * This patch makes the client RE-CHECK with backoff for ~30s until the sale
 * lands (then hides the price). The server gate stays strict — managers /
 * PerfectPay reviewers have no real sale, so they keep seeing the price. The
 * 15s loading overlay means a real buyer never sees the price flip.
 *
 * Idempotent: skips files already patched (contain 'zsCheck(') and only writes
 * when the exact pre-patch block is found exactly once.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = ['ingles', 'espanhol', 'mtz-en', 'mtz-es'];
const UPSELLS = ['up1', 'up2', 'up3', 'up4', 'up5', 'up6', 'up7'];

const OLD = `    if (localStorage.getItem('_qb') === '1') {
        __pb();
    } else {
        __pa();
        var zsp = new URLSearchParams(window.location.search);
        var zsPpay = zsp.get('ppayId') || zsp.get('ppayid') || '';
        var zsEmail = zsp.get('email') || zsp.get('e') || '';
        if (zsPpay || zsEmail) {
            var ZS_API = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
            fetch(ZS_API + '/api/upsell-mode?ppayId=' + encodeURIComponent(zsPpay) + '&email=' + encodeURIComponent(zsEmail))
                .then(function(r){ return r.json(); })
                .then(function(d){ if (d && d.mode === 'customer') __pb(); })
                .catch(function(){});
        }
    }`;

const NEW = `    if (localStorage.getItem('_qb') === '1') {
        __pb();
    } else {
        __pa();
        var zsp = new URLSearchParams(window.location.search);
        var zsPpay = zsp.get('ppayId') || zsp.get('ppayid') || '';
        var zsEmail = zsp.get('email') || zsp.get('e') || '';
        if (zsPpay || zsEmail) {
            var ZS_API = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
            var zsUrl = ZS_API + '/api/upsell-mode?ppayId=' + encodeURIComponent(zsPpay) + '&email=' + encodeURIComponent(zsEmail);
            // The one-click upsell renders the instant the card is approved —
            // often BEFORE PerfectPay's webhook has written the sale to our DB.
            // A single check loses that race and shows the price to a real ad
            // buyer. So we re-check with backoff (~30s) until the sale lands;
            // managers / reviewers have no real sale and keep seeing the price.
            var zsTry = 0;
            var zsWait = [0, 2000, 2500, 3000, 4000, 5000, 6000, 7000];
            (function zsCheck(){
                fetch(zsUrl, { cache: 'no-store' })
                    .then(function(r){ return r.json(); })
                    .then(function(d){
                        if (d && d.mode === 'customer') { __pb(); return; }
                        if (++zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry]);
                    })
                    .catch(function(){ if (++zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry]); });
            })();
        }
    }`;

function count(h, n){ let c=0,i=0; while((i=h.indexOf(n,i))!==-1){c++;i+=n.length;} return c; }

const out = { patched: [], skipped: [] };
for (const loc of LOCALES) {
  for (const up of UPSELLS) {
    const file = path.join(ROOT, loc, 'upsell', up, 'index.html');
    const rel = path.relative(ROOT, file);
    if (!fs.existsSync(file)) { out.skipped.push(`${rel} (missing)`); continue; }
    let html = fs.readFileSync(file, 'utf8');
    if (html.indexOf('zsCheck(') !== -1) { out.skipped.push(`${rel} (already v5)`); continue; }
    const n = count(html, OLD);
    if (n !== 1) { out.skipped.push(`${rel} (pre-patch block x${n}, expected 1)`); continue; }
    html = html.replace(OLD, NEW);
    fs.writeFileSync(file, html, 'utf8');
    out.patched.push(rel);
  }
}

console.log(`\n=== v5 retry patch ===\nPATCHED (${out.patched.length}):`);
out.patched.forEach(f => console.log('  ✓ ' + f));
if (out.skipped.length) { console.log(`\nSKIPPED (${out.skipped.length}):`); out.skipped.forEach(f => console.log('  • ' + f)); }
const problems = out.skipped.filter(s => !s.includes('already v5')).length;
process.exit(problems > 0 ? 1 : 0);
