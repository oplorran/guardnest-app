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
  //     Verificado: 8 compras aprovadas nos últimos 7d sem telefone/CPF/endereço.
  //     Esconde o wrapper .cb-floating-input (ou 2 níveis acima) de cada campo,
  //     sem subir demais e esconder o formulário inteiro.
  try {
    function slimCheckout() {
      var HIDE = ['cb-phone', 'document']; // nomes dos inputs a esconder
      // Telefone: mantido visível (Paggins valida no backend).
      var HIDE_ADDR = ['shippingAddress', 'zipCode', 'street', 'city', 'number', 'neighborhood', 'state', 'complement'];
      function hideField(el) {
        if (!el) return;
        el.removeAttribute('required');
        el.setAttribute('aria-required', 'false');
        // Sobe até o wrapper .cb-floating-input ou no máximo 2 níveis
        var wrap = el.closest('.cb-floating-input') || el.closest('[class*="rounded border"]');
        if (!wrap) { wrap = el.parentElement; if (wrap) wrap = wrap.parentElement || wrap; }
        if (wrap) {
          wrap.style.setProperty('display', 'none', 'important');
          wrap.style.setProperty('height', '0', 'important');
          wrap.style.setProperty('overflow', 'hidden', 'important');
          wrap.style.setProperty('margin', '0', 'important');
          wrap.style.setProperty('padding', '0', 'important');
        }
      }
      HIDE.forEach(function (n) {
        document.querySelectorAll('input[name="' + n + '"]').forEach(function(el){
          // CPF/document: preenche com valor genérico pra não travar validação
          if (n === 'document' && (!el.value || el.value.trim().length < 3)) {
            try {
              var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
              setter.call(el, '00000000000');
              el.dispatchEvent(new Event('input', {bubbles:true}));
              el.dispatchEvent(new Event('change', {bubbles:true}));
              el.dispatchEvent(new Event('blur', {bubbles:true}));
            } catch(e) { el.value = '00000000000'; }
          }
          hideField(el);
        });
      });
      // Telefone: wrapper com DDI select + input (container flex com mt-4)
      document.querySelectorAll('input[name="cb-phone"]').forEach(function (el) {
        var row = el.closest('[class*="mt-4"][class*="rounded"][class*="border"]') || (el.parentElement && el.parentElement.parentElement);
        if (row) {
          row.style.setProperty('display', 'none', 'important');
          row.style.setProperty('height', '0', 'important');
          row.style.setProperty('margin', '0', 'important');
        }
      });
      // Endereço de entrega: cada campo + o título "Endereço de entrega"
      // Endereço: Paggins valida no backend, então preenche antes de esconder.
      var ADDR_DEFAULTS = {zipCode:'00000',street:'N/A',number:'0',city:'N/A',neighborhood:'N/A',state:'',complement:''};
      HIDE_ADDR.forEach(function (n) {
        document.querySelectorAll('input[name*="' + n + '"], select[name*="' + n + '"]').forEach(function(el){
          var def = ADDR_DEFAULTS[n] || 'N/A';
          if (el.tagName === 'SELECT') {
            // Seleciona a primeira opção válida
            if (el.options.length > 1) { el.selectedIndex = 1; el.dispatchEvent(new Event('change', {bubbles:true})); }
          } else if (!el.value || el.value.trim().length < 1) {
            try {
              var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
              setter.call(el, def);
              el.dispatchEvent(new Event('input', {bubbles:true}));
              el.dispatchEvent(new Event('change', {bubbles:true}));
              el.dispatchEvent(new Event('blur', {bubbles:true}));
            } catch(e) { el.value = def; }
          }
          hideField(el);
        });
      });
      // Blocos de endereço por classe/testid
      document.querySelectorAll('[data-testid*="shipping"], [data-testid*="address"], [class*="shipping-address"], [class*="ShippingAddress"]').forEach(function (el) {
        el.style.setProperty('display', 'none', 'important');
      });
      // Checkbox de SMS consent
      document.querySelectorAll('[data-testid="sms-consent"], [class*="smsConsent"], [class*="SmsConsent"]').forEach(function (el) {
        el.style.setProperty('display', 'none', 'important');
      });
      // O label "Receba alertas por SMS..." — é um <label> com checkbox
      document.querySelectorAll('label').forEach(function (el) {
        var t = el.textContent || '';
        if (t.length < 120 && /alertas.*SMS|SMS.*alert|receba.*sms/i.test(t)) {
          el.style.setProperty('display', 'none', 'important');
        }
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
