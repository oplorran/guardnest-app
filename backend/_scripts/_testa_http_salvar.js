'use strict';
// Usa a chave do .env carregada pelo backend (mesma do servidor de teste).
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const envTxt = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const m = envTxt.match(/^AFILIADOS_KEY\s*=\s*(.+)$/m);
const KEY = (m ? m[1].trim().replace(/^['"]|['"]$/g, '') : process.env.AFILIADOS_KEY || 'dfNxCJFQb59Z');
console.log('chave carregada len=', KEY.length);
const BASE = 'http://localhost:3199';
const H = { 'Content-Type': 'application/json', Cookie: `afl_ok=${KEY}` };
const PAR = { code: 'PPA269KQ', email: 'gabrielgus2512@gmail.com' };

(async () => {
    for (const [host, codigos] of [['cashlot.pro', ['PPPBFSJS']], ['infidelit.com', ['PPPBFSK2']]]) {
        const r = await fetch(`${BASE}/afiliados/api/dominio`, {
            method: 'POST', headers: H,
            body: JSON.stringify({ ...PAR, produto_pixel_salvar: true, host, codigos_host: codigos }),
        });
        const t = await r.text();
        let j; try { j = JSON.parse(t); } catch (_) { j = null; }
        console.log(`salvar ${host}:`, r.status, j ? JSON.stringify(j) : 'HTML(401?)');
    }
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
