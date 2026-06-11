#!/usr/bin/env node
/**
 * Second pass: flatten the phone.html simulation screens from the teal-charcoal
 * palette to a NEUTRAL near-black palette (no blue/teal tint). Accent colors
 * (green progress, red alerts) are left untouched. Idempotent.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FILES = [
  'ingles/phone.html', 'espanhol/phone.html', 'mtz-en/phone.html', 'mtz-es/phone.html',
  'ingles/light/phone.html', 'espanhol/light/phone.html', 'mtz-en/light/phone.html', 'mtz-es/light/phone.html',
];

const MAP = [
  // body gradient (root files) -> flat near-black
  ['radial-gradient(135% 90% at 50% 0%, #0d1816 0%, #070a09 58%)', '#0a0a0a'],
  // teal-charcoal backgrounds -> neutral dark
  ['#0a1311', '#0a0a0a'],
  ['#05100d', '#050505'],
  ['#0b1310', '#0a0a0a'],
  ['#16201c', '#121212'],
  ['#0e1714', '#0d0d0d'],
  ['#111d18', '#101010'],
  ['#1c2b25', '#171717'],
  ['rgba(17, 29, 24', 'rgba(18, 18, 18'],
  ['rgba(17,29,24', 'rgba(18,18,18'],
  ['rgba(28, 43, 37', 'rgba(24, 24, 24'],
  ['rgba(28,43,37', 'rgba(24,24,24'],
];

let grand = 0;
for (const rel of FILES) {
  const fp = path.join(ROOT, rel);
  if (!fs.existsSync(fp)) { console.log(`SKIP (missing): ${rel}`); continue; }
  let src = fs.readFileSync(fp, 'utf8');
  let count = 0;
  for (const [oldS, newS] of MAP) {
    const n = src.split(oldS).length - 1;
    if (n) { src = src.split(oldS).join(newS); count += n; }
  }
  fs.writeFileSync(fp, src);
  grand += count;
  console.log(`${count.toString().padStart(3)} repl  ${rel}`);
}
console.log(`TOTAL replacements: ${grand}`);
