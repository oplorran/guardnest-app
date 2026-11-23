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

    // Só o /aff replica os funis (backend/public/aff/...). É lá que mora o
    // tráfego de afiliado, cujo código pode ser de outra plataforma e precisa
    // ser traduzido. Fora do /aff o funil é o do produtor: o código vai cru e
    // o gateway é o do painel, como sempre foi.
    function _urlAfiliado() {
        return String(location.pathname || '').indexOf('/aff/') === 0;
    }

    var _cfgPromise = null;
    function loadConfig() {
        if (_cfg) return Promise.resolve(_cfg);
        if (_cfgPromise) return _cfgPromise;           // dedup: cliques simultâneos compartilham 1 fetch
        var _q = '';
        if (_urlAfiliado()) {
            try {
                var _p = new URLSearchParams(location.search);
                var _ks = ['aff', 'afiliado', 'afil', 'ref', 'src'];
                for (var _i = 0; _i < _ks.length; _i++) { if (_p.get(_ks[_i])) { _q = '?aff=' + encodeURIComponent(_p.get(_ks[_i])); break; } }
                if (!_q) {
                    var _r = sessionStorage.getItem('aff_ref_session');
                    if (_r) { var _j = JSON.parse(_r); if (_j && _j.value) _q = '?aff=' + encodeURIComponent(_j.value); }
                }
            } catch (e) {}
        }
        _cfgPromise = fetch(API_BASE + '/config' + _q)
            .then(function (r) { return r.json(); })
            .then(function (c) { _cfg = c || {}; _cfgPromise = null; return _cfg; })
            .catch(function (e) {
                console.warn('Insta config failed:', e);
                _cfgPromise = null;                    // permite retry no próximo clique
                return {};
            });
        return _cfgPromise;
    }

    /**
     * Link do plano. Quem manda é o LINK, não o painel: o checkout é o que o
     * código/URL define, e a plataforma dele (host) decide o parâmetro e a
     * tradução do código do afiliado.
     *
     * Só quando o idioma NÃO tem link da plataforma do código do afiliado é que
     * o gateway cai para a outra plataforma — porque aí o código dele não
     * creditaria de jeito nenhum. É o único caso em que o link é trocado.
     */
    function urlForPlan(config, plan) {
        var sufixo = plan === 'basic' ? '_basic' : '_complete';
        var _codigo = _codigoDaJornada();
        var _plat = _plataformaDoCodigo(_codigo);
        var _urlPadrao = config['checkout_url_' + LANGUAGE + sufixo] || config['checkout_url_' + LANGUAGE] || config['checkout_url_en' + sufixo] || config.checkout_url_en;
        // Só no /aff o código do afiliado pode trocar o gateway (fora dele o
        // funil é do produtor e o checkout tem de ser o que já era).
        if (_urlAfiliado() && _plat) {
            var _outro = _plat === 'paggins' ? 'pp_checkout_url_' : 'checkout_url_';
            var _urlPlat = config[_outro + LANGUAGE + sufixo] || config[_outro + LANGUAGE];
            var _padraoEhDaPlataforma = _plataformaDoLink(_urlPadrao) === _plat;
            if (!_padraoEhDaPlataforma && _urlPlat) return _urlPlat;
        }
        return _urlPadrao;
    }

    /** Plataforma do host de um link. '' = não é checkout de processador. */
    function _plataformaDoLink(url) {
        try {
            var h = new URL(url, location.origin).hostname;
            if (/(^|\.)(paggins\.com|api\.paggins\.com)$/i.test(h)) return 'paggins';
            if (/(^|\.)(centerpag\.com|perfectpay\.com\.br)$/i.test(h)) return 'perfectpay';
        } catch (e) {}
        return '';
    }

    /** Plataforma dona do formato do código do afiliado. '' = não identifica. */
    function _plataformaDoCodigo(codigo) {
        var c = String(codigo || '').trim().toUpperCase();
        if (/^PPA[0-9A-Z]{3,}$/.test(c)) return 'perfectpay';
        if (/^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/.test(c)) return 'paggins';
        return '';
    }

    /** Código do afiliado da jornada, se houver. */
    function _codigoDaJornada() {
        try {
            if (typeof window.zsAffiliateRef === 'function') {
                var r = window.zsAffiliateRef();
                if (r && r.value) return r.value;
            }
        } catch (e) {}
        try {
            var p = new URLSearchParams(location.search);
            var ks = ['aff', 'afiliado', 'afil', 'ref', 'src'];
            for (var i = 0; i < ks.length; i++) { if (p.get(ks[i])) return p.get(ks[i]); }
            var s = sessionStorage.getItem('aff_ref_session');
            if (s) { var j = JSON.parse(s); if (j && j.value) return j.value; }
        } catch (e) {}
        return '';
    }

    function priceForPlan(config, plan) {
        return plan === 'basic'
            ? parseFloat(config.price_basic_pt || config.price_basic || 47)
            : parseFloat(config.price_complete_pt || config.price_complete || 97);
    }

    function buildUrl(baseUrl, username, plan, config) {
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

        // Código do afiliado. Quem decide o parâmetro é o HOST do link final:
        // Paggins lê `aff`, PerfectPay lê `ref`+`src`. Código de plataforma
        // diferente da do host é traduzido pelo servidor — no /aff o config já
        // traz o código traduzido para o gateway do link (`aff_<idioma>`).
        try {
            var _codigo = (_urlAfiliado() && config && config['aff_' + LANGUAGE]) || _codigoDaJornada();
            if (_codigo) {
                if (_plataformaDoLink(url.toString()) === 'paggins') {
                    if (!url.searchParams.has('aff')) url.searchParams.set('aff', _codigo);
                } else {
                    // `src` é o slot de atribuição da PerfectPay: um valor velho
                    // ali divide a atribuição. Sobrescreve ref e src.
                    var _src = url.searchParams.get('src') || '';
                    if (!(/^PPA[0-9A-Z]{3,}$/i.test(_src)) || !url.searchParams.get('ref')) {
                        url.searchParams.set('ref', _codigo);
                        url.searchParams.set('src', _codigo);
                    }
                }
            }
        } catch (e) { /* nunca bloquear o checkout por causa do ref */ }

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
            var currency = 'BRL';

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

            var target = buildUrl(urlForPlan(config, plan), username, plan, config);
            if (target) {
                localStorage.setItem('checkout_started_at', Date.now().toString());
                localStorage.setItem('checkout_plan', plan);
                localStorage.setItem('checkout_username', username || '');
                // Tracking: marcou etapa de checkout (clicou comprar -> PerfectPay).
                if (typeof window.trackInstaStep === 'function') window.trackInstaStep('checkout');
                window.location.href = target;
            } else {
                alert('O checkout está sendo preparado. Tente novamente em instantes.');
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
            basic: parseFloat(c.price_basic_pt || c.price_basic || 47),
            complete: parseFloat(c.price_complete_pt || c.price_complete || 97),
            currency: 'BRL'
        };
        document.dispatchEvent(new CustomEvent('insta:prices', { detail: window.INSTA_PRICES }));
    });

    console.log('✅ Insta checkout (2-tier + lead gate) loaded');
})();
