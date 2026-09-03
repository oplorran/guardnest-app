/**
 * Compara os mecanismos de persuasao do CTA do Tinder com os que os funis de
 * Instagram e WhatsApp (os que convertem) usam. Serve pra achar o que falta
 * sem depender de memoria.
 *
 *   node _scripts/_tinder-vs-vencedores.js
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');

const PAGINAS = {
    tinder: path.join(__dirname, '..', 'public', 'tinder-spy', 'en', 'cta.html'),
    instagram: path.join(__dirname, '..', 'public', 'insta-stalker', 'en', 'cta.html'),
    whatsapp: path.join(RAIZ, 'perfectpay', 'ingles', 'cta-unified.html'),
};

const MECANISMOS = {
    'score de risco (%)': /risk score|infidelity risk|risk level|risk analysis/i,
    'mensagem apagada reconstruida': /reconstruct|from (deleted )?cache|recovered from cache/i,
    'redacao com blocos censurados': /\u2588/,
    'stack de bonus': /bonus/i,
    'ancora de valor total': /total (real )?value|value today|in bonuses/i,
    'depoimento em video': /vturb|vsl|<iframe|smartplayer/i,
    'garantia de 7 dias': /7[- ]day/i,
    'garantia de 60 dias': /60[- ]day/i,
    'modal de saida (exit intent)': /exitintent|exit-intent|exitmodal|exitpop/i,
    'contador de gente ao vivo': /people (viewing|using|online)|online now|right now/i,
    'toasts de prova social': /toast/i,
    'comparativo com concorrentes': /mspy|cocospy|flexispy/i,
    'escassez de vagas/slots': /slots? (remaining|left)|unlocks? left|left today/i,
    'timeline de eventos do dia': /timeline|24h|events? ready/i,
    'audios recuperados': /audio|voice note/i,
    'localizacoes suspeitas': /location/i,
    'plano basico $37': /\$37/,
    'plano completo $67': /\$67/,
};

const alvos = {};
for (const [nome, p] of Object.entries(PAGINAS)) {
    alvos[nome] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (!alvos[nome]) console.log(`aviso: nao achei ${nome} em ${p}`);
}

const cols = Object.keys(alvos).filter((k) => alvos[k]);
console.log('\n' + 'mecanismo'.padEnd(34) + cols.map((c) => c.padEnd(11)).join(''));
console.log('-'.repeat(34 + cols.length * 11));

const faltando = [];
for (const [nome, re] of Object.entries(MECANISMOS)) {
    const linha = cols.map((c) => (re.test(alvos[c]) ? 'tem' : '—').padEnd(11));
    console.log(nome.padEnd(34) + linha.join(''));
    const temTinder = alvos.tinder && re.test(alvos.tinder);
    const temVencedor = ['instagram', 'whatsapp'].some((c) => alvos[c] && re.test(alvos[c]));
    if (!temTinder && temVencedor) faltando.push(nome);
}

console.log('\nno Tinder falta o que os dois vencedores usam:');
if (!faltando.length) console.log('  (nada)');
faltando.forEach((f) => console.log('  · ' + f));

console.log('\ntamanho das paginas:');
cols.forEach((c) => console.log(`  ${c.padEnd(11)} ${alvos[c].length} bytes`));
