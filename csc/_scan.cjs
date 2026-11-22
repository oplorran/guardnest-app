const fs = require("fs");
const path = require("path");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

const files = walk("out");
const found = new Map();
for (const f of files) {
  const s = fs.readFileSync(f, "utf8");
  const re = /(href|src)="(\/(?!mymoney\/|_next\/)[^"]*)"/g;
  let m;
  while ((m = re.exec(s))) {
    const key = m[1] + "=" + m[2];
    found.set(key, (found.get(key) || 0) + 1);
  }
}
for (const [k, n] of [...found].sort((a, b) => b[1] - a[1])) console.log(n, k);
