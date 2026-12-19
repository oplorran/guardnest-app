const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'public', 'afiliados', 'index.html'), 'utf8');
const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
let m, i = 0, ok = true;
while ((m = re.exec(html))) {
    if (m[1].includes('src=')) { i++; continue; }
    i++;
    const tmp = path.join(require('os').tmpdir(), `afiliados_script_${i}.js`);
    fs.writeFileSync(tmp, m[1]);
    try {
        new (require('vm').Script)(m[1], { filename: tmp });
        console.log(`script #${i}: OK (${m[1].length} bytes)`);
    } catch (e) {
        ok = false;
        console.log(`script #${i}: ERRO ${e.message}`);
    }
}
console.log(ok ? 'TODOS OS SCRIPTS OK' : 'HA ERRO DE SINTAXE');
process.exit(ok ? 0 : 1);
