/* eslint-disable */
// One-off, idempotent: inject `<var>.adToken = localStorage.getItem('adToken') || null;`
// right after the existing gclid assignment in every lead-capture page, so the
// dedicated ad token reaches /api/leads from localStorage (URL-independent).
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RE = /^(\s*)(\w+)\.gclid = localStorage\.getItem\('gclid'\) \|\| null;\s*$/m;

function walk(dir, out) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '_scripts' && e.name !== 'node_modules') walk(p, out); }
        else if (e.name.endsWith('.html')) out.push(p);
    }
}

const files = [];
walk(ROOT, files);
let changed = 0, skipped = 0, nomatch = 0;
for (const f of files) {
    let src = fs.readFileSync(f, 'utf8');
    const m = src.match(RE);
    if (!m) { continue; }
    if (src.includes(".adToken = localStorage.getItem('adToken')")) { skipped++; continue; }
    const indent = m[1].replace(/\n/g, '');
    const varName = m[2];
    const gline = `${indent}${varName}.gclid = localStorage.getItem('gclid') || null;`;
    const add = `${indent}${varName}.adToken = localStorage.getItem('adToken') || null;`;
    src = src.replace(m[0], `${gline}\n${add}`);
    fs.writeFileSync(f, src);
    changed++;
    console.log('  fixed:', path.relative(ROOT, f), `(${varName})`);
}
console.log(`\nDone. changed=${changed} skipped(already)=${skipped} totalHtml=${files.length}`);
