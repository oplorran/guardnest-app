// Aponta logo/fundo dos painéis para /afiliados/assets, servido fora do portão.
const fs = require('fs');
const path = require('path');

const alvos = [
    'public/afiliados-admin-paggins.html',
    'public/afiliados-paggins/index.html',
    'public/afiliados/index.html',
];
const trocas = [
    ['/afiliados/logo+nome.png', '/afiliados/assets/logo+nome.png'],
    ['/afiliados/meu-fundo.png', '/afiliados/assets/meu-fundo.png'],
    ['/afiliados/logo.png', '/afiliados/assets/logo.png'],
];

for (const rel of alvos) {
    const p = path.join(__dirname, '..', rel);
    let t = fs.readFileSync(p, 'utf8');
    const antes = {};
    for (const [de] of trocas) {
        antes[de] = (t.split(de).length - 1);
        if (!antes[de]) continue;
        t = t.split(de).join(trocas.find(([d]) => d === de)[1]);
    }
    fs.writeFileSync(p, t);
    // Confere: depois da troca, o caminho velho tem que ter sobrado 0 vez como
    // prefixo de asset (a versão com /assets/ não conta porque o split é literal).
    const sobra = trocas.reduce((n, [de]) => n + t.split(de).length - 1, 0);
    console.log(rel, JSON.stringify(antes), 'sobra_sem_assets=' + sobra);
}
