'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const env = fs.readFileSync(require('path').join(__dirname, '..', '..', '.env'), 'utf8');
const m = env.match(/^AFILIADOS_KEY=(.*)$/m);
const KEY = (m && m[1] ? m[1].trim() : '') || process.env.AFILIADOS_KEY || '';
console.log('chave local presente:', !!KEY, 'tam:', KEY.length);

const BASE = 'https://tryfidelo.pro';
const H = { 'Content-Type': 'application/json', Cookie: `afl_ok=${KEY}` };
(async () => {
    const r = await fetch(`${BASE}/afiliados/api/catalogo-produtos`, {
        method: 'POST', headers: H, body: JSON.stringify({ code: 'PPA269KQ', email: 'gabrielgus2512@gmail.com' }),
    });
    const txt = await r.text();
    console.log('status:', r.status, '| prefixo:', txt.slice(0, 120).replace(/\n/g, ' '));
    try {
        const j = JSON.parse(txt);
        console.log('ok:', j.ok, 'itens:', (j.produtos || []).length);
    } catch (_) { /* html */ }
})();
