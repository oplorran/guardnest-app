#!/usr/bin/env node
/**
 * Retint the phone.html "simulation" screens from a black+navy-blue palette to
 * a cohesive dark teal-charcoal palette (matches the WhatsApp teal brand).
 * Pure color-token replacement — no layout/markup changes. Idempotent.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILES = [
  'ingles/phone.html', 'espanhol/phone.html', 'mtz-en/phone.html', 'mtz-es/phone.html',
  'ingles/light/phone.html', 'espanhol/light/phone.html', 'mtz-en/light/phone.html', 'mtz-es/light/phone.html',
];

// old -> new. Order matters (longer/specific first). Blue/navy -> teal-charcoal.
const MAP = [
  ['#0a0e14', '#0a1311'], // fullscreen navy gradient top
  ['#050810', '#05100d'], // fullscreen navy gradient bottom
  ['#0d1117', '#0b1310'], // terminal box (github navy) -> dark teal-charcoal
  ['#1a1a2e', '#16201c'], // light-funnel terminal (navy-purple) -> teal-grey
  ['#12122a', '#0e1714'], // light-funnel terminal header (navy-purple) -> teal-charcoal
  ['#111b21', '#111d18'], // panels/cards (whatsapp blue-grey) -> teal-grey
  ['#1f2c33', '#1c2b25'], // inputs (whatsapp blue-grey) -> teal-grey
  // rgba variants of the two panel/input colors (both spaced and unspaced)
  ['rgba(17, 27, 33', 'rgba(17, 29, 24'],
  ['rgba(17,27,33', 'rgba(17,29,24'],
  ['rgba(31, 44, 51', 'rgba(28, 43, 37'],
  ['rgba(31,44,51', 'rgba(28,43,37'],
];

let grand = 0;
for (const rel of FILES) {
  const fp = path.join(ROOT, rel);
  if (!fs.existsSync(fp)) { console.log(`SKIP (missing): ${rel}`); continue; }
  let src = fs.readFileSync(fp, 'utf8');
  let count = 0;
  for (const [oldS, newS] of MAP) {
    const before = src.split(oldS).length - 1;
    if (before) { src = src.split(oldS).join(newS); count += before; }
  }
  // Give the flat black body subtle teal depth (only the body rule's pure black,
  // identified by being immediately followed by the body text color).
  const bodyRe = /background:\s*#0a0a0a;(\s*)color:\s*#E9EDEF;/g;
  src = src.replace(bodyRe, (m, ws) => {
    count += 1;
    return `background: radial-gradient(135% 90% at 50% 0%, #0d1816 0%, #070a09 58%);${ws}color: #E9EDEF;`;
  });
  fs.writeFileSync(fp, src);
  grand += count;
  console.log(`${count.toString().padStart(3)} repl  ${rel}`);
}
console.log(`TOTAL replacements: ${grand}`);
