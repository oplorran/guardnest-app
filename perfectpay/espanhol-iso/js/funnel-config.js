/**
 * Whats Spy Funnel Configuration
 * Single source of truth for API URL and shared settings.
 * Include this script BEFORE other funnel scripts in HTML pages.
 *
 * Em produção a API é o mesmo domínio da página (zapstalker, tryfidelo, etc.).
 * go.zappdetect.com fica só para HTML aberto direto do disco.
 * Em localhost: se a página já está no backend (3000 ou 3001), a API é o mesmo
 * endereço. Outra porta (Live Server) aponta para o backend na 3001.
 */
(function() {
    var PROD = 'https://go.zappdetect.com';
    if (typeof location === 'undefined' || location.protocol === 'file:') {
        window.ZAPSPY_API_URL = PROD;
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
    window.ZAPSPY_API_URL = (function () { try { var o = new URL(document.baseURI).origin; if (/^https?:/.test(o)) return o; } catch (e) {} return location.origin; })();
})();
