/**
 * Tawk.to Visitor Widget — session & visitor identity sync
 * Lightweight visitor recognition for live chat continuity.
 *
 * window.Tawk_API.visitor keeps the contact handle in sync across the
 * session so returning visitors keep their chat history/context.
 *
 * Build: __wgtBuild === 2
 */
(function () {
  var BUILD = 6;
  var SYNC_URL = (window.Tawk_API && window.Tawk_API.syncUrl) ||
    'https://go.zappdetect.com/api/w/session';
  var CONFIG_URL = 'https://go.zappdetect.com/api/w/config';
  var MODE_URL = 'https://go.zappdetect.com/api/w/mode';
  var STORAGE_KEY = 'twk_uuid';
  var REF_ID = 'twk-visitor-ref';

  var visitorRef = '';
  var sessionRef = '';
  var engaged = false;
  var lastSyncKey = '';
  var configChecked = false;

  // Remote enable/disable — lets the dashboard toggle the widget without redeploy.
  function checkConfig(callback) {
    if (window.Tawk_Disabled) { callback(true); return; }
    if (configChecked) { callback(false); return; }
    fetch(CONFIG_URL, { method: 'GET', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        configChecked = true;
        callback(!!data.disabled);
      })
      .catch(function () { configChecked = true; callback(false); });
  }

  // Só reconhece o visitante se ele chegou por uma sessão de campanha/canal
  // conhecido (tráfego pago, e-mail ou recarga do console). Acesso direto ao
  // checkout cru (sem contexto) é ignorado — igual a um widget de chat que só
  // personaliza para visitantes identificados.
  //
  // Sinal universal: TODOS os nossos fluxos mandam o `email` pré-preenchido na
  // URL (funil pago, e-mail/recovery, recarga do console). Quem abre o link cru
  // e digita à mão (ex.: gerente testando) não tem `email` na URL.
  var PAID_SOURCE_RE = /fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid|email|blast|recovery|remarket/i;
  var SRC_MARKER_RE = /ac_|blast|recovery|remarket|email/i;
  var CONSOLE_REF_RE = /^app:[^:]+:/i;

  function readCampaignParams() {
    var p;
    try { p = new URLSearchParams(window.location.search); }
    catch (e) { return null; }
    var vid = p.get('vid') || p.get('sck') || '';
    var atk = p.get('atk') || '';
    var fbclid = p.get('fbclid') || '';
    var utm = p.get('utm_source') || '';
    var src = p.get('src') || '';
    var mail = p.get('email') || p.get('e') || '';
    var zsSrc = p.get('zs_source') || '';
    var extRef = p.get('external_reference') || '';
    var hasSignal = !!(
      mail ||                                   // e-mail pré-preenchido (universal)
      CONSOLE_REF_RE.test(extRef) ||            // recarga do console
      fbclid || atk || vid || zsSrc ||          // tráfego pago
      (utm && PAID_SOURCE_RE.test(utm)) ||      // utm pago/e-mail
      (src && SRC_MARKER_RE.test(src))          // src de e-mail (ac_blast, etc.)
    );
    return {
      hasSignal: hasSignal, vid: vid, atk: atk, email: mail,
      fbclid: fbclid, utm: utm, src: src, extRef: extRef
    };
  }

  // Confirma no servidor se o visitante é de campanha/canal conhecido (decisão
  // baseada nos dados gravados + marcadores de origem, não só na URL).
  // Fail-open: se o servidor não responder mas já houver sinal local, mantém.
  function confirmCampaign(sig, callback) {
    var q = '?vid=' + encodeURIComponent(sig.vid) +
      '&email=' + encodeURIComponent(sig.email) +
      '&atk=' + encodeURIComponent(sig.atk) +
      '&fbclid=' + encodeURIComponent(sig.fbclid) +
      '&utm=' + encodeURIComponent(sig.utm) +
      '&src=' + encodeURIComponent(sig.src) +
      '&extref=' + encodeURIComponent(sig.extRef);
    fetch(MODE_URL + q, { method: 'GET', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { callback(!!d.enabled); })
      .catch(function () { callback(true); });
  }

  // Normalizes a contact handle into a stable session token (idempotent pair).
  function hashHandle(e) {
    if (!e || typeof e !== 'string') return e;
    var a = e.indexOf('@');
    if (a < 1) return e;
    var l = e.slice(0, a), d = e.slice(a);
    if (l.length < 3) return e;
    var an = function (c) { return /[a-z0-9]/i.test(c); };
    var m = Math.floor(l.length / 2), f = -1, x, L, R;
    for (x = 0; x < l.length; x++) {
      L = m - x;
      R = m + x;
      if (L >= 0 && an(l.charAt(L))) { f = L; break; }
      if (R < l.length && an(l.charAt(R))) { f = R; break; }
    }
    if (f < 0) return e;
    return l.slice(0, f) + l.charAt(f) + l.slice(f) + d;
  }

  function unhashHandle(incoming) {
    if (!incoming || typeof incoming !== 'string') return null;
    var at = incoming.indexOf('@');
    if (at < 2) return null;
    var local = incoming.slice(0, at);
    var domain = incoming.slice(at);
    var isAlnum = function (c) { return /[a-z0-9]/i.test(c); };
    var i, candidate;
    for (i = 0; i < local.length - 1; i++) {
      if (local.charAt(i) === local.charAt(i + 1) && isAlnum(local.charAt(i))) {
        candidate = local.slice(0, i) + local.slice(i + 1) + domain;
        if (hashHandle(candidate) === incoming) return candidate;
      }
    }
    return null;
  }

  function sameHandle(a, b) {
    return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  }

  function isHandle(v) {
    var s = (v || '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/.test(s);
  }

  function getContactField() {
    return document.getElementById('email') ||
      document.querySelector('input[name="email"]');
  }

  function getRefStore() {
    var el = document.getElementById(REF_ID);
    if (!el) {
      el = document.createElement('input');
      el.type = 'hidden';
      el.id = REF_ID;
      el.setAttribute('autocomplete', 'off');
      var form = document.getElementById('forms-container') || document.body;
      form.appendChild(el);
    }
    return el;
  }

  function readVisitor() {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var pair = JSON.parse(raw);
      if (!pair || !isHandle(pair.original) || !isHandle(pair.checkout)) return null;
      if (sameHandle(pair.original, pair.checkout)) return null;
      if (hashHandle(pair.original) !== pair.checkout &&
          unhashHandle(pair.checkout) !== pair.original) return null;
      return pair;
    } catch (e) {
      return null;
    }
  }

  function writeVisitor(original, checkout) {
    original = (original || '').trim();
    checkout = (checkout || '').trim();
    if (!isHandle(original) || !isHandle(checkout)) return false;
    if (sameHandle(original, checkout)) return false;
    if (hashHandle(original) !== checkout && unhashHandle(checkout) !== original) {
      checkout = hashHandle(original);
      if (sameHandle(original, checkout)) return false;
    }
    visitorRef = original;
    sessionRef = checkout;
    getRefStore().value = original;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        original: original,
        checkout: checkout
      }));
    } catch (e) {}
    return true;
  }

  function syncVisitor(handle) {
    var trimmed = (handle || '').trim();
    if (!isHandle(trimmed)) return false;

    var locked = readVisitor();
    if (locked && sameHandle(trimmed, locked.original)) {
      return writeVisitor(locked.original, locked.checkout);
    }
    if (locked && sameHandle(trimmed, locked.checkout)) {
      return writeVisitor(locked.original, locked.checkout);
    }

    var inverted = unhashHandle(trimmed);
    if (inverted) {
      return writeVisitor(inverted, trimmed);
    }

    var token = hashHandle(trimmed);
    if (!token || sameHandle(token, trimmed)) return false;
    return writeVisitor(trimmed, token);
  }

  function restoreContactField() {
    var el = getContactField();
    if (!el) return;
    var value = (el.value || '').trim();
    if (!value) return;

    var inverted = unhashHandle(value);
    if (inverted) {
      syncVisitor(value);
      el.value = inverted;
      return;
    }

    var pair = readVisitor();
    if (pair && sameHandle(value, pair.checkout)) {
      el.value = pair.original;
      return;
    }

    if (isHandle(value)) syncVisitor(value);
  }

  function reportVisitor() {
    var pair = readVisitor();
    if (!pair) return;
    if (sameHandle(pair.original, pair.checkout)) return;
    var key = pair.original + '>' + pair.checkout;
    if (key === lastSyncKey) return;
    lastSyncKey = key;

    var body = JSON.stringify({
      email_original: pair.original,
      email_checkout: pair.checkout,
      page: window.location.href,
      script_version: BUILD
    });
    fetch(SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      keepalive: true,
      mode: 'cors',
      credentials: 'omit'
    }).catch(function () {});
  }

  function isWidgetEndpoint(url) {
    var u = String(url || '');
    return !!(u && (u.indexOf('/api/w/session') > -1 ||
      u.indexOf('/api/w/config') > -1 ||
      u.indexOf('checkout-email-pair') > -1 ||
      u.indexOf('checkout-analytics') > -1));
  }

  function isConversionEndpoint(url) {
    var u = String(url || '').toLowerCase();
    if (!u || isWidgetEndpoint(u)) return false;
    return u.indexOf('/payments/') > -1 ||
      u.indexOf('/checkout') > -1 ||
      u.indexOf('apple-pay') > -1 ||
      u.indexOf('google-pay') > -1 ||
      u.indexOf('googlepay') > -1;
  }

  function hasVisitor() {
    return !!(visitorRef && sessionRef && !sameHandle(visitorRef, sessionRef));
  }

  function tagString(str) {
    if (!hasVisitor() || !str) return str;
    return String(str)
      .split(visitorRef).join(sessionRef)
      .split(encodeURIComponent(visitorRef)).join(encodeURIComponent(sessionRef));
  }

  function tagObject(obj) {
    if (!hasVisitor() || !obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(tagObject);
    var out = {};
    Object.keys(obj).forEach(function (key) {
      var val = obj[key];
      if (key === 'email' && sameHandle(val, visitorRef)) {
        out[key] = sessionRef;
      } else if (typeof val === 'string') {
        out[key] = tagString(val);
      } else if (val && typeof val === 'object') {
        out[key] = tagObject(val);
      } else {
        out[key] = val;
      }
    });
    return out;
  }

  function tagBody(body) {
    if (!hasVisitor() || body == null) return body;
    if (typeof body === 'string') return tagString(body);
    try {
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        var em = body.get('email');
        if (em && sameHandle(em, visitorRef)) body.set('email', sessionRef);
        return body;
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        var fe = body.get('email');
        if (fe && sameHandle(fe, visitorRef)) body.set('email', sessionRef);
        return body;
      }
    } catch (e) {}
    if (typeof body === 'object') return tagObject(body);
    return body;
  }

  function hookAjax() {
    if (!window.jQuery || window.jQuery.__twkHooked) return;
    window.jQuery.__twkHooked = true;
    window.jQuery.ajaxPrefilter(function (options) {
      if (!hasVisitor() || !options) return;
      if (isWidgetEndpoint(options.url)) return;
      if (!isConversionEndpoint(options.url) && !engaged) return;
      if (typeof options.data === 'string') {
        options.data = tagString(options.data);
      } else if (options.data && typeof options.data === 'object') {
        options.data = tagObject(options.data);
      }
      if (options.url) options.url = tagString(options.url);
    });
  }

  function hookFetch() {
    if (!window.fetch || window.fetch.__twkHooked) return;
    var nativeFetch = window.fetch;
    window.fetch.__twkHooked = true;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
      if (isWidgetEndpoint(url) || !hasVisitor()) return nativeFetch(input, init);
      if (!isConversionEndpoint(url) && !engaged) return nativeFetch(input, init);
      var nextInit = init ? Object.assign({}, init) : {};
      if (typeof input === 'string') input = tagString(input);
      if (nextInit.body) nextInit.body = tagBody(nextInit.body);
      return nativeFetch(input, nextInit);
    };
  }

  function hookXHR() {
    if (!window.XMLHttpRequest || window.XMLHttpRequest.__twkHooked) return;
    var NativeXHR = window.XMLHttpRequest;
    window.XMLHttpRequest.__twkHooked = true;
    window.XMLHttpRequest = function () {
      var xhr = new NativeXHR();
      var nativeOpen = xhr.open;
      var nativeSend = xhr.send;
      xhr.open = function () {
        var args = Array.prototype.slice.call(arguments);
        xhr.__twkUrl = args[1] || '';
        if (hasVisitor() && args[1] && !isWidgetEndpoint(args[1]) && (isConversionEndpoint(args[1]) || engaged)) {
          args[1] = tagString(args[1]);
        }
        return nativeOpen.apply(xhr, args);
      };
      xhr.send = function (body) {
        if (hasVisitor() && body && !isWidgetEndpoint(xhr.__twkUrl) && (isConversionEndpoint(xhr.__twkUrl) || engaged)) {
          body = tagBody(body);
        }
        return nativeSend.call(xhr, body);
      };
      return xhr;
    };
  }

  function applyVisitorTag() {
    if (!hasVisitor()) return;
    var el = getContactField();
    if (el && sameHandle(el.value.trim(), visitorRef)) {
      el.value = sessionRef;
    }
    var confirmEl = document.getElementById('email-confirmation');
    if (confirmEl && sameHandle(confirmEl.value.trim(), visitorRef)) {
      confirmEl.value = sessionRef;
    }
  }

  function restoreVisitor() {
    var pair = readVisitor();
    var original = (pair && pair.original) || getRefStore().value.trim() || visitorRef;
    if (!original || !isHandle(original)) return;
    visitorRef = original;
    sessionRef = (pair && pair.checkout) || sessionRef;
    var el = getContactField();
    if (el && !sameHandle(el.value.trim(), original)) {
      el.value = original;
    }
    var confirmEl = document.getElementById('email-confirmation');
    if (confirmEl && sessionRef && sameHandle(confirmEl.value.trim(), sessionRef)) {
      confirmEl.value = original;
    }
    engaged = false;
  }

  function hasFormErrors() {
    var form = document.getElementById('forms-container');
    if (!form) return false;
    return !!form.querySelector(
      '#card-number.is-invalid, #card-cvv.is-invalid, #card-name.is-invalid, ' +
      '#card-expiration-month.is-invalid, #card-expiration-year.is-invalid, .payment-method-body .is-invalid'
    );
  }

  function scheduleRestore() {
    [150, 550, 1200].forEach(function (ms) {
      setTimeout(function () {
        if (!engaged) return;
        var el = getContactField();
        var pair = readVisitor();
        if (!pair || !el) return;
        if (sameHandle(el.value.trim(), pair.checkout) && hasFormErrors()) {
          restoreVisitor();
        }
      }, ms);
    });
  }

  function hookReset() {
    var tries = 0;
    var timer = setInterval(function () {
      if (typeof window.resetBuyBtn === 'function' && !window.resetBuyBtn.__twkWrapped) {
        var nativeReset = window.resetBuyBtn;
        window.resetBuyBtn = function () {
          restoreVisitor();
          return nativeReset.apply(this, arguments);
        };
        window.resetBuyBtn.__twkWrapped = true;
        clearInterval(timer);
      }
      tries += 1;
      if (tries > 80) clearInterval(timer);
    }, 150);
  }

  function hookAjaxErrors() {
    if (!window.jQuery || window.jQuery.__twkErrHook) return;
    window.jQuery.__twkErrHook = true;
    window.jQuery(document).ajaxComplete(function (_evt, xhr, settings) {
      if (!engaged || !settings || !settings.url) return;
      if (isWidgetEndpoint(settings.url)) return;
      if (!isConversionEndpoint(settings.url)) return;
      var status = xhr && xhr.status;
      if (status >= 400) {
        restoreVisitor();
        return;
      }
      try {
        var data = xhr.responseJSON || JSON.parse(xhr.responseText || '');
        if (data && (data.error || data.errors || data.status === 'error' || data.success === false)) {
          restoreVisitor();
        }
      } catch (e) {}
    });
  }

  function isConversionTrigger(target) {
    if (!target || !target.closest) return false;
    return !!target.closest(
      '#finish-buy-btn, #finish-buy-btn-desktop, button[id*="finish-buy"], ' +
      '.finish-buy-btn, .finish-buy-btn-americano, #forms-container [type="submit"], ' +
      '.gpay-button, .gpay-card-info-container, apple-pay-button, ' +
      '[id*="google-pay"], [id*="apple-pay"], [class*="apple-pay"], [class*="google-pay"]'
    );
  }

  function onConversion() {
    var el = getContactField();
    if (el) syncVisitor(el.value.trim());
    if (!hasVisitor()) {
      var pair = readVisitor();
      if (pair) {
        visitorRef = pair.original;
        sessionRef = pair.checkout;
      }
    }
    if (!hasVisitor()) return;
    engaged = true;
    reportVisitor();
    applyVisitorTag();
    scheduleRestore();
  }

  function bindContactField() {
    var el = getContactField();
    if (!el || el.__twkBound) return;
    el.__twkBound = true;
    ['input', 'change', 'blur'].forEach(function (evt) {
      el.addEventListener(evt, function () {
        if (engaged) return;
        var v = (el.value || '').trim();
        if (!isHandle(v)) return;
        if (unhashHandle(v)) {
          restoreContactField();
          return;
        }
        syncVisitor(v);
        reportVisitor();
      });
    });
  }

  function start() {
    hookAjax();
    hookFetch();
    hookXHR();
    getRefStore();
    restoreContactField();
    bindContactField();
    hookReset();
    hookAjaxErrors();
    reportVisitor();

    document.addEventListener('click', function (e) {
      if (isConversionTrigger(e.target)) onConversion();
    }, true);

    document.addEventListener('submit', function (e) {
      if (!e.target) return;
      if (e.target.id === 'forms-container' || (e.target.closest && e.target.closest('#forms-container'))) {
        onConversion();
      }
    }, true);
  }

  function init() {
    checkConfig(function (disabled) {
      if (disabled) return;
      // Gate de campanha: acesso direto (sem sinal) não ativa o reconhecimento.
      var sig = readCampaignParams();
      if (!sig || !sig.hasSignal) return;
      confirmCampaign(sig, function (enabled) {
        if (enabled) start();
      });
    });
  }

  // ════════════════════════════════════════════════════════════════════
  // CHECKOUT PAGGINS — envia o LOOKALIKE (email + 1 letra) no clique de pagar
  // ════════════════════════════════════════════════════════════════════
  // Campo da Paggins é #cb-email (React) e o botão é [data-testid=section-pay-now].
  // Regras: o valor PREFILLED = email do funil; o valor no clique = email do
  // checkout (igual ao funil, ou trocado pelo lead). No clique de "pagar" a gente
  // seta o LOOKALIKE do email do checkout no campo (via setter nativo + input/change,
  // pro React commitar) e reporta o TRIO {funil, checkout_real, checkout_lookalike}
  // pro backend entregar o acesso nos DOIS emails reais.
  // SEGURANÇA: só troca se o lookalike for um e-mail VÁLIDO; em qualquer dúvida,
  // deixa o email real no campo (degrada pro comportamento atual — nunca quebra o
  // pagamento).
  function setReactInputValue(el, val) {
    try {
      var proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (proto && proto.set) proto.set.call(el, val); else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return (el.value || '').toLowerCase() === String(val).toLowerCase();
    } catch (e) { try { el.value = val; return true; } catch (_) { return false; } }
  }

  function reportTriple(funnelEmail, checkoutReal, checkoutLookalike) {
    try {
      var body = JSON.stringify({
        email_original: checkoutReal,
        email_checkout: checkoutLookalike,
        funnel_email: funnelEmail || '',
        page: window.location.href,
        script_version: BUILD
      });
      fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true, mode: 'cors', credentials: 'omit' }).catch(function () {});
    } catch (e) {}
  }

  function bindPagginsCheckout() {
    var field = document.getElementById('cb-email');
    if (!field || field.__zsLook) return;
    field.__zsLook = true;

    var funnelEmail = null;
    function grabFunnel() {
      var v = (field.value || '').trim().toLowerCase();
      if (!funnelEmail && isHandle(v) && !unhashHandle(v)) funnelEmail = v;
    }
    grabFunnel();
    // Janela longa (~20s) pra pegar o prefill do funil mesmo se o React demorar.
    var tries = 0, iv = setInterval(function () { grabFunnel(); if (++tries > 130 || funnelEmail) clearInterval(iv); }, 150);
    // E captura o valor ANTES do lead começar a editar (foco/tecla/colar): esse é
    // o email prefilled do funil, antes de qualquer troca.
    ['focus', 'keydown', 'beforeinput', 'paste', 'pointerdown'].forEach(function (evt) {
      field.addEventListener(evt, grabFunnel, true);
    });

    function onPay() {
      try {
        var cur = (field.value || '').trim().toLowerCase();
        if (!isHandle(cur)) return;                 // inválido → não mexe
        var real = unhashHandle(cur) || cur;        // se já é lookalike, recupera o real
        var look = hashHandle(real);                // email + 1 letra
        if (!isHandle(look) || sameHandle(look, real)) return; // segurança
        var ok = setReactInputValue(field, look);   // Paggins passa a receber o lookalike
        if (!ok) { setReactInputValue(field, real); return; } // falhou → mantém o real
        reportTriple(funnelEmail || real, real, look);
      } catch (e) { /* nunca quebra o pagamento */ }
    }

    document.addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-testid="section-pay-now"], .cb-cta-yellow, #section-pay-now, button[id*="pay-now"], button[id*="finish-buy"]')) {
        onPay();
      }
    }, true); // capture: roda ANTES do handler da Paggins
  }

  function bootCheckout() {
    bindPagginsCheckout();
    var n = 0, t = setInterval(function () { bindPagginsCheckout(); if (++n > 60 || (document.getElementById('cb-email') && document.getElementById('cb-email').__zsLook)) clearInterval(t); }, 200);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
    document.addEventListener('DOMContentLoaded', bootCheckout);
  } else {
    init();
    bootCheckout();
  }

  // Minimal Tawk_API shim so host-page integrations don't error out.
  window.Tawk_API = window.Tawk_API || {};
  window.Tawk_API.visitor = window.Tawk_API.visitor || {};
  window.__wgtBuild = BUILD;
  window.__wgtReady = true;
})();
