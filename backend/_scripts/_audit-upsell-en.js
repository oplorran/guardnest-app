/* READ-ONLY. Auditoria dos markers das páginas de upsell EN (whatsapp + insta). */
const fs = require('fs');
const bases = [
  ['whatsapp', 'backend/public/aff/whatsapp/en/upsell'],
  ['insta', 'backend/public/aff/insta-stalker/en/upsell'],
];
for (const [canal, dir] of bases) {
  for (let n = 1; n <= 7; n++) {
    const h = fs.readFileSync(dir + '/up' + n + '/index.html', 'utf8');
    const f = (x) => (x ? 'sim' : 'NAO');
    console.log(
      canal, 'up' + n,
      '| centerpag:', f(/centerpag/.test(h)),
      '| paggins:', f(/api\.paggins\.com/.test(h)),
      '| mainCta:', f(/id="mainCta"/.test(h)),
      '| decline-link:', f(/decline-link/.test(h)),
      '| upsell-mode:', f(/upsell-mode/.test(h)),
      '| preco/qbx:', f(/qbx/.test(h)),
      '| trackAccept:', f(/trackAccept/.test(h))
    );
  }
}
