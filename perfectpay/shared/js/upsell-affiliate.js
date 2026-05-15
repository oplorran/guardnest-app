/**
 * Upsell Affiliate Passthrough
 *
 * Garante que o parâmetro de afiliado (PerfectPay/Centerpag = ?ref=AFID)
 * seja propagado para os links de checkout dos upsells. Sem isso a comissão
 * fica apenas no front e os afiliados perdem dinheiro nas vendas de OTO.
 *
 * Como funciona:
 *  1. Captura o afiliado de:
 *     a) Query string atual (?ref=, ?src=, ?aff=, ?afiliado=, ?afil=)
 *     b) localStorage (gravado pelo tracking-utils do front)
 *     c) Cookie (fallback p/ o caso de o localStorage estar vazio)
 *  2. Persiste o valor em todas as fontes acima para os próximos upsells.
 *  3. Reescreve TODOS os links que apontam para go.centerpag.com /
 *     pay.perfectpay.com.br adicionando o parâmetro de afiliado.
 *  4. Reaplica a reescrita em qualquer clique para cobrir links criados
 *     dinamicamente (ex.: troca em modo cliente vs gerente).
 *  5. Reage a mudanças do DOM (MutationObserver) para cobrir injeções
 *     posteriores.
 *
 * Idempotente: se o link já tem ?ref= não é sobrescrito.
 */
(function () {
    'use strict';

    var STORAGE_KEYS = {
        VALUE: 'affiliateRef',
        NAME: 'affiliateRefName',
        LEGACY: 'pp_ref'
    };
    var COOKIE_NAME = 'aff_ref';
    var ACCEPTED_PARAMS = ['ref', 'src', 'aff', 'afiliado', 'afil'];
    var TARGET_HOSTS = [
        'go.centerpag.com',
        'centerpag.com',
        'pay.perfectpay.com.br',
        'go.perfectpay.com.br'
    ];

    function readCookie(name) {
        try {
            var match = document.cookie.match(
                new RegExp('(?:^|; )' + name + '=([^;]*)')
            );
            return match ? decodeURIComponent(match[1]) : null;
        } catch (_e) { return null; }
    }

    function writeCookie(name, value, days) {
        try {
            var expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
            document.cookie =
                name + '=' + encodeURIComponent(value) +
                '; expires=' + expires +
                '; path=/; SameSite=Lax';
        } catch (_e) { /* noop */ }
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

    function getFromStorage() {
        try {
            var value =
                localStorage.getItem(STORAGE_KEYS.VALUE) ||
                localStorage.getItem(STORAGE_KEYS.LEGACY);
            if (!value) return null;
            var name = localStorage.getItem(STORAGE_KEYS.NAME) || 'ref';
            return { value: value, paramName: name };
        } catch (_e) { return null; }
    }

    function getFromCookie() {
        var raw = readCookie(COOKIE_NAME);
        if (!raw) return null;
        // Cookie format: "<paramName>:<value>" or just "<value>"
        var parts = raw.split(':');
        if (parts.length === 2) {
            return { value: parts[1], paramName: parts[0] };
        }
        return { value: raw, paramName: 'ref' };
    }

    function persist(ref) {
        if (!ref || !ref.value) return;
        try {
            localStorage.setItem(STORAGE_KEYS.VALUE, ref.value);
            localStorage.setItem(STORAGE_KEYS.LEGACY, ref.value);
            localStorage.setItem(STORAGE_KEYS.NAME, ref.paramName || 'ref');
        } catch (_e) { /* noop */ }
        writeCookie(COOKIE_NAME, (ref.paramName || 'ref') + ':' + ref.value, 60);
    }

    function resolveRef() {
        return getFromUrl() || getFromStorage() || getFromCookie();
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
            var paramName = ref.paramName || 'ref';
            var alreadyHasParam = false;
            for (var i = 0; i < ACCEPTED_PARAMS.length; i++) {
                var p = ACCEPTED_PARAMS[i];
                var rx = new RegExp('[?&]' + p + '=', 'i');
                if (rx.test(url)) { alreadyHasParam = true; break; }
            }
            if (alreadyHasParam) return url;
            var sep = url.indexOf('?') === -1 ? '?' : '&';
            return url + sep + paramName + '=' + encodeURIComponent(ref.value);
        } catch (_e) { return url; }
    }

    var lastSignature = '';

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
        lastSignature = signature;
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
                    'to centerpag.com / perfectpay links'
                );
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
