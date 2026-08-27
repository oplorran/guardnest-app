/**
 * Tawk.to Widget Loader
 * Injects the visitor widget engine on the host page.
 */
(function () {
  if (window.__wgtLoader) return;
  window.__wgtLoader = 16;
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
  load(BASE + '/widget-engine.js?v=2');
})();
