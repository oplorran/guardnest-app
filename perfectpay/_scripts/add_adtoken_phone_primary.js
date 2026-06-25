/* eslint-disable */
// Idempotent: in phone.html, the PRIMARY branch (TrackingUtils defined) sets
// data.gclid = TrackingUtils.getGclid(); but not the ad token. Add it so the
// token reaches /api/leads from localStorage even on the normal path.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RE = /^(\s*)data\.gclid = TrackingUtils\.getGclid\(\);\s*$/m;

function walk(dir, out) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '_scripts' && e.name !== 'node_modules') walk(p, out); }
        else if (e.name === 'phone.html') out.push(p);
    }
}

const files = [];
walk(ROOT, files);
let changed = 0, skipped = 0;
for (const f of files) {
    let src = fs.readFileSync(f, 'utf8');
    const m = src.match(RE);
    if (!m) continue;
    if (src.includes('data.adToken = TrackingUtils.getAdToken();')) { skipped++; continue; }
    const indent = m[1].replace(/\n/g, '');
    const gline = `${indent}data.gclid = TrackingUtils.getGclid();`;
    const add = `${indent}data.adToken = TrackingUtils.getAdToken();`;
    src = src.replace(m[0], `${gline}\n${add}`);
    fs.writeFileSync(f, src);
    changed++;
    console.log('  fixed:', path.relative(ROOT, f));
}
console.log(`\nDone. changed=${changed} skipped(already)=${skipped}`);
