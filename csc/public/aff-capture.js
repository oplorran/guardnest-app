/**
 * Guarda o código do afiliado (?aff= e variantes) e as UTMs na sessão.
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
  var UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "atk"];

  try {
    var sp = new URLSearchParams(window.location.search);

    // 1) Código do afiliado
    for (var i = 0; i < PARAMS.length; i++) {
      var v = sp.get(PARAMS[i]);
      if (v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) {
        window.sessionStorage.setItem(CHAVE, v);
        break;
      }
    }

    // 2) UTMs — só grava se a URL trouxer pelo menos um; nunca sobrescreve
    //    com vazio uma sessão que já tem UTMs (deep-link depois de landing).
    var temUtm = false;
    for (var j = 0; j < UTMS.length; j++) {
      if (sp.get(UTMS[j])) { temUtm = true; break; }
    }
    if (temUtm) {
      for (var k = 0; k < UTMS.length; k++) {
        var u = sp.get(UTMS[k]);
        if (u) window.sessionStorage.setItem("cc_" + UTMS[k], u);
      }
    }
    // 3) Visitor ID — gera e persiste se não existir. É o `sck` que liga a
    //    visita ao postback da PerfectPay (sem ele o Purchase CAPI fica cego).
    var VID_KEY = "cc_visitor_id";
    if (!window.localStorage.getItem(VID_KEY)) {
      window.localStorage.setItem(VID_KEY,
        "csc_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9));
    }
  } catch (_e) {
    /* modo privado ou URL malformada */
  }
})();
