/**
 * Meta CAPI Loader - Insta Stalker (STEALTH: server-side only, sem Pixel de browser)
 *
 * Por que não carrega mais o Pixel de browser (fbevents.js/fbq):
 *  - O Pixel de browser dispara a partir do público liberado pelo cloaking
 *    (mobile, fora do BR) e entrega pro Meta o event_source_url = URL real
 *    cloakada + a categoria do evento. Isso queimava a URL do funil.
 *  - Agora tudo vai SÓ por CAPI (server-side), com event_source_url NEUTRO e
 *    categorias genéricas. O backend injeta IP + user-agent + geo + PII, então
 *    a otimização/atribuição se mantém.
 *  - fbc/fbp (match do clique) são derivados do fbclid / gerados aqui, já que
 *    sem o Pixel de browser os cookies _fbc/_fbp não seriam criados.
 */

(function() {
    'use strict';

    const API_BASE = '/api/insta';
    const LANGUAGE = 'de';

    // URL neutra por idioma para o event_source_url — NUNCA manda o caminho black.
    const NEUTRAL_SRC = {
        en: 'https://go.zappdetect.com/ingles/',
        es: 'https://go.zappdetect.com/espanhol/',
        pt: 'https://go.zappdetect.com/portugues/',
        fr: 'https://go.zappdetect.com/frances/',
        it: 'https://go.zappdetect.com/italiano/',
        de: 'https://go.zappdetect.com/alemao/'
    };
    const SAFE_SOURCE_URL = NEUTRAL_SRC[LANGUAGE] || NEUTRAL_SRC.en;

    function getCookie(name) {
        const m = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return m ? m[2] : null;
    }
    function setCookie(name, value, days) {
        try {
            const d = new Date();
            d.setTime(d.getTime() + (days || 90) * 86400000);
            document.cookie = name + '=' + value + ';expires=' + d.toUTCString() + ';path=/;SameSite=Lax';
        } catch (e) {}
    }
    function ls(k) { try { return localStorage.getItem(k) || null; } catch (e) { return null; } }

    // Bootstrap de fbc/fbp SEM o Pixel de browser:
    //  - _fbc a partir do fbclid da URL (formato oficial fb.1.<ts>.<fbclid>)
    //  - _fbp gerado localmente se ainda não existir
    // Mantém o match quality alto no CAPI (amarra a conversão ao clique no anúncio).
    function bootstrapFbCookies() {
        try {
            const params = new URLSearchParams(window.location.search);
            const fbclid = params.get('fbclid');
            if (fbclid && !getCookie('_fbc')) {
                setCookie('_fbc', 'fb.1.' + Date.now() + '.' + fbclid, 90);
            }
            if (!getCookie('_fbp')) {
                setCookie('_fbp', 'fb.1.' + Date.now() + '.' + Math.floor(Math.random() * 1e10), 90);
            }
        } catch (e) {}
    }

    // ── Ref de AFILIADO (PerfectPay / Centerpag) ──
    // Captura o código do afiliado que chega na URL e o preserva na sessão para o
    // checkout.js anexá-lo à URL de checkout — é assim que a PerfectPay credita a
    // comissão. O funil de WhatsApp já fazia isso (tracking-utils.js +
    // cta-unified.html); o de Instagram não fazia, então o afiliado que anuncia
    // direto pro nosso domínio (sem passar pelo go.centerpag.com, onde a
    // PerfectPay registra o clique) ficava SEM atribuição.
    //
    // Fonte de propagação: URL > sessionStorage. NUNCA localStorage/cookie —
    // assim uma visita antiga de afiliado não contamina uma venda futura do
    // produtor. A chave de sessão é a mesma lida pelo /shared/js/upsell-affiliate.js,
    // então os upsells passam a propagar o ref automaticamente.
    var AFF_PARAMS = ['ref', 'src', 'aff', 'afiliado', 'afil'];
    var AFF_SESSION_KEY = 'aff_ref_session';

    function affFromUrl() {
        try {
            var params = new URLSearchParams(window.location.search);
            for (var i = 0; i < AFF_PARAMS.length; i++) {
                var v = params.get(AFF_PARAMS[i]);
                if (v) return { value: v, paramName: AFF_PARAMS[i] };
            }
        } catch (e) {}
        return null;
    }

    function captureAffiliateRef() {
        var aff = affFromUrl();
        if (!aff) return;
        // Só sessionStorage: zera ao fechar a aba, então uma jornada de afiliado
        // NUNCA contamina uma venda futura do produtor. Não gravamos em
        // localStorage de propósito — a origem (go.zappdetect.com) é compartilhada
        // com o funil de WhatsApp, que lê `affiliateRef` do localStorage, e isso
        // vazaria o ref entre funis.
        try { sessionStorage.setItem(AFF_SESSION_KEY, JSON.stringify(aff)); } catch (e) {}
    }

    // Afiliado da jornada ATUAL (usado pelo checkout.js).
    window.zsAffiliateRef = function() {
        var aff = affFromUrl();
        if (aff) return aff;
        try {
            var raw = sessionStorage.getItem(AFF_SESSION_KEY);
            if (raw) {
                var p = JSON.parse(raw);
                if (p && p.value) return { value: p.value, paramName: p.paramName || 'ref' };
            }
        } catch (e) {}
        return null;
    };

    // Gera um event_id único (dedup CAPI x qualquer envio server-side de mesmo nome).
    window.newEventId = function(prefix) {
        return (prefix || 'ev') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    };

    // Envia evento SOMENTE via CAPI. event_source_url é SEMPRE neutro.
    window.sendCAPIEvent = async function(eventName, customData = {}, eventId) {
        try {
            await fetch(`${API_BASE}/capi`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // keepalive: garante o envio mesmo com redirect imediato p/ checkout.
                keepalive: true,
                body: JSON.stringify({
                    event_name: eventName,
                    event_id: eventId || null,
                    event_source_url: SAFE_SOURCE_URL,
                    language: LANGUAGE,
                    user_data: {
                        fbc: getCookie('_fbc'),
                        fbp: getCookie('_fbp'),
                        external_id: ls('visitor_id'),
                        email: ls('userEmail'),
                        phone: ls('userWhatsApp') || ls('userPhone'),
                        name: ls('userName'),
                        city: ls('userCity'),
                        state: ls('userState'),
                        country: ls('userCountryCode')
                    },
                    custom_data: customData
                })
            });
        } catch (e) {}
    };

    // API pública (mantida p/ compatibilidade com as páginas). Tudo roteia p/ CAPI
    // e usa rótulos NEUTROS — nunca manda "Instagram Stalker" nem o username.
    window.trackInstaEvent = function(eventName, params = {}, eventId) {
        window.sendCAPIEvent(eventName, params || {}, eventId);
    };
    window.trackProfileSearch = function(username, eventId) {
        window.sendCAPIEvent('ViewContent', { content_category: 'app', content_type: 'product' }, eventId);
    };
    window.trackLead = function(username, eventId) {
        window.sendCAPIEvent('Lead', { content_category: 'app' }, eventId);
    };
    window.trackInitiateCheckout = function(username, value = 0, eventId) {
        window.sendCAPIEvent('InitiateCheckout', { content_category: 'app', value: value, currency: 'USD' }, eventId);
    };
    window.trackPurchase = function(value, currency = 'USD', transactionId = null) {
        const params = { value: value, currency: currency, content_category: 'app' };
        if (transactionId) params.transaction_id = transactionId;
        window.sendCAPIEvent('Purchase', params);
    };

    function getOrCreateVisitorId() {
        let v = ls('visitor_id');
        if (!v) {
            v = 'insta_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            try { localStorage.setItem('visitor_id', v); } catch (e) {}
        }
        return v;
    }

    async function loadConfig() {
        try { const res = await fetch(`${API_BASE}/config`); return await res.json(); }
        catch (e) { return null; }
    }

    // Init: cookies de match + ref de afiliado + visitor id + config de checkout.
    bootstrapFbCookies();
    captureAffiliateRef();
    getOrCreateVisitorId();
    loadConfig().then(config => {
        if (config) {
            window.INSTA_CHECKOUT_URL = config['checkout_url_' + LANGUAGE] || config.checkout_url_en;
            window.INSTA_CAPI_ENABLED = config.capi_enabled;
        }
    });

    // ── Stealth probe (MODO SOMBRA — só mede, nunca bloqueia) ──
    // Coleta sinais FORTES de automação/headless no browser do visitante que já
    // passou pelo cloaking (ou seja, alguém que HOJE vê a oferta) e manda pro
    // backend. Ainda não redireciona ninguém: serve pra calibrar quantos "robôs"
    // furam o cloaking antes de ligar o bloqueio de verdade. Roda no idle e via
    // sendBeacon pra NÃO tocar em performance nem conversão.
    function collectStealthSignals() {
        var reasons = [];
        var n = navigator;
        try { if (n.webdriver === true) reasons.push('webdriver'); } catch (e) {}
        try {
            if (window._phantom || window.callPhantom || window.__nightmare ||
                window.domAutomation || window.domAutomationController) reasons.push('automation_global');
            // chromedriver injeta props cdc_ no document
            for (var k in document) { if (k.indexOf('cdc_') === 0 || k.indexOf('$cdc_') === 0) { reasons.push('cdc_prop'); break; } }
        } catch (e) {}
        try { if (/HeadlessChrome/i.test(n.userAgent)) reasons.push('headless_ua'); } catch (e) {}
        try {
            var isMobileUA = /Mobi|Android|iPhone|iPad|iPod/i.test(n.userAgent);
            var noTouch = (n.maxTouchPoints || 0) === 0 && !('ontouchstart' in window);
            if (isMobileUA && noTouch) reasons.push('mobile_no_touch');
        } catch (e) {}
        try { if (!n.languages || n.languages.length === 0) reasons.push('no_languages'); } catch (e) {}
        try {
            var c = document.createElement('canvas');
            var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
            if (gl) {
                var dbg = gl.getExtension('WEBGL_debug_renderer_info');
                if (dbg) {
                    var r = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
                    if (/swiftshader|llvmpipe|software|mesa offscreen/i.test(r)) reasons.push('sw_webgl');
                }
            } else {
                reasons.push('no_webgl');
            }
        } catch (e) {}
        // Fracos (não decidem sozinhos, mas entram no score):
        try { if ((n.hardwareConcurrency || 0) === 0) reasons.push('hw0'); } catch (e) {}
        try { if (window.outerWidth === 0 || window.outerHeight === 0) reasons.push('outer0'); } catch (e) {}

        // Veredito conservador: só é "robô" com sinal FORTE. Assim, quando o
        // bloqueio for ligado, ele erra pro lado de MOSTRAR a oferta (fail-open).
        var STRONG = ['webdriver', 'automation_global', 'cdc_prop', 'headless_ua', 'mobile_no_touch', 'sw_webgl'];
        var bot = reasons.some(function (x) { return STRONG.indexOf(x) !== -1; });
        return { bot: bot, score: reasons.length, reasons: reasons, path: location.pathname };
    }

    function sendStealthProbe() {
        try {
            var payload = collectStealthSignals();
            var url = API_BASE + '/stealth';
            var body = JSON.stringify(payload);
            if (navigator.sendBeacon) {
                navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
            } else {
                fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: body });
            }
        } catch (e) {}
    }

    if ('requestIdleCallback' in window) {
        requestIdleCallback(sendStealthProbe, { timeout: 4000 });
    } else {
        setTimeout(sendStealthProbe, 1500);
    }

})();
