'use strict';
// Confere o endpoint novo em produção.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const BASE = process.env.PROD_BASE || 'https://tryfidelo.pro';
const KEY = process.env.AFILIADOS_KEY || 'dfNxCJFQb59Z';
const CODE = 'PPA269KQ';
const MAIL = 'gabrielgus2512@gmail.com';
const H = { 'Content-Type': 'application/json', Cookie: `afl_ok=${KEY}` };

(async () => {
    for (const rota of ['catalogo-produtos', 'dominio']) {
        const r = await fetch(`${BASE}/afiliados/api/${rota}`, {
            method: 'POST', headers: H, body: JSON.stringify({ code: CODE, email: MAIL }),
        });
        const txt = await r.text();
        let j; try { j = JSON.parse(txt); } catch (_) { j = null; }
        if (!j) { console.log(rota, '->', r.status, 'HTML (gate/erro)'); continue; }
        if (rota === 'catalogo-produtos') {
            console.log(rota, '->', r.status, 'ok=', j.ok, 'itens=', (j.produtos || []).length,
                '| 1o:', (j.produtos || [])[0] && j.produtos[0].nome);
        } else {
            console.log(rota, '->', r.status, 'ok=', j.ok,
                '| produtos_pixel=', JSON.stringify(j.produtos_pixel || {}));
        }
    }
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
