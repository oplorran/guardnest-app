'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
const pp = require('../src/services/afiliado-produto-pixel');
const EMAIL = 'viniciuscorreiaperini@gmail.com';
const HOST = 'gramspy.online';
(async () => {
    const antes = await pp.listar(EMAIL);
    console.log('mapa antes:', JSON.stringify(antes));
    const cat = await pp.catalogo();
    const instaEn = cat.funis.find((f) => f.key === 'insta-en');
    console.log('insta-en codigos:', instaEn.codigos.join(','));
    const r = await pp.salvarDoHost(EMAIL, HOST, instaEn.codigos);
    console.log('salvarDoHost ok=', r.ok, 'avisos=', JSON.stringify(r.avisos || []));
    const depois = await pp.listar(EMAIL);
    console.log('mapa depois:', JSON.stringify(depois));
    const teste = await pp.pixelDoProduto(EMAIL, instaEn.codigos[0]);
    console.log('pixelDoProduto(' + instaEn.codigos[0] + '):', teste && { host: teste.host, pixel: teste.pixel_id });
    // restaura estado vazio (afiliado ainda nao declarou)
    const limpa = await pp.salvarDoHost(EMAIL, HOST, []);
    console.log('limpeza ok=', limpa.ok, '| mapa final:', JSON.stringify(await pp.listar(EMAIL)));
    await pool.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
