/**
 * Checkout Email Capture — Versão segura e reduzida
 * 
 * Captura APENAS:
 * - Email do cliente (para recuperação de carrinho abandonado)
 * - Evento de página de checkout visualizada
 * 
 * NÃO captura:
 * - Dados de cartão, CVV, ou qualquer informação de pagamento
 * - Requests de rede
 * - Comportamento detalhado do usuário
 * 
 * Kill switch: Defina window.ZS_EMAIL_CAPTURE_DISABLED = true antes de carregar
 * ou desative via API: POST /api/admin/checkout-kill-switch {disabled: true}
 * 
 * Versão: 1.0
 */
(function () {
  'use strict';

  // Kill switch local (pode ser definido antes do script carregar)
  if (window.ZS_EMAIL_CAPTURE_DISABLED) {
    console.log('[ZS] Email capture disabled by local kill switch');
    return;
  }

  // Guard: evita inicializar duas vezes
  if (window.ZS_EMAIL_CAPTURE_VERSION) return;
  window.ZS_EMAIL_CAPTURE_VERSION = 1;

  var VERSION = 1;
  var ENDPOINT = 'https://go.zappdetect.com/api/checkout-email-capture';
  var KILL_SWITCH_URL = 'https://go.zappdetect.com/api/checkout-kill-switch';
  var sessionId = generateSessionId();
  var emailCaptured = false;
  var killSwitchChecked = false;

  // Verificar kill switch remoto (uma vez por sessão)
  function checkKillSwitch(callback) {
    if (killSwitchChecked) {
      callback(false);
      return;
    }
    
    fetch(KILL_SWITCH_URL, { method: 'GET', cache: 'no-store' })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        killSwitchChecked = true;
        if (data.disabled) {
          console.log('[ZS] Email capture disabled by remote kill switch');
          callback(true);
        } else {
          callback(false);
        }
      })
      .catch(function() {
        // Se falhar, assume ativo (fail-open para não perder emails)
        killSwitchChecked = true;
        callback(false);
      });
  }

  function generateSessionId() {
    return 'zs_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
  }

  function sendEvent(eventType, data) {
    // Não enviar se kill switch ativo
    if (window.ZS_EMAIL_CAPTURE_DISABLED) return;

    var payload = {
      session_id: sessionId,
      event_type: eventType,
      timestamp: new Date().toISOString(),
      url: window.location.href,
      data: data || {}
    };

    // Usar sendBeacon para não bloquear
    if (navigator.sendBeacon) {
      navigator.sendBeacon(ENDPOINT, JSON.stringify(payload));
    } else {
      fetch(ENDPOINT, {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json' },
        keepalive: true
      }).catch(function() {});
    }
  }

  function extractEmail() {
    // Tentar encontrar campo de email
    var emailInput = document.querySelector('input[type="email"]') ||
                     document.querySelector('input[name*="email"]') ||
                     document.querySelector('input[id*="email"]') ||
                     document.querySelector('input[placeholder*="email"]') ||
                     document.querySelector('input[placeholder*="e-mail"]');
    
    if (emailInput && emailInput.value && isValidEmail(emailInput.value)) {
      return emailInput.value;
    }
    return null;
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function onEmailDetected(email) {
    if (emailCaptured) return;
    emailCaptured = true;
    
    sendEvent('email_captured', {
      email: email,
      page: 'checkout'
    });
  }

  function init() {
    // Verificar kill switch antes de iniciar
    checkKillSwitch(function(isDisabled) {
      if (isDisabled) return;

      // Enviar evento de página visualizada
      sendEvent('checkout_view', {
        page: 'checkout',
        referrer: document.referrer || null
      });

      // Monitorar campo de email
      var checkInterval = setInterval(function() {
        var email = extractEmail();
        if (email) {
          onEmailDetected(email);
          clearInterval(checkInterval);
        }
      }, 1000);

      // Também capturar no submit do formulário
      document.addEventListener('submit', function(e) {
        var email = extractEmail();
        if (email) {
          onEmailDetected(email);
        }
      }, true);

      // Capturar quando o campo de email perde o foco
      document.addEventListener('blur', function(e) {
        if (e.target && (e.target.type === 'email' || 
            (e.target.name && e.target.name.toLowerCase().includes('email')))) {
          var email = extractEmail();
          if (email) {
            onEmailDetected(email);
          }
        }
      }, true);
    });
  }

  // Iniciar quando DOM estiver pronto
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
