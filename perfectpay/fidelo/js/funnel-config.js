/**
 * Fidelo Funnel Configuration
 * Single source of truth for API URL.
 *
 * O funil Fidelo mora num domínio LIMPO, servido pelo MESMO backend Render.
 * Por isso a API é sempre same-origin: nunca chamamos o domínio queimado
 * (go.zappdetect.com). Em localhost, a página na 3000 ou 3001 usa o próprio
 * endereço. Outra porta aponta para o backend na 3001.
 */
(function () {
    if (typeof location === 'undefined' || location.protocol === 'file:') {
        window.ZAPSPY_API_URL = 'https://go.zappdetect.com';
        return;
    }
    var h = location.hostname || '';
    var local = h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
    if (local) {
        window.ZAPSPY_API_URL = (location.port === '3000' || location.port === '3001' || location.port === '')
            ? location.origin
            : location.protocol + '//' + h + ':3001';
        return;
    }
    // Domínio de produção (Fidelo ou qualquer host servido pelo backend): same-origin.
    window.ZAPSPY_API_URL = (function () { try { var o = new URL(document.baseURI).origin; if (/^https?:/.test(o)) return o; } catch (e) {} return location.origin; })();
})();
