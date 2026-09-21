// Checa a sintaxe dos <script> inline das páginas do funil Tinder.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dir = path.join(__dirname, '..', 'public', 'tinder-spy');
const alvos = [
    'en/index.html', 'en/who.html', 'en/search.html', 'en/phone.html', 'en/analyzing.html', 'en/profile.html', 'en/app.html',
    'en/lead-capture.html', 'en/matches.html', 'en/chat.html', 'en/cta.html',
    'shared/js/tinder-core.js', 'shared/js/tinder-widgets.js', 'shared/js/tinder-app.js',
    'shared/js/tinder-ddi.js',
];

let falhas = 0;
for (const rel of alvos) {
    const full = path.join(dir, rel);
    const src = fs.readFileSync(full, 'utf8');
    const blocos = rel.endsWith('.js')
        ? [src]
        : [...src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);

    blocos.forEach((code, i) => {
        try {
            new vm.Script(code, { filename: `${rel}#${i + 1}` });
        } catch (e) {
            falhas++;
            console.error(`✗ ${rel} bloco ${i + 1}: ${e.message}`);
        }
    });
    console.log(`${'✓'} ${rel} — ${blocos.length} bloco(s)`);
}
console.log(falhas ? `\n${falhas} falha(s) de sintaxe` : '\nsintaxe ok em todos');
process.exit(falhas ? 1 : 0);
