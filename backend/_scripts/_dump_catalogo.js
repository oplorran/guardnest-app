'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pp = require('../src/services/afiliado-produto-pixel');
pp.catalogo().then((cat) => {
    console.log('produtos:', cat.produtos.length, '| funis:', cat.funis.length);
    cat.funis.forEach((f) => console.log(' -', f.key, '|', f.label, '|', f.codigos.length, 'codigos |', f.vendas, 'vendas'));
    console.log('\namostra produto:', JSON.stringify(cat.produtos[0]));
    process.exit(0);
}).catch((e) => { console.log('ERR', e.message); process.exit(1); });
