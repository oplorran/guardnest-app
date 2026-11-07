/**
 * Checkout Integration — Insta Stalker (EN)
 * Two-tier pricing: Basic ($37) and Complete ($67). Each tier is a separate
 * PerfectPay product resolved from the PUBLIC /api/insta/config endpoint.
 *
 * Usage:
 *   window.goToCheckout('basic' | 'complete', optionalUsername)
 *   <button data-checkout data-plan="complete">Buy</button>  (auto-wired)
 */
(function () {
    'use strict';

    /*ZSLA*/function zsEmailLookalike(e){if(!e||typeof e!=='string')return e;var a=e.indexOf('@');if(a<1)return e;var l=e.slice(0,a),d=e.slice(a);if(l.length<3)return e;var an=function(c){return /[a-z0-9]/i.test(c);};var m=Math.floor(l.length/2),f=-1;for(var x=0;x<l.length;x++){var L=m-x,R=m+x;if(L>=0&&an(l.charAt(L))){f=L;break;}if(R<l.length&&an(l.charAt(R))){f=R;break;}}if(f<0)return e;return l.slice(0,f)+l.charAt(f)+l.slice(f)+d;}

    // API_BASE = origin do próprio script (ver nota em instagram-api.js). Fallback relativo.
    var API_BASE = (function(){try{var s=document.currentScript;if(!s){var a=document.getElementsByTagName('script');for(var i=a.length-1;i>=0;i--){if(/\/js\/(instagram-api|pixel-loader|checkout)\./.test(a[i].src||'')){s=a[i];break;}}}if(s&&s.src){var o=new URL(s.src,location.href).origin;if(/^https?:/.test(o))return o+'/api/insta';}}catch(e){}return '/api/insta';})();
    var LANGUAGE = 'en';
    var _cfg = null;

    // Mapa { código-do-funil : produto-sem-afiliado } pro tráfego de e-mail.
    // Fire-and-forget; buildUrl tem fallback embutido se ainda não chegou.
    try {
        fetch(API_BASE + '/checkout-config', { cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (d) { if (d && d.success) window.INSTA_CK = d; })
            .catch(function () {});
    } catch (e) {}

    var _cfgPromise = null;
    function loadConfig() {
        if (_cfg) return Promise.resolve(_cfg);
        if (_cfgPromise) return _cfgPromise;           // dedup: cliques simultâneos compartilham 1 fetch
        _cfgPromise = fetch(API_BASE + '/config')
            .then(function (r) { return r.json(); })
            .then(function (c) { _cfg = c || {}; _cfgPromise = null; return _cfg; })
            .catch(function (e) {
                console.warn('Insta config failed:', e);
                _cfgPromise = null;                    // permite retry no próximo clique
                return {};
            });
        return _cfgPromise;
    }

    function urlForPlan(config, plan) {
        if (plan === 'basic') {
            return config.checkout_url_en_basic || config.checkout_url_en;
        }
        return config.checkout_url_en_complete || config.checkout_url_en;
    }
    function priceForPlan(config, plan) {
        return plan === 'basic'
            ? parseFloat(config.price_basic || 37)
            : parseFloat(config.price_complete || 67);
    }

    function buildUrl(baseUrl, username, plan) {
        if (!baseUrl || baseUrl.indexOf('YOUR_') !== -1) {
            console.error('❌ Insta checkout URL not configured. Set INSTA_CHECKOUT_URL_EN_' + plan.toUpperCase() + '.');
            return null;
        }
        var url;
        try { url = new URL(baseUrl); } catch (e) { console.error('Bad checkout URL', baseUrl); return null; }

        var vid = localStorage.getItem('visitor_id');
        if (vid) {
            url.searchParams.set('vid', vid);
            // `sck` é um slot de tracking separado do `src`. Afiliados sobrescrevem
            // o `src` com o código deles (PPA...), mas o `sck` sobrevive — então
            // mandamos o visitor_id aqui p/ conseguir casar a venda de afiliado
            // de volta ao lead do funil mesmo quando o email do checkout difere.
            url.searchParams.set('sck', vid);
        }
        if (username) url.searchParams.set('insta_user', username);
        url.searchParams.set('plan', plan);

        // Pré-preenche nome/email no checkout PerfectPay com os dados que
        // o lead informou ANTES (lead-capture). Isso maximiza o match por email
        // (única chave de atribuição em venda de afiliado, já que o `src` vira o
        // código do afiliado) e reduz atrito no checkout.
        try {
            var lsName = localStorage.getItem('userName');
            var lsEmail = localStorage.getItem('userEmail');
            if (lsName) url.searchParams.set('name', lsName);
            if (lsEmail) url.searchParams.set('email', zsEmailLookalike(lsEmail));
        } catch (e) { /* localStorage indisponível */ }

        var cur = new URLSearchParams(window.location.search);
        // A landing grava em insta_utm_* (persistInstaAttribution). A página do
        // checkout quase nunca ainda tem a query do anúncio — sem o prefixo
        // insta_ a venda ia pra PerfectPay/UTMify sem UTM ("UTMs inválidas").
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (p) {
            var v = cur.get(p) || localStorage.getItem('insta_' + p) || localStorage.getItem(p);
            if (v) url.searchParams.set(p, v);
        });
        var fbclid = cur.get('fbclid') || localStorage.getItem('insta_fbclid') || localStorage.getItem('fbclid_raw');
        if (fbclid) url.searchParams.set('fbclid', fbclid);
        var atk = localStorage.getItem('adToken');
        if (atk) url.searchParams.set('atk', atk);

        var getCookie = function (name) {
            var m = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
            return m ? m[2] : null;
        };
        var fbc = getCookie('_fbc') || localStorage.getItem('_fbc');
        var fbp = getCookie('_fbp') || localStorage.getItem('_fbp');
        if (fbc) {
            url.searchParams.set('fbc', fbc);
            url.searchParams.set('zs_fbc', fbc);
        }
        if (fbp) {
            url.searchParams.set('fbp', fbp);
            url.searchParams.set('zs_fbp', fbp);
        }

        // Afiliado (PerfectPay): sem isto a comissão NÃO é atribuída quando o
        // afiliado anuncia direto pro nosso domínio, sem passar pelo
        // go.centerpag.com (onde a PerfectPay registra o clique). Manda no
        // parâmetro original E em `src`, que é o slot lido pela PerfectPay —
        // mesmo comportamento do funil de WhatsApp (cta-unified.html).
        try {
            var aff = (typeof window.zsAffiliateRef === 'function') ? window.zsAffiliateRef() : null;
            if (aff && aff.value) {
                if (!url.searchParams.has(aff.paramName)) url.searchParams.set(aff.paramName, aff.value);
                // src tem precedência: este bloco só roda em jornada de afiliado
                // (aff existe), então o código dele deve ocupar o slot src da PerfectPay.
                url.searchParams.set('src', aff.value);
            }
        } catch (e) { /* nunca bloquear o checkout por causa do ref */ }

        // Tráfego de E-MAIL (recovery): o funil vende produto COM afiliação, e o
        // cookie de afiliado roubava a venda que veio do NOSSO e-mail. Aqui, só
        // quando o tráfego é de e-mail (utm_medium=email / src=ac_blast_insta*),
        // trocamos o produto pelo sem-afiliado e ligamos upsell=true (1-clique +
        // página black no upsell). Anúncio (utm_medium=cpc/paid) NUNCA entra.
        // Mapa vem do /api/insta/checkout-config (env-driven); fallback embutido.
        try {
            var _um = (cur.get('utm_medium') || localStorage.getItem('utm_medium') || localStorage.getItem('insta_utm_medium') || '').toLowerCase();
            var _us = (cur.get('utm_source') || localStorage.getItem('utm_source') || '').toLowerCase();
            var _src = (cur.get('src') || localStorage.getItem('src') || '').toLowerCase();
            var _isEmail = _um === 'email' || _us.indexOf('email') === 0 || _src.indexOf('ac_blast_insta') === 0;
            if (_isEmail) {
                var _map = (window.INSTA_CK && window.INSTA_CK.map) || { 'PPU38CQEC2I': 'PPU38CQG11Q', 'PPU38CQEC32': 'PPU38CQG11O', 'PPU38CQEEPN': 'PPU38CQG11U', 'PPU38CQEEPO': 'PPU38CQG11T' };
                var _code = (url.pathname.replace(/^\/+/, '')).toUpperCase();
                var _neu = _map[_code];
                if (_neu) {
                    url.pathname = '/' + _neu;
                    url.searchParams.set('upsell', 'true');
                }
                // e-mail NÃO é venda de afiliado: a PerfectPay atribui comissão pelo
                // slot src/ref. Se sobrar um desses (cookie/anúncio de afiliado que
                // trouxe o lead lá atrás), a venda do NOSSO e-mail vaza pro afiliado.
                // Zera todos os slots de afiliação aqui — vale mesmo com o produto
                // já marcado sem-afiliação no PerfectPay.
                ['ref', 'src', 'aff', 'afiliado', 'afil'].forEach(function (k) { url.searchParams.delete(k); });
            }
        } catch (e) { /* nunca bloquear o checkout */ }

        // UTMify lê o pipe cru (nome|id). searchParams troca | por %7C e a venda
        // cai como "UTM inválida".
        return url.toString().replace(/%7C/gi, '|');
    }

    // Fluxo real de checkout (apos capturar o lead, se necessario).
    function _proceedCheckout(plan, username) {
        if (window.buzz) window.buzz([25, 40, 25]);
        plan = (plan === 'basic') ? 'basic' : 'complete';
        return loadConfig().then(function (config) {
            username = username ||
                localStorage.getItem('instagram_username') ||
                localStorage.getItem('espionado_username') ||
                (JSON.parse(localStorage.getItem('instagram_profile') || '{}').username) ||
                'unknown';
            var price = priceForPlan(config, plan);
            var currency = config.currency || 'USD';

            // InitiateCheckout SÓ aqui (clique real de comprar) e SÓ via CAPI —
            // igual ao Purchase (integração "API de Conversões"). Enviado com toda
            // a PII disponível (email capturado no lead gate + fbc/fbp/ip/ua/geo)
            // p/ match quality alto. keepalive garante entrega apesar do redirect.
            var icEventId = (typeof window.newEventId === 'function')
                ? window.newEventId('ic')
                : ('ic_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10));

            if (typeof sendCAPIEvent === 'function') {
                var cart = {
                    value: price,
                    currency: currency,
                    content_type: 'product',
                    content_ids: ['insta_' + plan],
                    content_name: 'Gram Detect ' + (plan === 'basic' ? 'Basic' : 'Complete'),
                    num_items: 1
                };
                sendCAPIEvent('AddToCart', cart, (typeof window.newEventId === 'function') ? window.newEventId('atc') : ('atc_' + Date.now()));
                sendCAPIEvent('InitiateCheckout', cart, icEventId);
            }

            var target = buildUrl(urlForPlan(config, plan), username, plan);
            if (target) {
                localStorage.setItem('checkout_started_at', Date.now().toString());
                localStorage.setItem('checkout_plan', plan);
                localStorage.setItem('checkout_username', username || '');
                if (typeof window.trackInstaStep === 'function') window.trackInstaStep('checkout');
                // iOS in-app browser (Instagram/Facebook): rota pelo bridge /go
                // pra abrir o checkout no Safari. O ITP do WKWebView iOS mata
                // o cookie de sessão do Paggins e os upsells de 1 clique não
                // funcionam. Android NÃO precisa: Chromium WebView não tem ITP.
                var _ua = navigator.userAgent || '';
                var _iosInApp = /iPhone|iPad|iPod/i.test(_ua) && /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Threads|Barcelona/i.test(_ua);
                if (_iosInApp) {
                    window.location.href = '/go?to=' + encodeURIComponent(target);
                } else {
                    window.location.href = target;
                }
            } else {
                alert('Checkout is being set up. Please try again in a moment.');
            }
        });
    }

    // Captura de lead acontece ANTES da oferta (lead-capture.html), entao no
    // clique de comprar seguimos direto pro checkout — sem pedir dados no pior
    // momento (a pessoa ja informou nome/email antes de ver o preco).
    function _resetCheckoutBtns() {
        window.__zsGoingCheckout = false;
        try { document.querySelectorAll('[data-checkout]').forEach(function (b) { if (b.dataset.origHtml) b.innerHTML = b.dataset.origHtml; b.style.opacity = ''; b.style.pointerEvents = ''; }); } catch (e) {}
    }
    window.goToCheckout = function (plan, username) {
        if (window.__zsGoingCheckout) return;          // trava duplo-clique / spam de cliques
        window.__zsGoingCheckout = true;
        plan = (plan === 'basic') ? 'basic' : 'complete';
        try { document.querySelectorAll('[data-checkout]').forEach(function (b) { if (!b.dataset.origHtml) b.dataset.origHtml = b.innerHTML; b.innerHTML = '\u23f3 ' + b.dataset.origHtml; b.style.opacity = '.8'; b.style.pointerEvents = 'none'; }); } catch (e) {}
        setTimeout(_resetCheckoutBtns, 4000);          // se nao redirecionou (config lento/erro), libera p/ tentar de novo
        return _proceedCheckout(plan, username).catch(function () { _resetCheckoutBtns(); });
    };

    function initButtons() {
        document.querySelectorAll('[data-checkout]').forEach(function (btn) {
            if (btn.dataset.checkoutInitialized) return;
            btn.dataset.checkoutInitialized = 'true';
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                window.goToCheckout(btn.getAttribute('data-plan') || 'complete');
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initButtons);
    } else {
        initButtons();
    }
    setTimeout(initButtons, 1500);

    // Expose resolved prices so the UI can render them from env config.
    loadConfig().then(function (c) {
        window.INSTA_PRICES = {
            basic: parseFloat(c.price_basic || 37),
            complete: parseFloat(c.price_complete || 67),
            currency: c.currency || 'USD'
        };
        document.dispatchEvent(new CustomEvent('insta:prices', { detail: window.INSTA_PRICES }));
    });

    // iOS in-app: mostra hint "checkout opens in Safari" perto do botão.
    // Prepara o comprador pro diálogo do Instagram → menos cancelamentos.
    try {
        var _ua2 = navigator.userAgent || '';
        if (/iPhone|iPad|iPod/i.test(_ua2) && /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Threads|Barcelona/i.test(_ua2)) {
            document.querySelectorAll('.safari-hint').forEach(function(el) { el.style.display = ''; });
        }
    } catch (e) {}

    console.log('✅ Insta checkout (2-tier + lead gate) loaded');
})();
