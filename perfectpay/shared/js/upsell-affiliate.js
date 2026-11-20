/**
 * Upsell Affiliate Passthrough
 *
 * Garante que o parâmetro de afiliado (PerfectPay/Centerpag = ?ref=AFID,
 * Paggins = ?aff=AFID) seja propagado para os links de checkout dos
 * upsells, SEM contaminar vendas do produtor que vêm sem ref.
 *
 * Fontes consideradas (somente "mesma jornada de compra"):
 *   1. Query string da URL atual (?ref=, ?src=, ?aff=, ?afiliado=, ?afil=)
 *   2. sessionStorage (gravado pelo tracking-utils na landing — vivo
 *      apenas enquanto a aba estiver aberta).
 *
 * NÃO usamos localStorage nem cookies persistentes propositalmente:
 *   - Vendas do produtor (sem ref na URL) NUNCA recebem ref antigo de
 *     uma jornada anterior do mesmo browser.
 *   - sessionStorage zera ao fechar a aba → impossível contaminar
 *     futuras compras.
 *
 * Comportamento:
 *   - Se houver ref na sessão atual → reescreve todos os <a href> que
 *     apontam para centerpag.com / perfectpay.com.br adicionando &ref=.
 *   - Se NÃO houver ref → não faz absolutamente nada. Os links seguem
 *     intactos e a venda é atribuída ao produtor pelos pixels e UTMs
 *     normais da PerfectPay.
 *
 * Idempotente: se o link já tem qualquer dos parâmetros aceitos, não
 * sobrescreve.
 */
(function () {
    'use strict';

    var SESSION_KEY = 'aff_ref_session';
    var ACCEPTED_PARAMS = ['ref', 'src', 'aff', 'afiliado', 'afil'];
    var TARGET_HOSTS = [
        'go.centerpag.com',
        'centerpag.com',
        'pay.perfectpay.com.br',
        'go.perfectpay.com.br',
        'www.paggins.com',
        'checkout.paggins.com',
        'paggins.com',
        // api.paggins.com serve os links de upsell (offers/.../accept). Ficava
        // fora e todo 1-click saía sem código, perdendo a comissão dos upsells.
        'api.paggins.com'
    ];

    // Hosts da Paggins usam o parâmetro 'aff' em vez de 'ref'/'src'.
    var PAGGINS_HOSTS = ['paggins.com'];
    function isPagginsUrl(url) {
        var lower = (url || '').toLowerCase();
        for (var i = 0; i < PAGGINS_HOSTS.length; i++) {
            if (lower.indexOf(PAGGINS_HOSTS[i]) !== -1) return true;
        }
        return false;
    }

    function getFromUrl() {
        try {
            var params = new URLSearchParams(window.location.search);
            for (var i = 0; i < ACCEPTED_PARAMS.length; i++) {
                var key = ACCEPTED_PARAMS[i];
                var value = params.get(key);
                if (value) return { value: value, paramName: key };
            }
        } catch (_e) { /* noop */ }
        return null;
    }

    function getFromSession() {
        try {
            var raw = sessionStorage.getItem(SESSION_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.value) return null;
            return { value: parsed.value, paramName: parsed.paramName || 'ref' };
        } catch (_e) { return null; }
    }

    function persist(ref) {
        if (!ref || !ref.value) return;
        try {
            sessionStorage.setItem(SESSION_KEY, JSON.stringify({
                value: ref.value,
                paramName: ref.paramName || 'ref'
            }));
        } catch (_e) { /* noop */ }
    }

    function resolveRef() {
        return getFromUrl() || getFromSession();
    }

    function isCheckoutLink(href) {
        if (!href || typeof href !== 'string') return false;
        var lower = href.toLowerCase();
        for (var i = 0; i < TARGET_HOSTS.length; i++) {
            if (lower.indexOf(TARGET_HOSTS[i]) !== -1) return true;
        }
        return false;
    }

    function appendAffiliateToUrl(url, ref) {
        if (!ref || !ref.value) return url;
        try {
            // Paggins usa exclusivamente o parâmetro 'aff'; PerfectPay usa ref/src.
            // O paramName de origem é ignorado: vale o host de DESTINO. Sem isso
            // um afiliado chegado por ?aff= ia pro PerfectPay com 'aff', que a
            // PerfectPay não lê.
            var usePaggins = isPagginsUrl(url);
            var paramName = usePaggins ? 'aff' : 'ref';
            for (var i = 0; i < ACCEPTED_PARAMS.length; i++) {
                var rx = new RegExp('[?&]' + ACCEPTED_PARAMS[i] + '=', 'i');
                if (rx.test(url)) return url;
            }
            var sep = url.indexOf('?') === -1 ? '?' : '&';
            var out = url + sep + paramName + '=' + encodeURIComponent(ref.value);
            if (!usePaggins) out += '&src=' + encodeURIComponent(ref.value);
            return out;
        } catch (_e) { return url; }
    }

    function rewriteAllLinks(ref) {
        if (!ref || !ref.value) return;
        var signature = (ref.paramName || 'ref') + '=' + ref.value;
        var anchors = document.querySelectorAll('a[href]');
        for (var i = 0; i < anchors.length; i++) {
            var a = anchors[i];
            var href = a.getAttribute('href');
            if (!isCheckoutLink(href)) continue;
            if (a.getAttribute('data-aff-applied') === signature) continue;
            var newHref = appendAffiliateToUrl(href, ref);
            if (newHref !== href) a.setAttribute('href', newHref);
            a.setAttribute('data-aff-applied', signature);
        }
    }

    function handleClickFallback(event) {
        var target = event.target;
        while (target && target !== document.body) {
            if (target.tagName === 'A') break;
            target = target.parentNode;
        }
        if (!target || target.tagName !== 'A') return;
        var href = target.getAttribute('href');
        if (!isCheckoutLink(href)) return;
        var ref = resolveRef();
        if (!ref) return;
        var newHref = appendAffiliateToUrl(href, ref);
        if (newHref !== href) target.setAttribute('href', newHref);
    }

    function setupObserver(ref) {
        if (!('MutationObserver' in window)) return;
        var observer = new MutationObserver(function () {
            rewriteAllLinks(ref);
        });
        observer.observe(document.body || document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['href']
        });
    }

    function init() {
        var ref = resolveRef();
        if (ref) {
            persist(ref);
            rewriteAllLinks(ref);
            setupObserver(ref);
            try {
                console.log(
                    '[UpsellAffiliate] propagating',
                    ref.paramName + '=' + ref.value,
                    '→ centerpag.com / perfectpay / paggins links'
                );
            } catch (_e) { /* noop */ }
        } else {
            try {
                console.log('[UpsellAffiliate] no affiliate ref in this session — links untouched (producer attribution)');
            } catch (_e) { /* noop */ }
        }
        document.addEventListener('click', handleClickFallback, true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
