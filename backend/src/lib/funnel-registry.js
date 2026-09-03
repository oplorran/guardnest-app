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
const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')`;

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
  { lang: 'en', label: 'Inglês',    currency: 'USD', waUrls: ['/ingles/', '/en/', '/mtz-en/'], instaUrl: '/insta-en/', instaUrlsExtra: ['/report-en/', '/vw/'] },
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
    txWhere: `funnel_language = '${L.lang}' AND NOT ${INSTA_TX} AND NOT ${TINDER_TX} AND NOT ${CREDITS_TX}`,
    // Em funnel_events: coluna `funnel` composta (whatsapp-en) OU URL efetiva
    // (page_url do tracker novo OU metadata.url do antigo) pelos prefixos do
    // idioma, excluindo explicitamente as páginas de Instagram.
    evWhere: `((funnel = 'whatsapp-${L.lang}') OR (${likeAny(EFF_URL, L.waUrls)} AND ${EFF_URL} NOT ILIKE '%/insta-%'))`,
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
    txWhere: `funnel_language = '${L.lang}' AND ${INSTA_TX} AND NOT ${CREDITS_TX}`,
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

const BY_KEY = new Map(FUNNELS.map((f) => [f.key, f]));

module.exports = {
  CAT_SQL,
  INSTA_TX,
  TINDER_TX,
  CREDITS_TX,
  /** Lista pública dos funis (sem os predicados SQL). */
  list() {
    return FUNNELS.map(({ key, label, channel, lang, currency }) => ({ key, label, channel, lang, currency }));
  },
  /** Entrada completa (com predicados) para uma chave validada, ou null. */
  get(key) {
    return BY_KEY.get(key) || null;
  },
};
