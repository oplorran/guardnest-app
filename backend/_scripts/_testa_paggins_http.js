'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const m = t.match(/^AFILIADOS_KEY\s*=\s*(.+)$/m);
const KEY = m ? m[1].trim().replace(/^['"]|['"]$/g, '') : 'dfNxCJFQb59Z';
const BASE = process.env.TEST_BASE || 'http://localhost:3199';
const H = { 'Content-Type': 'application/json', Cookie: `afl_pg_ok=${KEY}` };
const PAR = { code: 'VINICI8087', email: 'viniciuscorreiaperini@gmail.com' };

(async () => {
    const r = await fetch(`${BASE}/afiliados-paggins/api/dominio`, {
        method: 'POST', headers: H, body: JSON.stringify(PAR),
    });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch (_) { j = null; }
    if (!j) { console.log('dominio ->', r.status, 'HTML'); return; }
    console.log('dominio ->', r.status, 'ok=', j.ok,
        '| dominios=', (j.dominios || []).map(d => d.host + ':' + (d.pixel_id || '-')).join(','),
        '| produtos_pixel=', JSON.stringify(j.produtos_pixel || {}));

    const r2 = await fetch(`${BASE}/afiliados-paggins/api/catalogo-produtos`, {
        method: 'POST', headers: H, body: JSON.stringify(PAR),
    });
    const j2 = await r2.json();
    console.log('catalogo ->', r2.status, 'ok=', j2.ok, 'itens=', (j2.produtos || []).length);
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
