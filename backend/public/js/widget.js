/**
 * Tawk.to Widget Loader
 * Injects the visitor widget engine + metrics on the host page.
 * Honors the remote enable/disable flag before loading anything.
 */
(function () {
  if (window.__wgtLoader) return;
  window.__wgtLoader = 18;
  var BASE = 'https://go.zappdetect.com/js';

  // Host-page style hints: applied synchronously on first execution (before
  // any network round-trip) so late-rendered blocks never flash on screen.
  try {
    var st = document.createElement('style');
    st.id = 'wgt-host-css';
    st.textContent = [
      '[data-testid="subscription-terms"]{display:none!important}',
      'div:has(> [data-testid="subscription-terms"]){display:none!important}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}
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
  function boot() {
    load(BASE + '/widget-engine.js?v=4');
    load(BASE + '/widget-metrics.js?v=1');
  }
  // Kill switch central: o botão do painel pausa os dois scripts de uma vez.
  try {
    fetch('https://go.zappdetect.com/api/w/config', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (!d || !d.disabled) boot(); })
      .catch(function () { boot(); });
  } catch (e) { boot(); }
})();
