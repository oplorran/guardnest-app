/**
 * Extrai a lista de DDIs do funil de WhatsApp (o que converte) pra reusar no
 * Tinder. Reaproveitar em vez de inventar mantém bandeira, ordem e rótulo
 * iguais entre os funis.
 *
 *   node _scripts/_ddi-extrai.js          lista o que existe hoje
 *   node _scripts/_ddi-extrai.js --json   imprime o array pronto pra colar
 */
const fs = require('fs');
const path = require('path');

const origem = path.join(__dirname, '..', '..', 'perfectpay', 'ingles', 'phone.html');
const html = fs.readFileSync(origem, 'utf8');

const re = /<option value="(\+\d+)"[^>]*>([^<]*)<\/option>/g;
const vistos = new Set();
const lista = [];
let m;
while ((m = re.exec(html))) {
    const rotulo = m[2].replace(/\s+/g, ' ').trim();
    const chave = rotulo;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    lista.push({ ddi: m[1], rotulo });
}

if (process.argv.includes('--json')) {
    console.log(JSON.stringify(lista, null, 0));
} else {
    console.log(`origem: ${origem}`);
    console.log(`total: ${lista.length} países\n`);
    lista.forEach((c, i) => {
        process.stdout.write(String(c.rotulo).padEnd(16));
        if ((i + 1) % 5 === 0) process.stdout.write('\n');
    });
    console.log('');
}
