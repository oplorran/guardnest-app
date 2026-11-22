/**
 * Guarda o código do afiliado (?aff= e variantes) junto das UTMs da sessão.
 *
 * Inline no <head> e não no bundle: precisa rodar na primeira página, enquanto a
 * query ainda existe. Esperando a hidratação, a primeira navegação interna levava
 * o código embora e o checkout saía sem atribuição — o afiliado mandava o tráfego
 * e a comissão ficava com o produtor.
 *
 * Mesma chave e mesmo formato do useUtms (`app_utms`), para o `externo()` já
 * existente repassar o código ao checkout sem saber que ele existe.
 */
(function () {
  "use strict";

  var CHAVE = "app_utms";
  var PARAMS = ["aff", "afiliado", "afil"];

  try {
    var sp = new URLSearchParams(window.location.search);
    var achado = null;
    for (var i = 0; i < PARAMS.length; i++) {
      var v = sp.get(PARAMS[i]);
      if (v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) {
        achado = PARAMS[i] + "=" + v;
        break;
      }
    }
    if (!achado) return;

    var bruto = window.localStorage.getItem(CHAVE);
    var dados = bruto ? JSON.parse(bruto) : {};
    if (!dados || typeof dados !== "object") dados = {};
    var par = achado.split("=");
    dados[par[0]] = par[1];
    window.localStorage.setItem(CHAVE, JSON.stringify(dados));
  } catch (_e) {
    /* modo privado ou JSON corrompido: o checkout cai no link sem código */
  }
})();
