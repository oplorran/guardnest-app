/**
 * Detecção leve de navegador automatizado (headless / emulador / webdriver).
 *
 * Roda só na white page. Se o visitante tem cara de automação, marca um cookie
 * que o cloaker lê na próxima página e mantém a pessoa na white. Comprador real
 * (celular de verdade) não aciona nenhum sinal, então não é afetado.
 *
 * Os sinais são os que um Chrome headless / Puppeteer / Playwright deixam
 * expostos e um navegador comum nunca deixa.
 */
(function () {
    try {
        if (document.cookie.indexOf('cloak_fp=1') !== -1) return;
        var sinais = 0;

        // webdriver exposto (Selenium / Puppeteer / Playwright padrão)
        if (navigator.webdriver) sinais++;

        // Chrome headless não tem plugins
        var isChrome = /Chrome\/\d+/.test(navigator.userAgent) && !/Mobile|Android/.test(navigator.userAgent);
        if (isChrome && navigator.plugins && navigator.plugins.length === 0) sinais++;

        // linguagens vazias é típico de automação
        if (!navigator.languages || navigator.languages.length === 0) sinais++;

        // ambiente headless conhecido
        if (/HeadlessChrome|PhantomJS|SlimerJS/i.test(navigator.userAgent)) sinais++;

        // WebGL renderizando por software (SwiftShader) = emulador/headless
        try {
            var c = document.createElement('canvas');
            var gl = c.getContext('webgl') || c.getContext('experimental-webgl');
            if (gl) {
                var dbg = gl.getExtension('WEBGL_debug_renderer_info');
                var renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
                if (/swiftshader|llvmpipe|software/i.test(renderer)) sinais++;
            }
        } catch (e) {}

        if (sinais >= 2) {
            document.cookie = 'cloak_fp=1; path=/; max-age=2592000; samesite=lax';
        }
    } catch (e) {}
})();
