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
 * a página abre sem nenhum afiliado. Só o EN de WhatsApp e Instagram é Paggins;
 * Cash Club é Paggins de ponta a ponta; todo o resto é PerfectPay.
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
    vireon: { '*': 'perfectpay' },
};

/** O EN de WhatsApp/Instagram tem produto PerfectPay paralelo para afiliado PPA. */
const TEM_AS_DUAS = { whatsapp: { en: true }, instagram: { en: true } };

function curto(v) {
    return String(v || '').trim().toLowerCase().replace(/-.*$/, '');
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
