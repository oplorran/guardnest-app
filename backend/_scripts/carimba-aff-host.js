'use strict';
// Injeta o carimbo `aff_host` no link de checkout de cada cta-unified.html.
// O domínio de origem da venda passa a viajar no metadata da PerfectPay, e o
// backend roteia o Purchase pro pixel do afiliado dono do host.
// Idempotente: não duplica se a linha já existir.

const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..', 'perfectpay');
const MARCA = 'aff_host=';

function arquivosHtml(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) arquivosHtml(p, out);
        else if (e.name === 'cta-unified.html') out.push(p);
    }
    return out;
}

let alterados = 0, jaTinha = 0, semAlvo = 0;

for (const arq of arquivosHtml(RAIZ)) {
    let txt = fs.readFileSync(arq, 'utf8');
    if (txt.includes(MARCA)) { jaTinha++; continue; }

    const linhas = txt.split(/\r?\n/);
    const i = linhas.findIndex((l) => /sck=.*encodeURIComponent\(\s*visitorId\s*\)/.test(l));
    if (i < 0) { semAlvo++; console.log('SEM ALVO: ' + path.relative(RAIZ, arq)); continue; }

    const alvo = linhas[i];
    const indent = (alvo.match(/^\s*/) || [''])[0];
    // Mantém o estilo da linha vizinha: `_extra.push(..)` ou `checkoutUrl +=`.
    const expr = /checkoutUrl\s*\+=/.test(alvo)
        ? `checkoutUrl += '&aff_host=' + encodeURIComponent(location.hostname);`
        : `_extra.push('aff_host=' + encodeURIComponent(location.hostname));`;

    linhas.splice(i + 1, 0,
        indent + '// Domínio de origem: o CAPI do Purchase vai pro pixel deste host.',
        indent + expr);

    fs.writeFileSync(arq, linhas.join(txt.includes('\r\n') ? '\r\n' : '\n'), 'utf8');
    alterados++;
    console.log('OK: ' + path.relative(RAIZ, arq));
}

console.log(`\nalterados=${alterados} jaTinha=${jaTinha} semAlvo=${semAlvo}`);
