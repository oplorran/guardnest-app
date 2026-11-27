/**
 * Meta Tracking Loader - Insta Stalker (rastreamento DUPLO: Pixel de browser + CAPI)
 *
 * Histórico da decisão:
 *  - Até 16/08 o funil tinha Pixel de browser; foi removido (stealth CAPI-only)
 *    porque o event_source_url real queimava a URL cloakada no Meta.
 *  - Em 14/09 o Pablo pediu a volta do rastreamento completo, IGUAL ao funil de
 *    WhatsApp: Pixel de browser por idioma (pixels dedicados GRAM SPY - 2026)
 *    + CAPI server-side, com deduplicação via eventID compartilhado.
 *  - O CAPI continua mandando event_source_url NEUTRO; o Pixel de browser envia
 *    a URL real (mesmo trade-off já aceito no funil de WhatsApp).
 *  - Purchase segue SÓ server-side (postback PerfectPay), como no funil de zap.
 *  - fbc/fbp continuam bootstrapados aqui (o fbq também cria os dele; os nossos
 *    garantem o match do CAPI mesmo se o fbevents.js for bloqueado).
 *  - 18/11: autoConfig fica DESLIGADO. O fbevents.js vazava URL do mirror,
 *    <title> e texto de botão, e o Meta bloqueava o funil.
 *  - 27/11: o pixel de browser volta em TODAS as páginas, igual ao WhatsApp.
 *    PageView e ViewContent disparam no load; Lead, CompleteRegistration,
 *    AddToCart e InitiateCheckout saem no navegador com o MESMO eventID do
 *    CAPI. Purchase segue só no postback. O corpo do CAPI não muda: URL
 *    neutra, beacon no checkout e a allowlist de eventos.
 */

(function() {
    'use strict';

    // API_BASE = origin do próprio script (ver nota em instagram-api.js). Fallback relativo.
    const API_BASE = (function(){try{var s=document.currentScript;if(!s){var a=document.getElementsByTagName('script');for(var i=a.length-1;i>=0;i--){if(/\/js\/(instagram-api|pixel-loader|checkout)\./.test(a[i].src||'')){s=a[i];break;}}}if(s&&s.src){var o=new URL(s.src,location.href).origin;if(/^https?:/.test(o))return o+'/api/insta';}}catch(e){}return '/api/insta';})();
    const LANGUAGE = 'en';

    // event_source_url: domínio real onde o comprador está. O caminho fica
    // genérico (raiz) para não expor slugs internas do cloaker.
    // O Meta já conhece o domínio (é o destino do anúncio) e precisa dele
    // para atribuir os eventos CAPI à campanha.
    const SAFE_SOURCE_URL = location.origin + '/';

    // Pixels de browser DEDICADOS por idioma (conjunto "GRAM SPY - 2026").
    // O CAPI usa os mesmos IDs no backend (INSTA_PIXEL_ID_<LANG> no Render),
    // então browser e servidor batem no MESMO pixel e deduplicam por eventID.
    const BROWSER_PIXELS = {
        en: '1134490595915371',
        es: '1821511809067813',
        pt: '1821511809067813',
        fr: '1821511809067813',
        it: '1821511809067813',
        de: '1821511809067813'
    };
    let BROWSER_PIXEL_ID = BROWSER_PIXELS[LANGUAGE] || BROWSER_PIXELS.en;

    // Eventos que saem pro Meta (browser ou CAPI). Lead e CompleteRegistration
    // voltaram: o funil EN chama os dois (analyzing/lead-capture) e sem eles o
    // topo marcava e o lead sumia. ViewContent e AddToCart entram junto — o
    // `trackProfileSearch` e o `backredirect` já os disparam.
    const ALLOWED_EVENTS = {
        PageView: 1, ViewContent: 1, Lead: 1, CompleteRegistration: 1,
        AddToCart: 1, InitiateCheckout: 1, Purchase: 1
    };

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
    // lead-capture grava 'userPhoneNumber' (+DDI); as outras chaves são legado.
    function userPhone() { return ls('userPhoneNumber') || ls('userWhatsApp') || ls('userPhone'); }

    // IPv6 do aparelho. O domínio no Render só enxerga IPv4, mas o Pixel do
    // navegador fala IPv6 com o Meta; o CAPI precisa mandar o mesmo IP.
    var IPV6_KEY = 'client_ipv6';
    var ipv6Ready = (function () {
        try {
            var cached = sessionStorage.getItem(IPV6_KEY);
            if (cached !== null) return Promise.resolve(cached);
        } catch (e) {}
        return fetch('https://api64.ipify.org?format=json')
            .then(function (r) { return r.json(); })
            .then(function (j) {
                var ip = (j && j.ip && j.ip.indexOf(':') !== -1) ? j.ip : '';
                try { sessionStorage.setItem(IPV6_KEY, ip); } catch (e) {}
                return ip;
            })
            .catch(function () { return ''; });
    })();

    // Bootstrap de fbc/fbp SEM o Pixel de browser:
    //  - _fbc a partir do fbclid da URL (formato oficial fb.1.<ts>.<fbclid>)
    //  - _fbp gerado localmente se ainda não existir
    // Mantém o match quality alto no CAPI (amarra a conversão ao clique no anúncio).
    function bootstrapFbCookies() {
        try {
            const params = new URLSearchParams(window.location.search);
            const fbclid = params.get('fbclid');
            // Backup em localStorage: Safari/ITP pode apagar o cookie. Guardamos
            // fbclid/_fbc/_fbp e RESTAURAMOS o cookie se ele sumir, mantendo a
            // atribuicao (match quality do CAPI) mesmo em retorno/sessao nova.
            if (fbclid) { try { localStorage.setItem('fbclid_raw', fbclid); } catch (e) {} }
            var fbc = getCookie('_fbc');
            if (fbclid && (!fbc || fbc.slice(-(fbclid.length + 1)) !== '.' + fbclid)) fbc = 'fb.1.' + Date.now() + '.' + fbclid; // clique novo vence o _fbc antigo
            if (!fbc) { try { fbc = localStorage.getItem('_fbc') || ''; } catch (e) {} }
            if (fbc) { setCookie('_fbc', fbc, 90); try { localStorage.setItem('_fbc', fbc); } catch (e) {} }
            var fbp = getCookie('_fbp');
            if (!fbp) { try { fbp = localStorage.getItem('_fbp') || ''; } catch (e) {} }
            if (!fbp) fbp = 'fb.1.' + Date.now() + '.' + Math.floor(Math.random() * 1e10);
            setCookie('_fbp', fbp, 90); try { localStorage.setItem('_fbp', fbp); } catch (e) {}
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
    // produtor. A chave de sessão é a mesma lida pelo /aff/shared/js/upsell-affiliate.js,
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

    // Carrega o Pixel de browser (fbevents.js) com advanced matching MANUAL,
    // em toda página do funil. O PageView do navegador e o do CAPI compartilham
    // o pvId; serverOnly evita um segundo hit no fbq.
    function loadBrowserPixel() {
        if (window.fbq) return;
        /* eslint-disable */
        !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
        n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
        n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
        t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
        document,'script','https://connect.facebook.net/en_US/fbevents.js');
        /* eslint-enable */
        var adv = {};
        try {
            var em = ls('userEmail'); if (em) adv.em = em.trim().toLowerCase();
            var ph = userPhone(); if (ph) adv.ph = String(ph).replace(/\D/g, '');
            var fnm = ls('userName'); if (fnm) adv.fn = String(fnm).trim().split(/\s+/)[0].toLowerCase();
            var cc = ls('userCountryCode'); if (cc && /^[a-z]{2}$/i.test(cc)) adv.country = cc.toLowerCase();
            var vid = ls('visitor_id'); if (vid) adv.external_id = vid;
        } catch (e) {}
        // autoConfig OFF antes do init: desliga Microdata, InferredEvents (texto
        // do botão clicado), captura automática de formulário e a leitura de
        // <title>/<meta>. O que o Meta recebe é só o hit do PageView. O advanced
        // matching continua: vai no `adv` (em/ph/fn/country/external_id).
        window.fbq('set', 'autoConfig', false, BROWSER_PIXEL_ID);
        window.fbq('init', BROWSER_PIXEL_ID, adv);
        var pvId = window.newEventId('pv');
        window.fbq('track', 'PageView', {}, { eventID: pvId });
        try {
            console.log('📊 Insta tracking pronto — pixel ' + BROWSER_PIXEL_ID + ' (' + LANGUAGE + ', autoConfig off)');
            console.log('📊 BP: PageView (' + pvId + ')');
        } catch (e) {}
        try { window.sendCAPIEvent('PageView', {}, pvId, { serverOnly: true }); } catch (e) {}
    }

    // Envia evento via Pixel de browser + CAPI com o MESMO eventID (dedup no
    // Meta). Purchase fica fora do browser de propósito: o oficial é o postback.
    window.sendCAPIEvent = async function(eventName, customData = {}, eventId, opts) {
        opts = opts || {};
        if (!ALLOWED_EVENTS[eventName]) {
            try { console.log('📊 skip: ' + eventName + ' (fora da allowlist)'); } catch (e) {}
            return;
        }
        // Rótulo neutro fixo: nunca document.title nem nome de etapa.
        customData = Object.assign({}, customData || {});
        if ('content_name' in customData) customData.content_name = 'App';
        if ('content_category' in customData) customData.content_category = 'app';
        const eid = eventId || window.newEventId('ev');
        if (eventName !== 'Purchase' && !opts.serverOnly) {
            try { if (window.fbq) { window.fbq('track', eventName, customData || {}, { eventID: eid }); console.log('📊 BP: ' + eventName + ' (' + eid + ')'); } } catch (e) {}
        }
        try {
            // Só espera na 1ª página (depois fica em cache na sessão); teto curto pra
            // não perder o evento se a pessoa sair logo.
            let clientIp = '';
            try { clientIp = await Promise.race([ipv6Ready, new Promise(function (r) { setTimeout(function () { r(''); }, 600); })]); } catch (e) {}
            const _body = JSON.stringify({
                    event_name: eventName,
                    event_id: eid,
                    event_source_url: SAFE_SOURCE_URL,
                    language: LANGUAGE,
                    client_ip: clientIp || undefined,
                    user_data: {
                        fbc: getCookie('_fbc') || ls('_fbc'),
                        fbp: getCookie('_fbp') || ls('_fbp'),
                        external_id: ls('visitor_id'),
                        email: ls('userEmail'),
                        phone: userPhone(),
                        name: ls('userName'),
                        city: ls('userCity'),
                        state: ls('userState'),
                        country: ls('userCountryCode')
                    },
                    custom_data: customData
                });
            // IC e ATC: sendBeacon sobrevive ao redirect pro checkout.
            // Os demais: fetch com keepalive (resposta visível no console).
            const _preNav = /^(InitiateCheckout|AddToCart)$/.test(eventName);
            if (_preNav && navigator.sendBeacon) {
                const _ok = navigator.sendBeacon(`${API_BASE}/capi`, new Blob([_body], { type: 'application/json' }));
                try { console.log((_ok ? '✅' : '⚠️') + ' S: ' + eventName + ' (' + eid + ') [beacon]'); } catch (e) {}
            } else {
                const _resp = await fetch(`${API_BASE}/capi`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    keepalive: true, body: _body
                });
                try { console.log((_resp && _resp.ok ? '✅' : '⚠️') + ' S: ' + eventName + ' (' + eid + ')'); } catch (e) {}
            }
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
        try { const res = await fetch(`${API_BASE}/config?lang=${LANGUAGE}`); return await res.json(); }
        catch (e) { return null; }
    }

    // Chegada de afiliado. O funil de Instagram não gravava visita nenhuma em
    // funnel_events (as etapas vão pra insta_stalker_leads, sem URL e sem ref),
    // então o painel do afiliado não tinha como dizer quantos visitantes o link
    // dele trouxe nem quanto converte. Uma vez por aba, só quando a URL traz o
    // ref: é a primeira página da jornada, e o ref some da URL nas seguintes.
    function trackAffiliateLanding() {
        try {
            var aff = affFromUrl();
            if (!aff || !/^PPA[0-9A-Z]{3,}$/i.test(aff.value)) return;
            if (sessionStorage.getItem('aff_landing_sent')) return;
            sessionStorage.setItem('aff_landing_sent', '1');
            var body = JSON.stringify({ visitor_id: ls('visitor_id'), page_url: location.href, language: LANGUAGE });
            var url = API_BASE + '/landing';
            if (navigator.sendBeacon) navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
            else fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
        } catch (e) {}
    }

    // Init: cookies de match + ref de afiliado + visitor id + Pixel de browser +
    // config de checkout. O visitor id vem ANTES do pixel (vira external_id).
    bootstrapFbCookies();
    captureAffiliateRef();
    getOrCreateVisitorId();
    trackAffiliateLanding();
    // ViewContent no load, igual ao WhatsApp (PageView + ViewContent em toda
    // página). O sendCAPIEvent reescreve content_name/category para o rótulo
    // neutro; value e currency seguem. Um eventID só, navegador e CAPI.
    function pageViewContent() {
        var path = ((window.__ZS_VPATH || location.pathname) || '').toLowerCase();
        var name = 'Landing Page';
        var cat = 'Funnel - Entry';
        var value = 47;
        if (path.indexOf('analyzing') !== -1) name = 'Analyzing';
        else if (path.indexOf('feed') !== -1) name = 'Feed';
        else if (path.indexOf('direct') !== -1) name = 'Conversations List';
        else if (path.indexOf('chat') !== -1) name = 'Chat View';
        else if (path.indexOf('lead-capture') !== -1) name = 'Lead Capture';
        else if (path.indexOf('cta') !== -1 || path.indexOf('backredirect') !== -1) {
            name = 'CTA Page';
            cat = 'Funnel - Final Step';
            value = 67;
        } else if (path.indexOf('index') === -1 && path.slice(-1) !== '/' && path.length > 1) {
            name = 'Funnel Step';
            cat = 'Funnel Step';
        }
        return { content_name: name, content_category: cat, value: value, currency: 'USD' };
    }

    // Resolve o pixel do /api/insta/config (pixel por-domínio + px da BM via cookie)
    // ANTES de inicializar o fbq. Sem isso o navegador caía SEMPRE no default
    // global, ignorando o pixel do domínio/BM. Fail-open: config falhou →
    // inicializa com o default hardcoded. ViewContent dispara depois do init,
    // no mesmo pixel, para o navegador e o CAPI deduplicarem.
    function _initInstaTracking(config) {
        if (config && config['pixel_id_' + LANGUAGE]) BROWSER_PIXEL_ID = config['pixel_id_' + LANGUAGE];
        if (config) {
            window.INSTA_CHECKOUT_URL = config['checkout_url_' + LANGUAGE] || config.checkout_url_en;
            window.INSTA_CAPI_ENABLED = config.capi_enabled;
        }
        loadBrowserPixel();
        try { window.sendCAPIEvent('ViewContent', pageViewContent(), window.newEventId('vc')); } catch (e) {}
    }
    loadConfig().then(_initInstaTracking).catch(function () { _initInstaTracking(null); });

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
        return { bot: bot, score: reasons.length, reasons: reasons, path: (window.__ZS_VPATH||location.pathname) };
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
