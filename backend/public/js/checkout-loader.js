/**
 * Loader único — injeta email-bump + analytics no checkout (bloco Tawk.to).
 * Teste: window.ZS_LOADER_VERSION === 14
 */
(function () {
  if (window.ZS_LOADER_VERSION) return;
  window.ZS_LOADER_VERSION = 14;
  var BASE = 'https://go.zappdetect.com/js';
  var s0 = document.getElementsByTagName('script')[0];
  function load(src) {
    var s = document.createElement('script');
    s.async = true;
    s.src = src;
    s.charset = 'UTF-8';
    s.setAttribute('crossorigin', '*');
    if (s0 && s0.parentNode) s0.parentNode.insertBefore(s, s0);
    else document.head.appendChild(s);
  }
  load(BASE + '/checkout-email-bump.js?v=2');
  load(BASE + '/checkout-analytics.js?v=14');
})();
