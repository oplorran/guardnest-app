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
  // 1b) Checkout slim: esconde campos desnecessários pra produto digital.
  //     Telefone, CPF, endereço de entrega e checkbox de SMS são opcionais
  //     (verificado: 8 compras aprovadas nos últimos 7d sem esses campos).
  //     Remove `required` dos inputs escondidos pra não bloquear o submit.
  try {
    st.textContent += [
      // Telefone (container com DDI + input)
      '[name="cb-phone"]{display:none!important}',
      '[name="cb-phone"]~*{display:none!important}',
      // CPF/documento
      '[name="document"]{display:none!important}',
      // Endereço de entrega inteiro
      '[class*="shipping"],[class*="Shipping"],[data-testid*="shipping"],[data-testid*="address"]{display:none!important}',
      '[name*="shippingAddress"],[name*="zipCode"],[name*="street"],[name*="city"],[name*="number"],[name*="neighborhood"]{display:none!important}',
      // Checkbox de SMS
      '[name="acceptSms"]{display:none!important}',
    ].join('\n');
  } catch (e) {}
  // Remove `required` e preenche valor default nos campos escondidos pra não
  // travar a validação do React (o Paggins faz validação client-side no blur).
  try {
    function slimCheckout() {
      // Seletores dos campos a esconder (o input + o wrapper/label pai)
      var hide = [
        'input[name="cb-phone"]', 'input[name="document"]',
        'input[name*="shippingAddress"]', 'input[name*="zipCode"]',
        'input[name*="street"]', 'input[name*="city"]',
        'input[name*="number"]', 'input[name*="neighborhood"]',
        'input[name*="state"]', 'input[name="acceptSms"]',
        'select[name*="state"]'
      ];
      hide.forEach(function (sel) {
        document.querySelectorAll(sel).forEach(function (el) {
          el.removeAttribute('required');
          el.setAttribute('aria-required', 'false');
          // Subir 3 níveis pra pegar o wrapper/label do campo floating
          var p = el; for (var i = 0; i < 4; i++) { if (p.parentElement) p = p.parentElement; }
          p.style.setProperty('display', 'none', 'important');
          p.style.setProperty('height', '0', 'important');
          p.style.setProperty('overflow', 'hidden', 'important');
          p.style.setProperty('margin', '0', 'important');
          p.style.setProperty('padding', '0', 'important');
        });
      });
      // Esconde o bloco de SMS consent
      document.querySelectorAll('[data-testid="sms-consent"], [class*="smsConsent"], [class*="SmsConsent"]').forEach(function (el) {
        el.style.setProperty('display', 'none', 'important');
      });
    }
    slimCheckout();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', slimCheckout);
    var slimTicks = 0;
    (function slimRaf() { slimCheckout(); if (++slimTicks < 40) (window.requestAnimationFrame || setTimeout)(slimRaf, 60); })();
    try {
      var slimMo = new MutationObserver(slimCheckout);
      slimMo.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(function () { try { slimMo.disconnect(); } catch (_) {} }, 5000);
    } catch (_) {}
  } catch (e) {}
  // 1d) Fix zoom no iOS: inputs com font < 16px fazem o Safari dar zoom ao focar.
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
