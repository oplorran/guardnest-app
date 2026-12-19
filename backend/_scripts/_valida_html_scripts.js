'use strict';
// Valida a sintaxe de cada <script> inline dos HTMLs alterados.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAIZ = path.resolve(__dirname, '..', '..', 'perfectpay');

function arquivosHtml(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) arquivosHtml(p, out);
        else if (e.name === 'cta-unified.html') out.push(p);
    }
    return out;
}

let ok = 0, falhas = 0;
for (const arq of arquivosHtml(RAIZ)) {
    const txt = fs.readFileSync(arq, 'utf8');
    const scripts = [...txt.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
        .filter((m) => !/\bsrc\s*=/.test(m[1]) && !/type\s*=\s*["'](?:application\/(?:ld\+)?json|text\/template)["']/i.test(m[1]));

    let erro = null;
    scripts.forEach((m, i) => {
        if (erro) return;
        try { new vm.Script(m[2], { filename: arq }); }
        catch (e) { erro = `script#${i}: ${e.message}`; }
    });

    if (erro) { falhas++; console.log('FALHA ' + path.relative(RAIZ, arq) + ' -> ' + erro); }
    else ok++;
}
console.log(`\nok=${ok} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
