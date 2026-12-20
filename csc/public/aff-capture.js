/**
 * Guarda a query da entrada (afiliado, UTMs, fbclid, sck) e a recoloca
 * na URL depois de cada troca de página, no mesmo esquema do funil WhatsApp.
 *
 * Vive no <head> e não no bundle: precisa rodar antes da primeira navegação,
 * enquanto a query ainda existe.
 *
 * sessionStorage: a jornada é a da aba atual. Fecha a aba, morre junto.
 */
(function () {
  "use strict";

  var CHAVE = "cc_aff";
  var CHAVE_QS = "cc_qs";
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
      var guardada = ssGet(CHAVE_QS);
      if (guardada) {
        new URLSearchParams(guardada).forEach(function (v, k) { put(k, v); });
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
    var qs = window.location.search.replace(/^\?/, "");
    if (qs) {
      var merged = new URLSearchParams(ssGet(CHAVE_QS));
      new URLSearchParams(qs).forEach(function (v, k) { if (v) merged.set(k, v); });
      ssSet(CHAVE_QS, merged.toString());
    }

    for (var i = 0; i < PARAMS.length; i++) {
      var v = sp.get(PARAMS[i]);
      if (v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) {
        ssSet(CHAVE, v);
        break;
      }
    }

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
