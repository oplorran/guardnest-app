'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const m = t.match(/^AFILIADOS_KEY\s*=\s*(.+)$/m);
const K = m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
(async () => {
    const base = 'https://guardnest-app.cupulaserver.online';
    const r = await fetch(base + '/afiliados-paggins/', { headers: { Cookie: 'afl_pg_ok=' + K } });
    const h = await r.text();
    console.log('html', r.status, '| agrupado:', h.includes('Ofertas por funil'), '| chama funis:', h.includes('PP_FUNIS'));
    const r2 = await fetch(base + '/afiliados-paggins/api/catalogo-produtos', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'afl_pg_ok=' + K },
        body: JSON.stringify({ code: 'VINICI8087', email: 'viniciuscorreiaperini@gmail.com' }),
    });
    const j = await r2.json();
    console.log('api', r2.status, '| funis:', (j.funis || []).length, '| produtos:', (j.produtos || []).length);
    (j.funis || []).forEach((f) => console.log('  -', f.key, '|', f.label, '|', f.codigos.length, 'codigos'));
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
