/**
 * Checkout Analytics — Tracking avançado de comportamento no checkout
 * 
 * Captura:
 * - Preenchimento de campos (timing, erros, correções)
 * - Método de pagamento selecionado
 * - Intenção de saída (exit intent)
 * - Scroll depth
 * - Hesitações e abandonos
 * - Copiar/colar em campos sensíveis
 * - Mudanças de aba/foco
 * - Tentativas de pagamento
 *
 * Instalar no checkout:
 * <script src="https://go.zappdetect.com/js/checkout-analytics.js?v=1"></script>
 *
 * Teste: window.ZS_ANALYTICS_VERSION === 1
 */
(function () {
  'use strict';

  var VERSION = 1;
  var ENDPOINT = (window.ZS_ANALYTICS && window.ZS_ANALYTICS.endpoint) ||
    'https://go.zappdetect.com/api/checkout-analytics';
  var BATCH_INTERVAL = 5000;
  var MAX_BATCH_SIZE = 20;
  var DEBUG = !!(window.ZS_ANALYTICS && window.ZS_ANALYTICS.debug);

  var sessionId = generateSessionId();
  var pageLoadTime = Date.now();
  var eventQueue = [];
  var fieldTimers = {};
  var fieldAttempts = {};
  var fieldErrors = {};
  var lastScrollDepth = 0;
  var maxScrollDepth = 0;
  var exitIntentFired = false;
  var tabHiddenAt = null;
  var tabHiddenTotal = 0;
  var paymentAttempts = 0;
  var selectedPaymentMethod = null;
  var funnelEmail = null;

  function generateSessionId() {
    return 'zs_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
  }

  function getPageContext() {
    var path = window.location.pathname;
    var isUpsell = /upsell|order[-_]?bump|oto/i.test(path) || /upsell/i.test(window.location.search);
    var isDownsell = /downsell|down[-_]?sell/i.test(path);
    return {
      url: window.location.href.split('?')[0],
      path: path,
      isUpsell: isUpsell,
      isDownsell: isDownsell,
      pageType: isDownsell ? 'downsell' : (isUpsell ? 'upsell' : 'checkout'),
      referrer: document.referrer ? document.referrer.split('?')[0] : null
    };
  }

  function getDeviceInfo() {
    var ua = navigator.userAgent || '';
    var isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
    var isIOS = /iPhone|iPad|iPod/i.test(ua);
    var isAndroid = /Android/i.test(ua);
    return {
      isMobile: isMobile,
      platform: isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop'),
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      language: navigator.language || navigator.userLanguage || 'unknown',
      touchEnabled: 'ontouchstart' in window || navigator.maxTouchPoints > 0
    };
  }

  function extractEmail() {
    var emailEl = document.getElementById('email') || document.querySelector('input[name="email"]');
    if (emailEl && emailEl.value) {
      var v = emailEl.value.trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) {
        funnelEmail = v;
        return v;
      }
    }
    var urlParams = new URLSearchParams(window.location.search);
    var paramEmail = urlParams.get('email') || urlParams.get('e');
    if (paramEmail && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(paramEmail)) {
      funnelEmail = paramEmail.toLowerCase();
      return funnelEmail;
    }
    return funnelEmail;
  }

  function log() {
    if (DEBUG && console && console.log) {
      console.log.apply(console, ['[ZS Analytics]'].concat(Array.prototype.slice.call(arguments)));
    }
  }

  function queueEvent(eventType, data) {
    var event = {
      t: eventType,
      ts: Date.now(),
      tsp: Date.now() - pageLoadTime,
      d: data || {}
    };
    eventQueue.push(event);
    log('Event queued:', eventType, data);

    if (eventQueue.length >= MAX_BATCH_SIZE) {
      flushEvents();
    }
  }

  function flushEvents() {
    if (eventQueue.length === 0) return;

    var batch = eventQueue.splice(0, MAX_BATCH_SIZE);
    var email = extractEmail();
    var payload = {
      v: VERSION,
      sid: sessionId,
      email: email,
      page: getPageContext(),
      device: getDeviceInfo(),
      events: batch,
      meta: {
        maxScroll: maxScrollDepth,
        tabHiddenMs: tabHiddenTotal,
        paymentAttempts: paymentAttempts,
        paymentMethod: selectedPaymentMethod
      }
    };

    var body = JSON.stringify(payload);

    if (navigator.sendBeacon) {
      try {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
        log('Batch sent via beacon:', batch.length, 'events');
        return;
      } catch (e) {}
    }

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body,
      keepalive: true,
      mode: 'cors',
      credentials: 'omit'
    }).catch(function () {});
    log('Batch sent via fetch:', batch.length, 'events');
  }

  function getFieldName(el) {
    if (!el) return 'unknown';
    return el.name || el.id || el.getAttribute('data-field') || el.placeholder || 'unnamed';
  }

  function getFieldType(el) {
    if (!el) return 'unknown';
    var name = getFieldName(el).toLowerCase();
    if (/email/i.test(name)) return 'email';
    if (/phone|tel|celular|telefone/i.test(name)) return 'phone';
    if (/card[-_]?number|numero/i.test(name)) return 'card_number';
    if (/cvv|cvc|security/i.test(name)) return 'cvv';
    if (/expir|validade/i.test(name)) return 'expiration';
    if (/name|nome|holder/i.test(name)) return 'name';
    if (/cpf|documento|document/i.test(name)) return 'cpf';
    if (/zip|cep|postal/i.test(name)) return 'zip';
    if (/address|endereco|street|rua/i.test(name)) return 'address';
    if (/city|cidade/i.test(name)) return 'city';
    if (/state|estado|uf/i.test(name)) return 'state';
    if (el.type === 'password') return 'password';
    if (el.type === 'checkbox') return 'checkbox';
    if (el.type === 'radio') return 'radio';
    if (el.tagName === 'SELECT') return 'select';
    return 'text';
  }

  function isPaymentField(el) {
    var type = getFieldType(el);
    return ['card_number', 'cvv', 'expiration'].includes(type);
  }

  function onFieldFocus(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    fieldTimers[name] = {
      focusTime: Date.now(),
      keystrokes: 0,
      corrections: 0,
      pasteCount: 0
    };

    queueEvent('field_focus', {
      field: name,
      type: getFieldType(field),
      hadValue: !!field.value
    });
  }

  function onFieldBlur(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    var timer = fieldTimers[name];
    var duration = timer ? Date.now() - timer.focusTime : 0;
    var hasError = field.classList.contains('is-invalid') || 
                   field.classList.contains('error') ||
                   (field.validity && !field.validity.valid);

    if (hasError) {
      fieldErrors[name] = (fieldErrors[name] || 0) + 1;
    }

    queueEvent('field_blur', {
      field: name,
      type: getFieldType(field),
      filled: !!field.value,
      valid: !hasError,
      durationMs: duration,
      keystrokes: timer ? timer.keystrokes : 0,
      corrections: timer ? timer.corrections : 0,
      pasteCount: timer ? timer.pasteCount : 0,
      errorCount: fieldErrors[name] || 0
    });
  }

  function onFieldInput(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    if (!fieldTimers[name]) {
      fieldTimers[name] = { focusTime: Date.now(), keystrokes: 0, corrections: 0, pasteCount: 0 };
    }
    fieldTimers[name].keystrokes++;

    if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') {
      fieldTimers[name].corrections++;
    }
  }

  function onFieldChange(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    var type = getFieldType(field);

    fieldAttempts[name] = (fieldAttempts[name] || 0) + 1;

    var hasError = field.classList.contains('is-invalid') ||
                   field.classList.contains('error') ||
                   (field.validity && !field.validity.valid);

    queueEvent('field_change', {
      field: name,
      type: type,
      filled: !!field.value,
      valid: !hasError,
      attempt: fieldAttempts[name],
      valueLength: (field.value || '').length
    });

    if (type === 'email') {
      extractEmail();
    }
  }

  function onPaste(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    if (!fieldTimers[name]) {
      fieldTimers[name] = { focusTime: Date.now(), keystrokes: 0, corrections: 0, pasteCount: 0 };
    }
    fieldTimers[name].pasteCount++;

    queueEvent('field_paste', {
      field: name,
      type: getFieldType(field),
      isSensitive: isPaymentField(field)
    });
  }

  function detectPaymentMethod() {
    var methods = ['credit', 'debit', 'pix', 'boleto', 'gpay', 'apple'];
    for (var i = 0; i < methods.length; i++) {
      var selector = '[data-payment="' + methods[i] + '"].active, ' +
                    '[data-method="' + methods[i] + '"].selected, ' +
                    '#payment-' + methods[i] + ':checked, ' +
                    '.payment-' + methods[i] + '.active';
      if (document.querySelector(selector)) {
        return methods[i];
      }
    }
    var pixBtn = document.querySelector('.pix-option.active, [data-payment="pix"].active, #pix:checked');
    if (pixBtn) return 'pix';
    var boletoBtn = document.querySelector('.boleto-option.active, [data-payment="boleto"].active, #boleto:checked');
    if (boletoBtn) return 'boleto';
    var creditForm = document.querySelector('#card-number, input[name="card_number"]');
    if (creditForm && document.activeElement && creditForm.closest('form') === document.activeElement.closest('form')) {
      return 'credit';
    }
    return null;
  }

  function onPaymentMethodClick(e) {
    var btn = e.target.closest('[data-payment], [data-method], .payment-method-option, .payment-type-selector');
    if (!btn) return;

    var method = btn.getAttribute('data-payment') || 
                 btn.getAttribute('data-method') ||
                 btn.textContent.toLowerCase().trim();

    if (/pix/i.test(method)) method = 'pix';
    else if (/boleto/i.test(method)) method = 'boleto';
    else if (/cart[aã]o|credit|card/i.test(method)) method = 'credit';
    else if (/gpay|google/i.test(method)) method = 'gpay';
    else if (/apple/i.test(method)) method = 'apple';

    if (method !== selectedPaymentMethod) {
      selectedPaymentMethod = method;
      queueEvent('payment_method_select', { method: method });
    }
  }

  function onBuyButtonClick(e) {
    var btn = e.target.closest(
      '#finish-buy-btn, #finish-buy-btn-desktop, button[id*="finish-buy"], ' +
      '.finish-buy-btn, .finish-buy-btn-americano, #forms-container [type="submit"], ' +
      '.gpay-button, .gpay-card-info-container, apple-pay-button, ' +
      '[id*="google-pay"], [id*="apple-pay"], [class*="apple-pay"], [class*="google-pay"]'
    );
    if (!btn) return;

    paymentAttempts++;
    selectedPaymentMethod = detectPaymentMethod() || selectedPaymentMethod;

    queueEvent('payment_attempt', {
      attempt: paymentAttempts,
      method: selectedPaymentMethod,
      email: extractEmail(),
      fieldErrors: Object.assign({}, fieldErrors),
      timeOnPage: Date.now() - pageLoadTime
    });

    flushEvents();
  }

  function onScroll() {
    var scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    var docHeight = Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight
    ) - window.innerHeight;
    var depth = docHeight > 0 ? Math.round((scrollTop / docHeight) * 100) : 0;

    if (depth > maxScrollDepth) {
      maxScrollDepth = depth;
    }

    var threshold = Math.floor(depth / 25) * 25;
    if (threshold > lastScrollDepth && threshold <= 100) {
      lastScrollDepth = threshold;
      queueEvent('scroll_depth', { depth: threshold, maxDepth: maxScrollDepth });
    }
  }

  function onExitIntent(e) {
    if (exitIntentFired) return;
    if (e.clientY <= 0 || e.clientY >= window.innerHeight) {
      exitIntentFired = true;
      queueEvent('exit_intent', {
        direction: e.clientY <= 0 ? 'top' : 'bottom',
        timeOnPage: Date.now() - pageLoadTime,
        maxScroll: maxScrollDepth,
        email: extractEmail()
      });
      flushEvents();
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      tabHiddenAt = Date.now();
      queueEvent('tab_hidden', { timeOnPage: Date.now() - pageLoadTime });
    } else {
      if (tabHiddenAt) {
        var hiddenDuration = Date.now() - tabHiddenAt;
        tabHiddenTotal += hiddenDuration;
        queueEvent('tab_visible', {
          hiddenMs: hiddenDuration,
          totalHiddenMs: tabHiddenTotal
        });
        tabHiddenAt = null;
      }
    }
  }

  function onBeforeUnload() {
    queueEvent('page_unload', {
      timeOnPage: Date.now() - pageLoadTime,
      maxScroll: maxScrollDepth,
      paymentAttempts: paymentAttempts,
      email: extractEmail(),
      tabHiddenMs: tabHiddenTotal
    });
    flushEvents();
  }

  function trackFormValidationErrors() {
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
          var el = mutation.target;
          if (el.classList.contains('is-invalid') || el.classList.contains('error')) {
            var name = getFieldName(el);
            queueEvent('validation_error', {
              field: name,
              type: getFieldType(el),
              message: el.validationMessage || null
            });
          }
        }
      });
    });

    var form = document.getElementById('forms-container') || document.querySelector('form');
    if (form) {
      observer.observe(form, {
        attributes: true,
        subtree: true,
        attributeFilter: ['class']
      });
    }
  }

  function trackOrderBump() {
    document.addEventListener('click', function (e) {
      var bump = e.target.closest('.order-bump-checkbox, [data-order-bump], input[name*="bump"]');
      if (!bump) return;

      var checked = bump.checked !== undefined ? bump.checked : bump.classList.contains('active');
      queueEvent('order_bump_toggle', {
        checked: checked,
        bumpId: bump.id || bump.name || 'unknown'
      });
    });
  }

  function trackCoupon() {
    var couponFields = document.querySelectorAll('input[name*="coupon"], input[name*="cupom"], #coupon, #cupom');
    couponFields.forEach(function (field) {
      field.addEventListener('blur', function () {
        if (field.value) {
          queueEvent('coupon_entered', {
            couponLength: field.value.length
          });
        }
      });
    });

    document.addEventListener('click', function (e) {
      var applyBtn = e.target.closest('[class*="coupon"], [class*="cupom"], button[id*="coupon"]');
      if (applyBtn && /aplicar|apply/i.test(applyBtn.textContent)) {
        queueEvent('coupon_apply_click', {});
      }
    });
  }

  function init() {
    queueEvent('page_load', {
      page: getPageContext(),
      device: getDeviceInfo(),
      email: extractEmail()
    });

    document.addEventListener('focusin', onFieldFocus, true);
    document.addEventListener('focusout', onFieldBlur, true);
    document.addEventListener('input', onFieldInput, true);
    document.addEventListener('change', onFieldChange, true);
    document.addEventListener('paste', onPaste, true);
    document.addEventListener('click', onPaymentMethodClick, true);
    document.addEventListener('click', onBuyButtonClick, true);

    window.addEventListener('scroll', debounce(onScroll, 100), { passive: true });
    document.addEventListener('mouseout', onExitIntent);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);

    trackFormValidationErrors();
    trackOrderBump();
    trackCoupon();

    setInterval(flushEvents, BATCH_INTERVAL);

    log('Initialized. Session:', sessionId);
  }

  function debounce(fn, delay) {
    var timer;
    return function () {
      var args = arguments;
      var ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, delay);
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.ZS_ANALYTICS_VERSION = VERSION;
  window.ZS_ANALYTICS_SESSION = sessionId;
  window.ZS_ANALYTICS_FLUSH = flushEvents;
})();
