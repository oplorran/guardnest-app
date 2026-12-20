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
 *
 * A troca de página do Next apaga a query. Este script devolve os parâmetros
 * guardados para a barra de endereço, para o e-mail e o checkout ainda lerem.
 */
(function () {
  "use strict";

  var CHAVE = "cc_aff";
  var PARAMS = ["aff", "afiliado", "afil", "ref", "src"];
  var UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "atk"];
  var EXTRAS = ["fbclid", "gclid"];

  function ssGet(k) {
    try { return window.sessionStorage.getItem(k) || ""; } catch (e) { return ""; }
  }
  function ssSet(k, v) {
    try { if (v) window.sessionStorage.setItem(k, v); } catch (e) {}
  }

  var rawPush = window.history.pushState.bind(window.history);
  var rawReplace = window.history.replaceState.bind(window.history);
  var restoring = false;

  function restore() {
    if (restoring) return;
    try {
      var cur = new URLSearchParams(window.location.search);
      var changed = false;
      function put(k, v) {
        if (v && !cur.get(k)) { cur.set(k, v); changed = true; }
      }
      var aff = ssGet(CHAVE);
      put("ref", aff);
      put("src", aff);
      for (var i = 0; i < UTMS.length; i++) put(UTMS[i], ssGet("cc_" + UTMS[i]));
      for (var j = 0; j < EXTRAS.length; j++) put(EXTRAS[j], ssGet("cc_" + EXTRAS[j]));
      var vid = "";
      try { vid = window.localStorage.getItem("cc_visitor_id") || ""; } catch (e) {}
      put("sck", vid);
      if (!changed) return;
      var q = cur.toString();
      restoring = true;
      rawReplace(window.history.state, "", window.location.pathname + (q ? "?" + q : "") + window.location.hash);
      restoring = false;
    } catch (e) {
      restoring = false;
    }
  }

  try {
    var sp = new URLSearchParams(window.location.search);

    // 1) Código do afiliado
    for (var i = 0; i < PARAMS.length; i++) {
      var v = sp.get(PARAMS[i]);
      if (v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) {
        ssSet(CHAVE, v);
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
        if (u) ssSet("cc_" + UTMS[k], u);
      }
    }
    for (var x = 0; x < EXTRAS.length; x++) {
      var ex = sp.get(EXTRAS[x]);
      if (ex) ssSet("cc_" + EXTRAS[x], ex);
    }

    // 3) Visitor ID — gera e persiste se não existir. É o `sck` que liga a
    //    visita ao postback da PerfectPay (sem ele o Purchase CAPI fica cego).
    var VID_KEY = "cc_visitor_id";
    try {
      if (!window.localStorage.getItem(VID_KEY)) {
        window.localStorage.setItem(VID_KEY,
          "csc_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9));
      }
    } catch (e) {}

    restore();
    window.history.pushState = function () {
      var ret = rawPush.apply(window.history, arguments);
      restore();
      return ret;
    };
    window.history.replaceState = function () {
      var ret = rawReplace.apply(window.history, arguments);
      restore();
      return ret;
    };
    window.addEventListener("popstate", restore);
  } catch (_e) {
    /* modo privado ou URL malformada */
  }
})();
