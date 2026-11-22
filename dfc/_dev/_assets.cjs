const fs = require("fs");
const path = require("path");

const root = "out";
const refs = new Set();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|html|css)$/.test(e.name)) {
      const txt = fs.readFileSync(p, "utf8");
      for (const m of txt.matchAll(/(?:^|["'(])\/disfunc\/((?:media|esquizz|images)\/[^"')\s]+)/g)) refs.add(m[1]);
      for (const m of txt.matchAll(/(?:^|["'(])\/((?:media|esquizz|images)\/[^"')\s]+)/g)) refs.add(m[1]);
    }
  }
})(root);

const list = [...refs];
const missing = list.filter((r) => !fs.existsSync(path.join(root, r)));
console.log("refs locais:", list.length, "| faltando:", missing.length);
for (const f of missing.slice(0, 10)) console.log("FALTA", f);

const urls = new Set();
for (const f of walkFiles(root)) {
  if (!/\.(js|html)$/.test(f)) continue;
  for (const m of fs.readFileSync(f, "utf8").matchAll(/https?:\/\/[^"'`\s)]+\.mp4/g)) urls.add(m[0]);
}
console.log("urls de video remotas:", urls.size);
for (const u of [...urls].slice(0, 2)) console.log(u);

function walkFiles(d, acc = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walkFiles(p, acc);
    else acc.push(p);
  }
  return acc;
}
