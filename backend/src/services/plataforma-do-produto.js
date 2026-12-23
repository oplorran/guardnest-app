'use strict';

/**
 * plataforma-do-produto
 * =====================
 *
 * Diz qual plataforma de checkout um PRODUTO usa, para o painel montar o link
 * com o parâmetro e o código certos.
 *
 * O link de divulgação é página de funil + código do afiliado, e o parâmetro
 * depende do checkout daquele funil: `?aff=` na Paggins, `?ref=`+`?src=` na
 * PerfectPay. Pôr o parâmetro da outra plataforma é o mesmo que não pôr nada, e
 * pôr o CÓDIGO da outra também: cada conta só credita o próprio.
 *
 * A decisão sai da mesma tabela que o checkout usa (`links-do-funil`), nunca de
 * palpite: canal e idioma são lidos da URL do funil e a plataforma vem de
 * `padraoDoIdioma`. `checkout_uuid` em formato de UUID é checkout Paggins
 * direto.
 */

const links = require('./links-do-funil');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canal e idioma a partir da URL do funil. `null` quando não identifica. */
function canalDaUrl(url) {
    let u;
    try { u = new URL(String(url || '')); } catch (_e) { return null; }
    const caminho = u.pathname;
    const host = u.hostname.toLowerCase();

    // Funis Next exportados: o caminho já diz o produto.
    if (/\/csc(\/|$)/.test(caminho) || /(^|\.)cashclub\./.test(host)) {
        return { canal: 'cashclub', idioma: 'en' };
    }
    if (/\/dfc(\/|$)/.test(caminho) || /(^|\.)vireon/.test(host)) {
        return { canal: 'vireon', idioma: 'en' };
    }

    // Réplica do /aff: /aff/<canal>/<idioma>/...
    // O idioma vem por sigla na URL, mas aceita o nome por extenso também — o
    // `links-do-funil` normaliza os dois. Por isso o grupo não é limitado a 2
    // letras: `/aff/whatsapp/ingles/` tem de valer o mesmo que `.../en/`.
    const m = /\/aff\/([^/]+)\/([a-z]{2,12}(?:-iso)?)(?:\/|$)/.exec(caminho);
    if (m) {
        const canal = (m[1] === 'insta-stalker' || m[1] === 'lovetrack-gram') ? 'instagram'
            : m[1] === 'tinder-spy' ? 'tinder'
                : m[1] === 'snap-stalker' ? 'snapchat'
                    : (m[1] === 'whatsapp' || m[1] === 'lovetrack-zap') ? 'whatsapp'
                        : m[1] === 'lovetrack' ? 'lovetrack' : '';
        if (canal) return { canal, idioma: m[2].toLowerCase() };
    }
    return null;
}

/**
 * Plataforma do checkout do produto: `'paggins'`, `'perfectpay'` ou `''`
 * (produto sem funil reconhecível — o painel avisa em vez de montar link torto).
 *
 * @param {{ funil?: string, checkout_uuid?: string }} produto
 */
function plataforma(produto) {
    const p = produto || {};
    const uuid = String(p.checkout_uuid || '').trim();
    if (UUID.test(uuid)) return 'paggins';

    const alvo = canalDaUrl(p.funil);
    if (!alvo) return '';
    return links.padraoDoIdioma(alvo.canal, alvo.idioma) || '';
}

/** Parâmetros que o link do produto recebe: `['aff']` ou `['ref','src']`. */
function parametros(produto) {
    const p = plataforma(produto);
    if (p === 'paggins') return ['aff'];
    if (p === 'perfectpay') return ['ref', 'src'];
    return [];
}

module.exports = { plataforma, parametros, canalDaUrl };
