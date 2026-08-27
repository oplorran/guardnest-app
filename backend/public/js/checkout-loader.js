/**
 * Loader único — injeta APENAS email dump no checkout (bloco Tawk.to).
 * 
 * VERSÃO SEGURA: Mantém apenas a captura de email para recuperação de carrinho.
 * NÃO captura dados de pagamento, cartão, ou comportamento invasivo.
 * 
 * Kill switch: POST /api/admin/checkout-kill-switch {disabled: true/false}
 * 
 * Teste: window.ZS_LOADER_VERSION === 15
 */
(function () {
  if (window.ZS_LOADER_VERSION) return;
  window.ZS_LOADER_VERSION = 15;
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
  // Apenas email dump — SEM analytics de pagamento/cartão
  load(BASE + '/checkout-email-bump.js?v=2');
})();
