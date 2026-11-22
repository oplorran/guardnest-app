const fs = require("fs");
const path = require("path");

const roots = ["lib", "components", "app", "public"];
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|json|md|css)$/.test(e.name)) files.push(p);
  }
})(roots[0]);
for (const r of roots.slice(1)) {
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|json|md|css)$/.test(e.name)) files.push(p);
    }
  })(r);
}

const urls = new Set();
const hosts = new Set();
for (const f of files) {
  const txt = fs.readFileSync(f, "utf8");
  for (const m of txt.matchAll(/https?:\/\/[^"'`\s)\\]+/g)) {
    if (/\.(mp4|webm|m3u8|mov)(\?|$)/i.test(m[0])) urls.add(m[0].replace(/["'`,].*$/, ""));
    hosts.add(new URL(m[0]).host);
  }
}
console.log("URLs de video:", urls.size);
for (const u of urls) console.log(" ", u.slice(0, 110));
console.log("hosts:", [...hosts].join(", "));
