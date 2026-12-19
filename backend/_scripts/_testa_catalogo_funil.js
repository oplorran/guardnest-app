'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const m = t.match(/^AFILIADOS_KEY\s*=\s*(.+)$/m);
const KEY = m ? m[1].trim().replace(/^['"]|['"]$/g, '') : 'dfNxCJFQb59Z';
const BASE = process.env.TEST_BASE || 'http://localhost:3199';
const H = { 'Content-Type': 'application/json', Cookie: `afl_ok=${KEY}` };
const PAR = { code: 'VINICI8087', email: 'viniciuscorreiaperini@gmail.com' };
(async () => {
    const r = await fetch(`${BASE}/afiliados/api/catalogo-produtos`, {
        method: 'POST', headers: H, body: JSON.stringify(PAR),
    });
    const j = await r.json();
    console.log('catalogo ->', r.status, 'ok=', j.ok, 'produtos=', (j.produtos || []).length, 'funis=', (j.funis || []).length);
    (j.funis || []).forEach((f) => console.log('  -', f.key, '|', f.label, '|', f.codigos.length, 'codigos'));
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
