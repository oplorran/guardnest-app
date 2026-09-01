'use strict';
// Verifica que todo idioma suportado tem copy completa em TODOS os mapas do
// suporte — sem isso o cliente FR/IT recebe `undefined` no assunto do e-mail.
const fs = require('fs');
const src = fs.readFileSync(require.resolve('../src/routes/support-crm.js'), 'utf8');

const LANGS = ['pt', 'es', 'en', 'fr', 'it'];
// mapa -> chaves que cada idioma precisa ter
const MAPAS = {
    REPLY_SUBJ: [],
    CSAT_COPY: ['s', 'q', 'th', 'tb'],
    OFFER_MSG: [],
    D0_COPY: ['subject', 'body', 'cta'],
    DRIP_COPY: ['analysis', 'verification', 'processor', 'final', 'cta'],
    AUTOREPLY_CTA: [],
    CLOSE_MSG: [],
    AI_LANG_NAME: [],
};

let falhas = 0;
for (const [mapa, campos] of Object.entries(MAPAS)) {
    // recorta o literal do objeto pelo balanceamento de chaves
    const ini = src.indexOf('const ' + mapa + ' = {');
    if (ini < 0) { console.log('FALHA  ' + mapa + ': não encontrado'); falhas++; continue; }
    let i = src.indexOf('{', ini), nivel = 0, fim = i;
    for (; fim < src.length; fim++) {
        if (src[fim] === '{') nivel++;
        else if (src[fim] === '}') { nivel--; if (!nivel) break; }
    }
    const bloco = src.slice(i, fim + 1);
    const faltando = [];
    for (const l of LANGS) {
        if (!new RegExp('(^|[\\s{,])' + l + '\\s*:').test(bloco)) { faltando.push(l); continue; }
        for (const c of campos) {
            // procura o campo dentro do trecho que começa no idioma
            const pos = bloco.search(new RegExp('(^|[\\s{,])' + l + '\\s*:'));
            const trecho = bloco.slice(pos, pos + 4000);
            if (!new RegExp('(^|[\\s{,])' + c + '\\s*:').test(trecho)) faltando.push(l + '.' + c);
        }
    }
    if (faltando.length) { falhas++; console.log('FALHA  ' + mapa.padEnd(15) + 'sem: ' + faltando.join(', ')); }
    else console.log('  ok   ' + mapa.padEnd(15) + LANGS.join('/'));
}

console.log(falhas ? '\n' + falhas + ' mapa(s) incompletos' : '\ntodos os idiomas cobertos em todos os mapas do suporte');
process.exit(falhas ? 1 : 0);
