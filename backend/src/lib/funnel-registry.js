/**
 * Registro canônico dos funis individuais (WhatsApp e Instagram × idioma).
 *
 * Serve como fonte única de verdade para SEPARAR cada funil nas tabelas
 * `transactions` e `funnel_events`, isolando a análise por funil (o painel
 * global mistura WhatsApp e Instagram quando ambos usam PerfectPay no mesmo
 * idioma). Os predicados SQL abaixo são CONFIÁVEIS (não vêm do usuário) e podem
 * ser interpolados direto no WHERE — a chave (`key`) recebida na API é sempre
 * validada contra este whitelist antes de usar.
 *
 * Detecção de Instagram espelha isInstaProduct() de routes/postbacks.js:
 * nome do produto contém "gram detect" / "gram esp". WhatsApp é o complemento
 * por idioma. Créditos (recarga do console) são sempre excluídos.
 */

// Instagram: produto "Gram Detect" (EN), "Gram Espia/Espía" (ES), "Gram Espion"
// (FR), "Gram Espião" (PT). Casa por nome (o `product` guarda o nome, não o código).
const INSTA_TX = `(product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')`;
// Tinder: produto "Tinder Detect". Casa por nome (o `product` guarda o nome).
const TINDER_TX = `(product ILIKE '%tinder%')`;
// Créditos do console: nomes com cr[eé]dit. Nunca contam como venda de funil.
// "console boost" precisa estar aqui: só o CU1 se chama "Extra Credits". Do CU2 ao
// CU7 o nome é "Full Dossier", "Instant Queue", "Stealth Run"… — nenhum casa com
// "credit", então 6 dos 7 passos da escada de crédito vazariam para dentro dos
// cards de funil (e ainda seriam classificados como upsell pelo CAT_SQL, por causa
// do " — " no nome), inflando compra aprovada e receita de um funil que não os
// vendeu. Crédito é receita do console, não do funil de aquisição.
const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%' OR product ILIKE '%console boost%')`;

// Cash Club (/csc): venda PerfectPay com product.code PPPBFSK0 / plan "CashClub AI ...".
// Produto histórico do Paggins "Gram Detect CashClub AI ..." também entra.
const CASHCLUB_TX = `(product ILIKE '%cashclub%' OR product ILIKE '%cash club%' OR raw_data->'plan'->>'name' ILIKE '%cashclub%' OR raw_data->'plan'->>'name' ILIKE '%cash club%' OR upper(COALESCE(raw_data->'product'->>'code','')) = 'PPPBFSK0')`;

// Vireon (/dfc): produto pode vir sem code (product.name nulo/code nulo), então
// casa por nome, plano e códigos de checkout conhecidos (PPU38CQ…).
const VIREON_CODES = ['PPU38CQHQEA', 'PPU38CQHQEG', 'PPU38CQHH9E', 'PPU38CQHQE6', 'PPU38CQHQE4', 'PPU38CQHQEL'];
const VIREON_TX = `(product ILIKE '%vireon%' OR raw_data->'product'->>'name' ILIKE '%vireon%' OR raw_data->'plan'->>'name' ILIKE '%vireon%' OR upper(COALESCE(raw_data->'plan'->>'code','')) IN (${VIREON_CODES.map((c) => `'${c}'`).join(',')}) OR upper(COALESCE(raw_data->'product'->>'code','')) IN (${VIREON_CODES.map((c) => `'${c}'`).join(',')}))`;

// Classificação front vs upsell (order bump) dentro de um funil. Upsells têm
// separador " - " ou " — " no nome (ex.: "X Ai - Message Vault",
// "Gram Detect — 360° Tracker"). Front é o resto.
const CAT_SQL = `CASE
  WHEN ${CREDITS_TX} THEN 'credits'
  WHEN product LIKE '% — %' OR product LIKE '% - %' THEN 'upsell'
  ELSE 'front' END`;

// Idiomas suportados e seus prefixos de URL (WhatsApp) para casar em funnel_events.
// A moeda é aproximada por idioma (pt = BRL; internacionais via PerfectPay = USD).
const LANGS = [
  // instaUrlsExtra: slugs alternativas do MESMO funil de Instagram (ex.: /report-en
  // criada porque o Facebook bloqueou /insta-en). Entram no evWhere de Instagram.
  { lang: 'en', label: 'Inglês',    currency: 'USD', waUrls: ['/ingles/', '/en/', '/mtz-en/', '/aff/lovetrack-zap/'], instaUrl: '/insta-en/', instaUrlsExtra: ['/report-en/', '/vw/', '/aff/lovetrack-gram/'] },
  { lang: 'es', label: 'Espanhol',  currency: 'USD', waUrls: ['/espanhol/', '/es/', '/mtz-es/'], instaUrl: '/insta-es/', instaUrlsExtra: ['/vw-es/'] },
  { lang: 'pt', label: 'Português', currency: 'BRL', waUrls: ['/portugues/', '/pt/'], instaUrl: '/insta-pt/', instaUrlsExtra: ['/vw-pt/'] },
  { lang: 'fr', label: 'Francês',   currency: 'USD', waUrls: ['/frances/', '/fr/'], instaUrl: '/insta-fr/', instaUrlsExtra: ['/vw-fr/'] },
  { lang: 'it', label: 'Italiano',  currency: 'USD', waUrls: ['/italiano/', '/it/'], instaUrl: '/insta-it/', instaUrlsExtra: ['/vw-it/'] },
  { lang: 'de', label: 'Alemão',    currency: 'USD', waUrls: ['/alemao/', '/de/'], instaUrl: '/insta-de/', instaUrlsExtra: ['/vw-de/'] },
];

// URL efetiva do evento. O tracker NOVO (/api/t/event) preenche a coluna
// `page_url`; o tracker ANTIGO (/api/track) deixa `page_url` NULL e guarda a
// URL em metadata.url. Sem este COALESCE, o filtro por idioma descartava ~86%
// dos eventos (todo o tráfego do tracker antigo), zerando etapas no funil.
const EFF_URL = `COALESCE(NULLIF(page_url, ''), metadata->>'url', '')`;

function likeAny(column, prefixes) {
  return '(' + prefixes.map((p) => `${column} ILIKE '%${p}%'`).join(' OR ') + ')';
}

const FUNNELS = [];
for (const L of LANGS) {
  // WhatsApp: idioma + NÃO instagram + NÃO créditos.
  FUNNELS.push({
    key: `whatsapp-${L.lang}`,
    label: `WhatsApp — ${L.label}`,
    channel: 'whatsapp',
    lang: L.lang,
    currency: L.currency,
    txWhere: `funnel_language = '${L.lang}' AND NOT ${INSTA_TX} AND NOT ${TINDER_TX} AND NOT ${CREDITS_TX} AND NOT ${CASHCLUB_TX} AND NOT ${VIREON_TX}`,
    // Em funnel_events: coluna `funnel` composta (whatsapp-en) OU URL efetiva
    // (page_url do tracker novo OU metadata.url do antigo) pelos prefixos do
    // idioma, excluindo explicitamente as páginas de Instagram.
    evWhere: `((funnel = 'whatsapp-${L.lang}') OR (${likeAny(EFF_URL, L.waUrls)} AND ${EFF_URL} NOT ILIKE '%/insta-%' AND ${EFF_URL} NOT ILIKE '%/aff/lovetrack/%' AND ${EFF_URL} NOT ILIKE '%/aff/lovetrack-gram%'))`,
  });
  // Instagram: idioma + É instagram + NÃO créditos.
  const instaUrlConds = [L.instaUrl, ...(L.instaUrlsExtra || [])]
    .map((u) => `${EFF_URL} ILIKE '%${u}%'`)
    .join(' OR ');
  FUNNELS.push({
    key: `insta-${L.lang}`,
    label: `Instagram — ${L.label}`,
    channel: 'instagram',
    lang: L.lang,
    currency: L.currency,
    txWhere: `funnel_language = '${L.lang}' AND ${INSTA_TX} AND NOT ${CREDITS_TX} AND NOT ${CASHCLUB_TX} AND NOT ${VIREON_TX}`,
    evWhere: `((funnel = 'insta-${L.lang}') OR ${instaUrlConds})`,
  });
}

// Tinder (só EN por enquanto). Nome do produto "Tinder Detect"; eventos casam
// pela coluna `funnel` ('tinder') ou pela URL /tinder-en/.
FUNNELS.push({
  key: 'tinder-en',
  label: 'Tinder — Inglês',
  channel: 'tinder',
  lang: 'en',
  currency: 'USD',
  txWhere: `${TINDER_TX} AND NOT ${CREDITS_TX}`,
  evWhere: `((funnel = 'tinder') OR (funnel = 'tinder-en') OR ${EFF_URL} ILIKE '%/tinder-en/%')`,
});

// Cash Club (/csc): produto com product.code nulo/PPPBFSK0 e plan "CashClub AI …".
// Eventos casam pela URL /csc/ (o funil Next exportado) ou pelo funnel 'cashclub'.
FUNNELS.push({
  key: 'cashclub',
  label: 'Cash Club — Inglês',
  channel: 'cashclub',
  lang: 'en',
  currency: 'USD',
  txWhere: `${CASHCLUB_TX} AND NOT ${CREDITS_TX}`,
  evWhere: `((funnel = 'cashclub') OR (funnel = 'cashclub-en') OR ${EFF_URL} ILIKE '%/csc/%' OR ${EFF_URL} ILIKE '%/csc%')`,
});

// Vireon (/dfc): nome do produto "Vireon …" ou checkout PPU38CQ…; eventos por /dfc/.
FUNNELS.push({
  key: 'vireon',
  label: 'Vireon — Inglês',
  channel: 'vireon',
  lang: 'en',
  currency: 'USD',
  txWhere: `${VIREON_TX} AND NOT ${CREDITS_TX}`,
  evWhere: `((funnel = 'vireon') OR (funnel = 'vireon-en') OR ${EFF_URL} ILIKE '%/dfc/%' OR ${EFF_URL} ILIKE '%/dfc%')`,
});

// LoveTrack NoVSL (/aff/lovetrack): LoveScope (PPPBFSJO) + Backup Message (PPPBFSJP).
// Produtos casam por código PerfectPay; eventos casam pela URL /aff/lovetrack/ ou funnel 'lovetrack'.
const LOVETRACK_CODES = ['PPPBFSJO', 'PPPBFSJP'];
const LOVETRACK_TX = `(upper(COALESCE(raw_data->'product'->>'code','')) IN (${LOVETRACK_CODES.map((c) => `'${c}'`).join(',')}) OR product ILIKE '%lovescope%' OR product ILIKE '%lovetrack%' OR product ILIKE '%backup message%')`;
FUNNELS.push({
  key: 'lovetrack',
  label: 'LoveTrack — Inglês',
  channel: 'lovetrack',
  lang: 'en',
  currency: 'USD',
  txWhere: `${LOVETRACK_TX} AND NOT ${CREDITS_TX}`,
  evWhere: `((funnel = 'lovetrack') OR (funnel = 'lovetrack-en') OR ${EFF_URL} ILIKE '%/aff/lovetrack/%' OR ${EFF_URL} ILIKE '%novsl.lovetrackinsta%')`,
});

const BY_KEY = new Map(FUNNELS.map((f) => [f.key, f]));

/**
 * Descobre a chave do funil a partir da URL da página.
 *
 * Existe porque metade dos eventos nascia sem as colunas `funnel` e `page_url`:
 * o rastreador antigo (`POST /api/track-event`, em public.js) enfia a URL dentro
 * do `metadata` e deixa as duas colunas nulas. Resultado: pra saber de que funil
 * era o evento, o painel tinha que rodar ILIKE sobre `metadata->>'url'`, o que
 * obriga o Postgres a descomprimir 289 MB de JSONB linha por linha. A conta que
 * alimenta o card principal levava 31s contra um teto de 20s — o card 500ava.
 *
 * Com a chave calculada UMA vez na gravação, o filtro passa a ser `funnel = ?`
 * num índice: a mesma pergunta cai pra ~4s.
 *
 * Prefere o idioma que está na própria URL; `langPadrao` é só desempate, porque
 * o corpo da requisição manda 'en' por omissão e mentiria pros outros idiomas.
 */
function keyFromUrl(url, langPadrao) {
  const u = String(url || '').toLowerCase();
  if (!u) return null;

  if (u.includes('/tinder-en/')) return 'tinder-en';
  if (/\/csc(\/|$)/.test(u) || u.includes('cashclub')) return 'cashclub';
  if (/\/dfc(\/|$)/.test(u) || u.includes('vireon')) return 'vireon';
  if (/\/aff\/lovetrack-gram(\/|$)/.test(u) || u.includes('gram.lovetrackinsta')) return 'insta-en';
  if (/\/aff\/lovetrack-zap(\/|$)/.test(u) || u.includes('zap.lovetrackinsta')) return 'whatsapp-en';
  if (/\/aff\/lovetrack(\/|$)/.test(u) || u.includes('novsl.lovetrackinsta')) return 'lovetrack';

  // Réplica sob /aff: o canal vem no próprio caminho, então não há ambiguidade
  // com o `/en/` genérico do resto da URL.
  const aff = u.match(/\/aff\/(insta-stalker|whatsapp|credits|tinder-spy|snap-stalker|lovetrack-gram|lovetrack-zap|lovetrack)\/([a-z]{2})(?:-iso)?(?:\/|$)/);
  if (aff) {
    if (aff[1] === 'tinder-spy') return 'tinder-en';
    if (aff[1] === 'lovetrack-gram') return 'insta-en';
    if (aff[1] === 'lovetrack-zap') return 'whatsapp-en';
    if (aff[1] === 'lovetrack') return 'lovetrack';
    const canalAff = aff[1] === 'insta-stalker' ? 'insta' : 'whatsapp';
    const lAff = LANGS.find((x) => x.lang === aff[2]);
    return lAff ? `${canalAff}-${lAff.lang}` : null;
  }

  const bate = (p) => u.includes(String(p).toLowerCase());
  // 1ª passada: idioma explícito na URL (mais confiável que o corpo).
  for (const L of LANGS) {
    if ([L.instaUrl, ...(L.instaUrlsExtra || [])].some(bate)) return `insta-${L.lang}`;
    if ((L.waUrls || []).some(bate)) return `whatsapp-${L.lang}`;
  }
  // 2ª passada: URL sem marca de idioma (ex.: /conversas.html solto). Usa o
  // idioma informado, mas só se ele existir no registro.
  const L = LANGS.find((x) => x.lang === String(langPadrao || '').toLowerCase());
  if (!L) return null;
  return u.includes('/insta') || u.includes('/report-') ? `insta-${L.lang}` : `whatsapp-${L.lang}`;
}

module.exports = {
  keyFromUrl,
  CAT_SQL,
  INSTA_TX,
  TINDER_TX,
  CREDITS_TX,
  CASHCLUB_TX,
  VIREON_TX,
  LOVETRACK_TX,
  /** Lista pública dos funis (sem os predicados SQL). */
  list() {
    return FUNNELS.map(({ key, label, channel, lang, currency }) => ({ key, label, channel, lang, currency }));
  },
  /** Entrada completa (com predicados) para uma chave validada, ou null. */
  get(key) {
    return BY_KEY.get(key) || null;
  },
};
