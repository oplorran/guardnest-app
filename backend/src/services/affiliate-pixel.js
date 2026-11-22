'use strict';

/**
 * affiliate-pixel — pixel GRAM ANTIGO por idioma, só nos hosts de afiliado.
 * ==========================================================================
 *
 * Contexto: o commit que unificou TODOS os funis no pixel 1419 fez o tryfidelo
 * (funil de AFILIADO) passar a disparar o pixel do PRODUTOR. Os afiliados usam
 * os pixels GRAM legado por idioma, que pararam de marcar.
 *
 * Este módulo devolve o pixel legado por idioma SÓ quando o host é de afiliado
 * (tryfidelo). Em qualquer outro host (zapstalker/produtor, gestor, etc.) não
 * faz nada — a resolução do produtor (gestor-domains / cloak-pixel-pool / env)
 * segue idêntica. Gated por host = produtor nunca é tocado.
 *
 * IDs são públicos (vão no navegador). TOKENS do CAPI vêm só de env
 * (INSTA_AFF_PIXEL_TOKEN_<LANG>), nunca hardcoded. Sem token, o navegador marca
 * mesmo assim (fbq não precisa de token); o CAPI daquele pixel só dispara quando
 * o token estiver setado no Render.
 */

// Pixels GRAM legado por idioma (confirmados pelo Pablo). Overridáveis por env.
const LEGACY_IDS = {
    en: process.env.INSTA_AFF_PIXEL_ID_EN || '1511221260183373',
    es: process.env.INSTA_AFF_PIXEL_ID_ES || '992392907152672',
    pt: process.env.INSTA_AFF_PIXEL_ID_PT || '894907326565104',
    fr: process.env.INSTA_AFF_PIXEL_ID_FR || '1782030366444441',
    it: process.env.INSTA_AFF_PIXEL_ID_IT || '4663056003978130',
    de: process.env.INSTA_AFF_PIXEL_ID_DE || '1523959606196468',
};

// Hosts de afiliado (default tryfidelo + www). Overridável por env (CSV).
const AFF_HOSTS = String(process.env.INSTA_AFFILIATE_HOSTS || 'tryfidelo.pro,www.tryfidelo.pro')
    .split(',').map(h => normHost(h)).filter(Boolean);

function normHost(h) {
    return String(h || '').toLowerCase().trim()
        .replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0].replace(/^www\./, '');
}

function isAffiliateHost(host) {
    const h = normHost(host);
    // Domínio de marca trocou de TLD; o afiliado antigo ainda aponta pro .com.
    return !!h && (AFF_HOSTS.includes(h)
        || AFF_HOSTS.includes(h.replace(/\.com$/, '.pro'))
        || AFF_HOSTS.includes(h.replace(/\.pro$/, '.com')));
}

// { id, token } do pixel legado do idioma. token pode vir vazio (só navegador).
function affiliatePixel(lang) {
    const l = /^[a-z]{2}$/.test(String(lang || '').toLowerCase()) ? String(lang).toLowerCase() : 'en';
    const id = LEGACY_IDS[l] || LEGACY_IDS.en;
    // Token do CAPI, em ordem: env dedicada do afiliado > INSTA_PIXEL_TOKEN_<LANG>
    // (confirmado por teste na Meta que esses guardam o token do pixel ANTIGO) >
    // dedicada EN. Sem token, o navegador marca mesmo assim (fbq dispensa token).
    const token = process.env['INSTA_AFF_PIXEL_TOKEN_' + l.toUpperCase()]
        || process.env['INSTA_PIXEL_TOKEN_' + l.toUpperCase()]
        || process.env.INSTA_AFF_PIXEL_TOKEN_EN
        || '';
    return { id, token };
}

module.exports = { isAffiliateHost, affiliatePixel, normHost, LEGACY_IDS, AFF_HOSTS };
