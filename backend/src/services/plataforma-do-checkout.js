'use strict';

/**
 * plataforma-do-checkout
 * ======================
 *
 * Qual parâmetro o código de afiliado usa é decidido pelo LINK DO CHECKOUT, não
 * por cadastro nem por escolha de painel:
 *
 *   checkout em paggins.com / api.paggins.com ....... `?aff=CODE`
 *   checkout em centerpag.com / perfectpay.com.br ... `?ref=CODE&src=CODE`
 *   qualquer outro host (link interno) .............. sem parâmetro
 *
 * A Paggins só lê `aff`, a PerfectPay só lê `ref`/`src`. Mandar um no outro é o
 * mesmo que não mandar nada.
 *
 * `plataforma` devolve a plataforma do link (`paggins`, `perfectpay` ou ''), e
 * é por ela que o código do afiliado é traduzido: código da Paggins não existe
 * na PerfectPay e vice-versa, o checkout da outra não credita.
 *
 * Na PerfectPay, `src` é o slot de atribuição dela: deixar ali um slug de
 * campanha e só trocar o `ref` divide a atribuição. Por isso `aplicar` escreve
 * `ref` e `src` com o MESMO código. Exceção: na URL de um upsell, `src` já
 * preenchido com código de afiliado é preservado (ali ele identifica o
 * afiliado da cadeia); quando é só slug do funil, é reescrito — o upsell do
 * produtor passa a pagar o afiliado.
 */

const PAGGINS = /(^|\.)(paggins\.com|api\.paggins\.com)$/i;
const PERFECTPAY = /(^|\.)(centerpag\.com|perfectpay\.com\.br)$/i;
const PARAMS_JA_POSTOS = ['aff', 'afiliado', 'afil', 'ref', 'src'];
const RE_CODIGO_PP = /^PPA[0-9A-Z]{3,}$/i;

/** Plataforma dona do link: 'paggins', 'perfectpay' ou '' (link não é checkout). */
function plataforma(url) {
    let h = '';
    try { h = new URL(String(url || '')).hostname.replace(/^www\./i, ''); } catch (_e) { return ''; }
    if (PAGGINS.test(h)) return 'paggins';
    if (PERFECTPAY.test(h)) return 'perfectpay';
    return '';
}

/** `true` quando o link é de um checkout de processador (recebe código). */
function aceitaCodigo(url) {
    return plataforma(url) !== '';
}

/**
 * Parâmetros que a plataforma do link usa. Lista vazia = link que não recebe.
 * @param {string} url
 * @returns {string[]}
 */
function parametrosDe(url) {
    const p = plataforma(url);
    if (p === 'paggins') return ['aff'];
    if (p === 'perfectpay') return ['ref', 'src'];
    return [];
}

/** O link já traz algum código de afiliado posto? */
function jaTemCodigo(url) {
    try {
        const u = new URL(String(url || ''));
        return PARAMS_JA_POSTOS.some((k) => u.searchParams.has(k));
    } catch (_e) {
        return false;
    }
}

/**
 * Aplica o código no link, nos parâmetros da plataforma dele.
 *
 * @param {string} url     link final do checkout (já com UTM/prefill)
 * @param {string} codigo  código do afiliado, já traduzido para a plataforma
 * @param {boolean} [deUpsell] URL de upsell preserva `src` que já é código
 */
function aplicar(url, codigo, deUpsell) {
    const alvo = String(url || '');
    const cod = String(codigo || '').trim();
    if (!cod || !aceitaCodigo(alvo)) return alvo;
    try {
        const u = new URL(alvo);
        if (plataforma(alvo) === 'paggins') {
            if (!u.searchParams.has('aff')) u.searchParams.set('aff', cod);
            return u.toString();
        }
        const src = u.searchParams.get('src') || '';
        const srcEhCodigo = RE_CODIGO_PP.test(src);
        // Código de outro afiliado já posto: não disputa, respeita.
        const ref = u.searchParams.get('ref') || '';
        if (ref && ref !== cod && srcEhCodigo) return u.toString();
        if (deUpsell && srcEhCodigo) {
            u.searchParams.set('ref', cod);
            return u.toString();
        }
        u.searchParams.set('ref', cod);
        u.searchParams.set('src', cod);
        return u.toString();
    } catch (_e) {
        return alvo;
    }
}

module.exports = {
    plataforma, aceitaCodigo, parametrosDe, aplicar, jaTemCodigo, PARAMS_JA_POSTOS,
};
