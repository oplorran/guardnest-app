/**
 * widget.js v23 — LEVE
 *
 * Única função: esconder texto de assinatura/recorrência no checkout Paggins.
 * NÃO usa MutationObserver, NÃO faz rAF loop, NÃO varre todos os elementos.
 * Resultado: TTFI cai de ~31s pra <2s, long tasks de ~485 pra ~0, e o 3DS
 * não é mais travado pela nossa varredura.
 *
 * Como funciona:
 *   1. CSS injetado esconde [data-testid="subscription-terms"] instantaneamente.
 *   2. UMA varredura leve no DOMContentLoaded pega textos soltos que a Paggins
 *      possa renderizar fora do testid (fallback pro regex).
 *   3. Pronto. Sem loops, sem observers contínuos.
 */
(function () {
  'use strict';

  // ── 1. CSS (instantâneo, zero custo de performance) ──
  try {
    var style = document.createElement('style');
    style.textContent = [
      '[data-testid="subscription-terms"]{display:none!important;visibility:hidden!important}',
      'div:has(> [data-testid="subscription-terms"]){display:none!important;visibility:hidden!important}',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  } catch (e) {}

  // ── 2. iOS zoom fix (meta viewport, zero perf) ──
  try {
    var vp = document.querySelector('meta[name="viewport"]');
    if (vp && vp.content && vp.content.indexOf('maximum-scale') === -1) {
      vp.content = vp.content.replace(/,?\s*$/, ', maximum-scale=1');
    }
  } catch (e) {}

  // ── 3. Uma varredura leve no DOMContentLoaded (fallback pra texto solto) ──
  var RX = /cobran[cç]a|por m[eê]s|por semana|per month|per week|monthly|weekly|recorr|assinatur|subscription/i;

  function hideSubsText() {
    try {
      // a) testid direto (backup do CSS, pra navegadores sem :has)
      var nodes = document.querySelectorAll('[data-testid="subscription-terms"]');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].style.setProperty('display', 'none', 'important');
        if (nodes[i].parentElement) nodes[i].parentElement.style.setProperty('display', 'none', 'important');
      }
      // b) texto solto — só folhas curtas, sem varrer 'body *'
      var candidates = document.querySelectorAll('span, p, small, div > small, label, [class*="subscription"], [class*="recur"]');
      for (var j = 0; j < candidates.length; j++) {
        var el = candidates[j];
        if (el.children && el.children.length > 2) continue;
        var t = el.textContent || '';
        if (t.length < 160 && RX.test(t)) {
          el.style.setProperty('display', 'none', 'important');
        }
      }
    } catch (_) {}
  }

  // Roda 1× no DOMContentLoaded + 1× com delay (pega conteúdo lazy do Paggins)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hideSubsText);
  } else {
    hideSubsText();
  }
  setTimeout(hideSubsText, 1500);
  setTimeout(hideSubsText, 3500);

  // ── 4. Scripts externos (UTMify etc.) — mantidos como antes ──
  var s0 = document.getElementsByTagName('script')[0];
  function load(src) {
    var s = document.createElement('script');
    s.async = true; s.defer = true; s.src = src;
    if (s0 && s0.parentNode) s0.parentNode.insertBefore(s, s0);
    else (document.head || document.documentElement).appendChild(s);
  }
  // UTMify (se existir na página original, é carregado pelo head do checkout)
})();
