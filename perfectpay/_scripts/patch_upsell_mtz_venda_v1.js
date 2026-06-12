/**
 * Monetizze upsell cloaking: the offer runs inside an iframe on
 * obrigado.monetizze.com.br pointing to our page with ?...&venda={saleCode}.
 * `venda` == our transactions.transaction_id, so it identifies the buyer the same
 * way PerfectPay's ppayId does — and works cross-domain (no localStorage needed).
 * This patch makes the cloaking script read `venda`/`transacao` and pass it to
 * /api/upsell-mode as mtzId.
 *
 *   node perfectpay/_scripts/patch_upsell_mtz_venda_v1.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const EMAIL_LINE = "var zsEmail = zsp.get('email') || zsp.get('e') || localStorage.getItem('userEmail') || '';";
const MTZ_LINE = "var zsEmail = zsp.get('email') || zsp.get('e') || localStorage.getItem('userEmail') || '';\n        var zsMtz = zsp.get('venda') || zsp.get('transacao') || ''; if (zsMtz === '0') zsMtz = '';";

const GUARD_FROM = "if (zsPpay || zsEmail) {";
const GUARD_TO = "if (zsPpay || zsEmail || zsMtz) {";

const URL_FROM = "'/api/upsell-mode?ppayId=' + encodeURIComponent(zsPpay) + '&email=' + encodeURIComponent(zsEmail);";
const URL_TO = "'/api/upsell-mode?ppayId=' + encodeURIComponent(zsPpay) + '&email=' + encodeURIComponent(zsEmail) + '&mtzId=' + encodeURIComponent(zsMtz);";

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
    let src = fs.readFileSync(file, 'utf8');
    if (!src.includes(EMAIL_LINE) || !src.includes(GUARD_FROM) || !src.includes(URL_FROM)) { skipped++; continue; }
    if (src.includes('zsMtz')) { already++; continue; }
    src = src.replace(EMAIL_LINE, MTZ_LINE).replace(GUARD_FROM, GUARD_TO).replace(URL_FROM, URL_TO);
    fs.writeFileSync(file, src, 'utf8');
    patched++;
    console.log('patched:', path.relative(ROOT, file));
}
console.log(`\nDone. patched=${patched} already=${already} skipped=${skipped}`);
