/**
 * Upsell cloaking: fall back to the buyer email stored in localStorage when the
 * upsell URL carries no ?email=/?ppayId=. Monetizze (centerpag) does NOT forward a
 * PerfectPay-style ppayId, so without this the cloaking script bails and the price
 * is always shown. The upsell pages share the funnel origin, so `userEmail` (set at
 * account.html) is available. Safe: the backend still requires a real APPROVED
 * purchase for that email, so a non-buyer can't unlock the no-price view.
 *
 *   node perfectpay/_scripts/patch_upsell_email_fallback_v1.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FROM = "zsp.get('email') || zsp.get('e') || ''";
const TO = "zsp.get('email') || zsp.get('e') || localStorage.getItem('userEmail') || ''";

function walk(dir, out) {
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) walk(p, out);
        else if (name === 'index.html' && p.includes(`${path.sep}upsell${path.sep}`)) out.push(p);
    }
    return out;
}

let patched = 0, already = 0, skipped = 0;
for (const file of walk(ROOT, [])) {
    const src = fs.readFileSync(file, 'utf8');
    if (!src.includes(FROM)) { skipped++; continue; }
    if (src.includes("localStorage.getItem('userEmail')") && src.includes(TO)) { already++; continue; }
    const out = src.split(FROM).join(TO);
    fs.writeFileSync(file, out, 'utf8');
    patched++;
    console.log('patched:', path.relative(ROOT, file));
}
console.log(`\nDone. patched=${patched} already=${already} skipped(no-pattern)=${skipped}`);
