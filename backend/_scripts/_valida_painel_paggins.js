const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'public', 'afiliados-paggins', 'index.html'), 'utf8');
const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
let m, i = 0, ok = true;
while ((m = re.exec(html))) {
    i++;
    try {
        new (require('vm').Script)(m[1], { filename: `script_${i}.js` });
        console.log(`script #${i}: OK (${m[1].length} bytes)`);
    } catch (e) {
        ok = false;
        console.log(`script #${i}: ERRO ${e.message}`);
    }
}
console.log(ok ? 'TODOS OS SCRIPTS OK' : 'HA ERRO DE SINTAXE');
process.exit(ok ? 0 : 1);
