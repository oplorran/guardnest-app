// Classifica um produto vendido em 'front' (oferta principal), 'upsell' ou
// 'credit' (recarga). Usado no relatório de vendas e no content_category do
// Purchase enviado à Meta (base da conversão personalizada "Compra Front").

const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const FRONT = new Set([
  'zapspy.ai', 'gram detect', 'detector de infidelidad', "detecteur d'infidelite",
  'rilevatore di infedelta', 'untreue-detektor', 'gram espion', 'gram espiao', 'gram espia',
  'gram spia', 'gram spaher', 'whats spy app', 'tindr detect', 'tinder detect',
  'detector de traicoes', 'spygram',
]);

function productTier(productName) {
  const p = productName || '';
  if (/cr[eéè]dit/i.test(p)) return 'credit';
  const s = p.replace(/^EXC\s*-\s*/i, '').replace(/\s*\|\s*2027\s*$/i, '').trim();
  return FRONT.has(norm(s)) ? 'front' : 'upsell';
}

module.exports = { productTier, norm };
