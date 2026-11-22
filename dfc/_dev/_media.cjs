const fs = require("fs");
const path = require("path");

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
})("lib");
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
})("components");

const remote = new Set();
const local = new Set();
for (const f of files) {
  const txt = fs.readFileSync(f, "utf8");
  for (const m of txt.matchAll(/["'`](https?:\/\/[^"'`\s]+\.(?:jpg|jpeg|png|webp|mp4|m3u8|gif))/g)) remote.add(m[1]);
  for (const m of txt.matchAll(/["'`](\/(?:media|images|esquizz)\/[^"'`\s]+)/g)) local.add(m[1]);
}
console.log("refs remotas:", remote.size);
for (const r of [...remote].slice(0, 6)) console.log(" ", r.slice(0, 100));
console.log("refs locais:", local.size);

let count = 0;
let bytes = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else {
      count++;
      bytes += fs.statSync(p).size;
    }
  }
})("public");
console.log("public:", count, "arquivos,", (bytes / 1024 / 1024).toFixed(1), "MB");
