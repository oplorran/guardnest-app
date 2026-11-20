/**
 * Detecção leve de navegador automatizado (headless / emulador / webdriver).
 *
 * Roda na white E na oferta. Mede sinais que um Chrome headless / Puppeteer /
 * Playwright deixam expostos e um navegador comum nunca deixa. Comprador real
 * (celular de verdade) não aciona nenhum sinal, então nunca é afetado.
 *
 * Modos (via data-cf-mode no <script>, ou window.__CLOAK_FP_MODE):
 *   - "shadow" (padrão): só MEDE e manda um beacon pro servidor. Não bloqueia
 *     ninguém. Serve pra confirmar que só robô cai aqui antes de ligar o bloqueio.
 *   - "block": além de medir, marca o cookie cloak_fp=1 (o cloaker manda pra
 *     white na próxima navegação) e, se estiver na oferta, troca a página pela
 *     white na hora (esconde a oferta de um scanner que renderiza JS).
 *
 * data-cf-where: "offer" | "white" (de onde o script foi injetado).
 */
(function () {
    try {
        var script = document.currentScript || (function () {
            var s = document.getElementsByTagName('script');
            for (var i = s.length - 1; i >= 0; i--) {
                if ((s[i].src || '').indexOf('cloak-fp.js') !== -1) return s[i];
            }
            return null;
        })();
        var ds = (script && script.dataset) || {};
        var mode = ds.cfMode || window.__CLOAK_FP_MODE || 'shadow';
        var where = ds.cfWhere || 'white';

        var sinais = 0;
        var tells = [];

        // webdriver exposto (Selenium / Puppeteer / Playwright padrão)
        if (navigator.webdriver) { sinais++; tells.push('webdriver'); }

        // Chrome desktop headless não tem plugins
        var isChrome = /Chrome\/\d+/.test(navigator.userAgent) && !/Mobile|Android/.test(navigator.userAgent);
        if (isChrome && navigator.plugins && navigator.plugins.length === 0) { sinais++; tells.push('no_plugins'); }

        // linguagens vazias é típico de automação
        if (!navigator.languages || navigator.languages.length === 0) { sinais++; tells.push('no_langs'); }

        // ambiente headless conhecido na UA
        if (/HeadlessChrome|PhantomJS|SlimerJS|Electron/i.test(navigator.userAgent)) { sinais++; tells.push('headless_ua'); }

        // WebGL renderizando por software (SwiftShader) = emulador/headless
        try {
            var c = document.createElement('canvas');
            var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
            if (gl) {
                var dbg = gl.getExtension('WEBGL_debug_renderer_info');
                var renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
                if (/swiftshader|llvmpipe|software|mesa offscreen/i.test(renderer)) { sinais++; tells.push('sw_webgl'); }
            }
        } catch (e) {}

        // Permissions API inconsistente com Notification (tell clássico de headless):
        // navigator.permissions diz "prompt" mas Notification.permission diz "denied".
        try {
            if (navigator.permissions && typeof navigator.permissions.query === 'function' &&
                typeof Notification !== 'undefined') {
                navigator.permissions.query({ name: 'notifications' }).then(function (p) {
                    if (Notification.permission === 'denied' && p.state === 'prompt') {
                        // sinal tardio: só reforça um beacon extra se já havia suspeita
                        if (sinais >= 1) beacon(sinais + 1, tells.concat('perm_mismatch'));
                    }
                }).catch(function () {});
            }
        } catch (e) {}

        var headless = sinais >= 2;

        function beacon(n, t) {
            try {
                var payload = JSON.stringify({ h: n >= 2, s: n, where: where, path: (window.__ZS_VPATH||location.pathname), tells: t });
                if (navigator.sendBeacon) {
                    navigator.sendBeacon('/api/cloak/fp', new Blob([payload], { type: 'application/json' }));
                } else {
                    fetch('/api/cloak/fp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(function () {});
                }
            } catch (e) {}
        }

        // Sempre manda o beacon (mede headless E limpo — dá pra ver a proporção).
        beacon(sinais, tells);

        if (headless) {
            // Marca o cookie pros dois modos lerem na próxima navegação. Em shadow
            // ele é inofensivo: o cloaker só pinaria na white se o modo do SERVIDOR
            // também estiver em block (o cookie sozinho não muda nada hoje).
            if (mode === 'block') {
                document.cookie = 'cloak_fp=1; path=/; max-age=2592000; samesite=lax';
                if (where === 'offer') {
                    // Esconde a oferta de um scanner que renderiza JS: recarrega
                    // (agora com o cookie) e o servidor entrega a white.
                    try { document.documentElement.style.visibility = 'hidden'; } catch (e) {}
                    try { location.reload(); } catch (e) {}
                }
            }
        }
    } catch (e) {}
})();
