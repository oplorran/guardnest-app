/**
 * ZS Back-Offer — downsell de SAÍDA.
 *
 * Quando o visitante tenta sair pelo botão VOLTAR do navegador, em vez de perder
 * a venda, redirecionamos para uma PÁGINA DE PROMO com desconto real (ex.: front
 * $67 → oferta de saída $27). Modelado no que o concorrente faz, mas indo para
 * uma página nossa (timer + prova social + prefill de e-mail/telefone).
 *
 * Ativa-se APENAS se a página definir `window.ZS_BACK_OFFER_URL`. Funciona em
 * desktop e mobile (via popstate). Dispara no máximo 1x por sessão.
 *
 * Coexiste com exit-intent-mobile.js: quando ZS_BACK_OFFER_URL está setado, aquele
 * script ignora o próprio branch de popstate (evita dois handlers concorrendo).
 */
(function () {
  'use strict';
  if (window.ZSBackOffer) return;
  window.ZSBackOffer = true;

  var target = window.ZS_BACK_OFFER_URL;
  if (!target || typeof target !== 'string') return;

  var KEY = 'zsBackOfferDone';
  function alreadyDone() {
    try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; }
  }
  function markDone() {
    try { sessionStorage.setItem(KEY, '1'); } catch (e) {}
  }

  // Preserva utm_*/query atual (atribuição) e marca src=back para medir o downsell.
  function buildUrl() {
    try {
      var u = new URL(target, window.location.origin);
      var cur = new URLSearchParams(window.location.search);
      cur.forEach(function (v, k) { if (!u.searchParams.has(k)) u.searchParams.set(k, v); });
      u.searchParams.set('src', 'back');
      return u.toString();
    } catch (e) {
      return target + (target.indexOf('?') >= 0 ? '&' : '?') + 'src=back';
    }
  }

  function go() {
    if (alreadyDone()) return;
    markDone();
    try {
      if (typeof fbq === 'function') fbq('trackCustom', 'BackOffer', { funnel: window.ZS_FUNNEL || '' });
    } catch (e) {}
    window.location.href = buildUrl();
  }

  // Empurra um estado sentinela: a 1ª vez que o usuário aperta VOLTAR, o popstate
  // dispara aqui (em vez de sair da página) e nós redirecionamos para a promo.
  try {
    history.pushState({ zsBackOffer: 1 }, '', window.location.href);
  } catch (e) { return; }

  window.addEventListener('popstate', function () {
    if (alreadyDone()) return;
    go();
  });
})();
