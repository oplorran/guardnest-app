/**
 * Guarda o código do afiliado (?aff= e variantes) na sessão.
 *
 * Vive inline no <head> e não no bundle de propósito: precisa rodar antes de
 * qualquer navegação interna, enquanto a query ainda existe. Se esperasse a
 * hidratação, a primeira troca de página levaria o código embora e o checkout
 * sairia sem atribuição.
 *
 * sessionStorage e não localStorage: venda do produtor que chega sem código não
 * pode herdar código de uma jornada anterior no mesmo navegador.
 */
(function () {
  "use strict";

  var CHAVE = "cc_aff";
  var PARAMS = ["aff", "afiliado", "afil", "ref", "src"];

  try {
    var sp = new URLSearchParams(window.location.search);
    for (var i = 0; i < PARAMS.length; i++) {
      var v = sp.get(PARAMS[i]);
      if (v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) {
        window.sessionStorage.setItem(CHAVE, v);
        return;
      }
    }
  } catch (_e) {
    /* modo privado ou URL malformada: o checkout cai no link sem código */
  }
})();
