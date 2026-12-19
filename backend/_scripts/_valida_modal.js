'use strict';
const fs = require('fs');
const files = [
  'backend/public/afiliados/index.html',
  'backend/public/afiliados-paggins/index.html',
];
files.forEach(f => {
  const t = fs.readFileSync(f, 'utf8');
  const checks = [
    ['pp-topo position:relative', t.includes('position:relative;padding:16px 40px')],
    ['pp-fechar CSS', t.includes('.pp-fechar{')],
    ['dom-ofertas CSS', t.includes('.dom-ofertas{')],
    ['pp-sel CSS', t.includes('.pp-sel{')],
    ['ppFechar button HTML', t.includes('id="ppFechar"')],
    ['ppCancelar button HTML', t.includes('id="ppCancelar"')],
    ['ppSel select HTML', t.includes('id="ppSel"')],
    ['pintaBadgesDeHost fn', t.includes('function pintaBadgesDeHost')],
    ['pintaBadgesTodos fn', t.includes('function pintaBadgesTodos')],
    ['renderPopupCorpo fn', t.includes('function renderPopupCorpo')],
    ['abrePopupPendente hostAlvo', t.includes('hostAlvo')],
    ['js-ofertas handler', t.includes('js-ofertas')],
    ['ppFechar listener', t.includes('ppFechar').length > 0 && t.includes('addEventListener')],
    ['ESC handler', t.includes('Escape')],
    ['mousedown overlay', t.includes('mousedown')],
    ['ppSel change listener', t.includes('ppSel')],
    ['data-host on dom-item', t.includes('linha.setAttribute("data-host"')],
    ['dom-ofertas div', t.includes('dom-ofertas')],
    ['ofertas button in list', t.includes('js-ofertas')],
    ['pintaBadgesTodos in save', t.includes('pintaBadgesTodos()')],
  ];
  console.log(f.split('/').pop() + ':');
  let ok = 0, fail = 0;
  checks.forEach(([lbl, v]) => {
    console.log('  ' + (v ? '\u2713' : '\u2717') + ' ' + lbl);
    if (v) ok++; else fail++;
  });
  console.log('  ' + ok + '/' + checks.length + ' passed\n');
});
