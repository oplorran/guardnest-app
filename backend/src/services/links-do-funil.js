'use strict';

/**
 * links-do-funil
 * ==============
 *
 * Quais PLATAFORMAS de checkout cada funil/idioma oferece no próprio código —
 * não no painel (que deixou de decidir checkout).
 *
 * Serve para uma decisão só: quando chega um código da plataforma X, o funil
 * tem a plataforma X para mandar o código cru? Se tem, o afiliado é creditado
 * no checkout dele. Se não tem, o código é TRADUZIDO para a plataforma do link
 * do idioma — é a única forma de atribuir.
 *
 * `padraoDoIdioma` é a plataforma do link do código daquele idioma: o link que
 * a página abre sem nenhum afiliado. EN de WhatsApp e Instagram, Cash Club e
 * Vireon (`/dfc`) são Paggins. O resto é PerfectPay.
 *
 * O EN de WhatsApp e Instagram também guarda um produto PerfectPay (usado
 * quando o código do afiliado é PPA), então esse idioma responde as duas.
 */

/** Plataforma do link padrão do idioma. */
const PADRAO = {
    // EN migrado para Paggins; os outros idiomas ficam na PerfectPay.
    whatsapp: { '*': 'perfectpay', en: 'paggins' },
    instagram: { '*': 'perfectpay', en: 'paggins' },
    tinder: { '*': 'perfectpay' },
    snapchat: { '*': 'perfectpay' },
    cashclub: { '*': 'paggins' },
    // Oferta principal e os upsells são Paggins. Essential e a oferta de saída
    // ainda abrem CenterPag, mas o código do funil vai em `aff`.
    vireon: { '*': 'paggins' },
};

/** O EN de WhatsApp/Instagram tem produto PerfectPay paralelo para afiliado PPA. */
const TEM_AS_DUAS = { whatsapp: { en: true }, instagram: { en: true } };

// Os fronts falam o idioma por extenso e em português (`idioma=ingles`,
// `idioma=espanhol`), enquanto o banco e o seed usam a sigla (`en`, `es`). Sem
// este dicionário `ingles` não casava com `en`, o idioma caía no coringa do
// funil (PerfectPay) e o código Paggins era traduzido para PPA e mandado para
// um checkout morto. Aceita as duas formas: extenso e sigla.
const IDIOMA_CURTO = {
    ingles: 'en', english: 'en', en: 'en',
    espanhol: 'es', spanish: 'es', es: 'es',
    portugues: 'pt', portuguese: 'pt', pt: 'pt',
    frances: 'fr', french: 'fr', fr: 'fr',
    italiano: 'it', italian: 'it', it: 'it',
    alemao: 'de', german: 'de', de: 'de',
};

/** Sigla do idioma, ou '' quando não reconhece. O sufixo `-iso` é descartado
 *  (as tabelas de plataforma são por idioma, não por variante de sotaque). */
function curto(v) {
    const bruto = String(v || '').trim().toLowerCase().replace(/-.*$/, '');
    return IDIOMA_CURTO[bruto] || '';
}

/** Plataforma do link que o idioma abre sozinho. '' = funil desconhecido. */
function padraoDoIdioma(funil, idioma) {
    const f = String(funil || '').trim().toLowerCase();
    const mapa = PADRAO[f];
    if (!mapa) return '';
    return mapa[curto(idioma)] || mapa['*'];
}

/**
 * Plataformas que o idioma oferece de fato.
 * @returns {{ perfectpay: boolean, paggins: boolean }}
 */
function plataformas(funil, idioma) {
    const padrao = padraoDoIdioma(funil, idioma);
    if (!padrao) return { perfectpay: false, paggins: false };
    const f = String(funil || '').trim().toLowerCase();
    const extra = TEM_AS_DUAS[f] && TEM_AS_DUAS[f][curto(idioma)];
    return {
        perfectpay: padrao === 'perfectpay' || Boolean(extra),
        paggins: padrao === 'paggins' || Boolean(extra),
    };
}

module.exports = { plataformas, padraoDoIdioma, PADRAO };
