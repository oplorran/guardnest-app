const fs = require("fs");
const path = require("path");

const root = "out";
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".html")) files.push(p);
  }
})(root);

const bad = new Map();
for (const f of files) {
  const html = fs.readFileSync(f, "utf8");
  for (const m of html.matchAll(/(?:src|href)="(\/(?!disfunc\/)[^"]*)"/g)) {
    const key = f + " -> " + m[1];
    if (!bad.has(m[1])) bad.set(m[1], []);
    bad.get(m[1]).push(path.relative(root, f));
  }
}
console.log("htmls:", files.length, "refs sem prefixo:", bad.size);
for (const [ref, where] of bad) console.log(ref, "|", where.slice(0, 3).join(", "));
