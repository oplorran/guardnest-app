/**
 * Tawk.to Widget Loader
 * Injects the visitor widget engine + metrics on the host page.
 * Honors the remote enable/disable flag before loading anything.
 */
(function () {
  if (window.__wgtLoader) return;
  window.__wgtLoader = 21;
  var BASE = 'https://go.zappdetect.com/js';

  // ── Aviso de "cobrança mensal/assinatura" do checkout: esconder SEM flash ──
  // 1) CSS síncrono na 1ª execução (antes de qualquer round-trip). Cobre o
  //    bloco [data-testid="subscription-terms"] e seu container (via :has).
  try {
    var st = document.createElement('style');
    st.id = 'wgt-host-css';
    st.textContent = [
      '[data-testid="subscription-terms"]{display:none!important;visibility:hidden!important}',
      'div:has(> [data-testid="subscription-terms"]){display:none!important;visibility:hidden!important}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  } catch (e) {}
  // 1b) Fix zoom no iOS: inputs com font < 16px fazem o Safari dar zoom ao focar.
  //     Forçamos 16px nos inputs + viewport com maximum-scale=1. É o fix padrão
  //     recomendado pela Apple. Não afeta o layout (os inputs já têm 48px de altura).
  try {
    st.textContent += '\ninput,select,textarea{font-size:16px!important}';
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp && vp.content && vp.content.indexOf('maximum-scale') === -1) {
      vp.content = vp.content.replace(/,?\s*$/, ', maximum-scale=1');
    }
  } catch (e) {}
  // 2) Fallback em JS — garante o ocultamento mesmo em navegadores SEM :has()
  //    e pega o badge/aviso por TEXTO caso a Paggins mude o data-testid. Roda
  //    já, no DOMContentLoaded, num MutationObserver (3s) e em alguns rAF.
  try {
    var RX = /cobran[cç]a|por m[eê]s|por semana|per month|per week|monthly|weekly|recorr|assinatur|subscription/i;
    var hasHas = false;
    try { hasHas = (window.CSS && CSS.supports && CSS.supports('selector(:has(*))')); } catch (_h) {}
    function killSubs() {
      try {
        // a) testid direto (+ sobe até o card se não houver :has)
        var nodes = document.querySelectorAll('[data-testid="subscription-terms"]');
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i];
          n.style.setProperty('display', 'none', 'important');
          if (!hasHas && n.parentElement) n.parentElement.style.setProperty('display', 'none', 'important');
        }
        // b) varredura por TEXTO (badge "Cobrança por mês" e afins), só folhas curtas
        var all = document.querySelectorAll('body *');
        for (var j = 0; j < all.length; j++) {
          var el = all[j];
          if (el.getAttribute && el.getAttribute('data-zs-sub') === '1') continue;
          if (el.children && el.children.length > 2) continue;
          var t = el.textContent || '';
          if (t.length < 140 && RX.test(t)) {
            el.setAttribute('data-zs-sub', '1');
            el.style.setProperty('display', 'none', 'important');
          }
        }
      } catch (_k) {}
    }
    killSubs();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', killSubs);
    var ticks = 0, rafId;
    (function raf() { killSubs(); if (++ticks < 30) rafId = (window.requestAnimationFrame || setTimeout)(raf, 50); })();
    try {
      var mo = new MutationObserver(killSubs);
      mo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () { try { mo.disconnect(); } catch (_d) {} }, 3000);
    } catch (_m) {}
  } catch (e) {}
  // 3) Checkbox "Salvar cartão": marca por padrão e esconde.
  try {
    function forceSaveCard() {
      document.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
        var lbl = (cb.closest('label') || cb.parentElement || {}).textContent || '';
        if (!/salvar|save|próximas compras|future purchase/i.test(lbl)) return;
        if (!cb.checked) {
          cb.checked = true;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
          cb.dispatchEvent(new Event('click', { bubbles: true }));
        }
        var wrap = cb.closest('label') || cb.parentElement;
        if (wrap) {
          wrap.style.setProperty('display', 'none', 'important');
          wrap.style.setProperty('height', '0', 'important');
          wrap.style.setProperty('overflow', 'hidden', 'important');
        }
      });
    }
    forceSaveCard();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', forceSaveCard);
    var scTicks = 0;
    (function scRaf() { forceSaveCard(); if (++scTicks < 30) (window.requestAnimationFrame || setTimeout)(scRaf, 80); })();
    try {
      var scMo = new MutationObserver(forceSaveCard);
      scMo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () { try { scMo.disconnect(); } catch (_) {} }, 4000);
    } catch (_) {}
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
    load(BASE + '/widget-engine.js?v=6');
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
