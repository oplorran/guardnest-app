/**
 * PerfectPay Interceptor — captura TODAS as requests de rede que a PerfectPay
 * faz durante o checkout e o 1-click upsell.
 *
 * COMO USAR: incluir temporariamente nas páginas de checkout e upsell:
 *   <script src="https://SEU-DOMINIO/js/pp-interceptor.js"></script>
 *
 * Ou injetar via console do DevTools numa compra teste:
 *   var s=document.createElement('script');s.src='/js/pp-interceptor.js';document.head.appendChild(s);
 *
 * IMPORTANTE: Remover após coletar os dados. Não é pra ficar em produção.
 */

(function ppInterceptor() {
    'use strict';

    var API = (window.ZAPSPY_API_URL || window.location.origin) + '/api/debug/pp-intercept';
    var captured = [];
    var PAGE_URL = window.location.href;

    // Extrai ppayId da URL atual
    function getPpayId() {
        try {
            var p = new URLSearchParams(window.location.search);
            return p.get('ppayId') || p.get('ppayid') || p.get('sale_code') || '';
        } catch (e) { return ''; }
    }

    function getEmail() {
        try {
            var p = new URLSearchParams(window.location.search);
            return p.get('email') || p.get('e') || '';
        } catch (e) { return ''; }
    }

    // Envia para o nosso backend (fire-and-forget)
    function send(data) {
        data.pageUrl = PAGE_URL;
        data.ppayId = getPpayId();
        data.email = getEmail();
        data.timestamp = Date.now();
        captured.push(data);

        try {
            var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
            navigator.sendBeacon(API, blob);
        } catch (e) {
            try {
                fetch(API, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(data),
                    keepalive: true
                }).catch(function() {});
            } catch (e2) {}
        }

        console.log('%c🔍 PP-INTERCEPT', 'color:#ff6b35;font-weight:bold', data.type, data.url || data.action || '', data);
    }

    // ═══════════════════════════════════════════════════════════
    // 1. INTERCEPTA fetch()
    // ═══════════════════════════════════════════════════════════
    var origFetch = window.fetch;
    window.fetch = function() {
        var args = arguments;
        var url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url ? args[0].url : '');
        var opts = args[1] || {};
        var method = (opts.method || 'GET').toUpperCase();

        // Captura headers como objeto simples
        var hdrs = {};
        try {
            if (opts.headers) {
                if (typeof opts.headers.forEach === 'function') {
                    opts.headers.forEach(function(v, k) { hdrs[k] = v; });
                } else if (typeof opts.headers === 'object') {
                    hdrs = Object.assign({}, opts.headers);
                }
            }
        } catch (e) {}

        // Captura o body
        var bodyStr = null;
        try {
            if (opts.body) {
                if (typeof opts.body === 'string') bodyStr = opts.body;
                else if (opts.body instanceof FormData) {
                    var fd = {};
                    opts.body.forEach(function(v, k) { fd[k] = typeof v === 'string' ? v : '(file)'; });
                    bodyStr = JSON.stringify(fd);
                } else if (opts.body instanceof URLSearchParams) {
                    bodyStr = opts.body.toString();
                } else {
                    bodyStr = JSON.stringify(opts.body);
                }
            }
        } catch (e) { bodyStr = '(unreadable)'; }

        // Chama o fetch original e captura a response
        return origFetch.apply(this, args).then(function(response) {
            // Clona a response para ler o body sem consumir
            var cloned = response.clone();

            // Captura response body (limitado)
            cloned.text().then(function(text) {
                send({
                    type: 'fetch',
                    url: url,
                    method: method,
                    body: bodyStr,
                    headers: hdrs,
                    responseStatus: response.status,
                    responseBody: text.slice(0, 3000),
                    responseHeaders: Object.fromEntries(response.headers.entries())
                });
            }).catch(function() {
                send({
                    type: 'fetch',
                    url: url,
                    method: method,
                    body: bodyStr,
                    headers: hdrs,
                    responseStatus: response.status,
                    responseBody: '(unreadable)'
                });
            });

            return response;
        }).catch(function(err) {
            send({
                type: 'fetch_error',
                url: url,
                method: method,
                body: bodyStr,
                headers: hdrs,
                error: err.message
            });
            throw err;
        });
    };

    // ═══════════════════════════════════════════════════════════
    // 2. INTERCEPTA XMLHttpRequest
    // ═══════════════════════════════════════════════════════════
    var origOpen = XMLHttpRequest.prototype.open;
    var origSend = XMLHttpRequest.prototype.send;
    var origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

    XMLHttpRequest.prototype.open = function(method, url) {
        this._pp = { method: method, url: url, headers: {} };
        return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.setRequestHeader = function(key, value) {
        if (this._pp) this._pp.headers[key] = value;
        return origSetHeader.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function(body) {
        var self = this;
        var info = this._pp || {};

        // Captura body
        var bodyStr = null;
        try {
            if (body instanceof FormData) {
                var fd = {};
                body.forEach(function(v, k) { fd[k] = typeof v === 'string' ? v : '(file)'; });
                bodyStr = JSON.stringify(fd);
            } else if (body) {
                bodyStr = String(body).slice(0, 5000);
            }
        } catch (e) {}

        // Escuta a response
        this.addEventListener('load', function() {
            send({
                type: 'xhr',
                url: info.url,
                method: info.method,
                body: bodyStr,
                headers: info.headers,
                responseStatus: self.status,
                responseBody: (self.responseText || '').slice(0, 3000)
            });
        });

        this.addEventListener('error', function() {
            send({
                type: 'xhr_error',
                url: info.url,
                method: info.method,
                body: bodyStr,
                headers: info.headers,
                error: 'network_error'
            });
        });

        return origSend.apply(this, arguments);
    };

    // ═══════════════════════════════════════════════════════════
    // 3. INTERCEPTA form submits
    // ═══════════════════════════════════════════════════════════
    document.addEventListener('submit', function(e) {
        var form = e.target;
        if (!form || !form.tagName || form.tagName !== 'FORM') return;

        var formData = {};
        try {
            var fd = new FormData(form);
            fd.forEach(function(v, k) {
                // Mascarar dados sensíveis
                var kl = k.toLowerCase();
                if (kl.includes('card') || kl.includes('cvv') || kl.includes('cvc') || kl.includes('security')) {
                    formData[k] = v ? '***' + String(v).slice(-4) : '';
                } else if (kl.includes('password') || kl.includes('senha')) {
                    formData[k] = '***';
                } else {
                    formData[k] = typeof v === 'string' ? v : '(file)';
                }
            });
        } catch (e) {}

        send({
            type: 'form_submit',
            action: form.action || '',
            method: (form.method || 'GET').toUpperCase(),
            formData: formData,
            formId: form.id || null,
            formClass: form.className || null
        });
    }, true);

    // ═══════════════════════════════════════════════════════════
    // 4. INTERCEPTA cliques em botões de compra
    // ═══════════════════════════════════════════════════════════
    document.addEventListener('click', function(e) {
        var el = e.target;
        if (!el) return;

        // Sobe até 3 níveis pra pegar o botão (o click pode ser no texto dentro do botão)
        for (var i = 0; i < 4 && el; i++) {
            if (el.tagName === 'BUTTON' || el.tagName === 'A' || (el.getAttribute && el.getAttribute('role') === 'button')) {
                var text = (el.textContent || '').trim().slice(0, 80);
                var href = el.href || el.getAttribute('data-href') || '';
                var onclick = el.getAttribute('onclick') || '';

                // Só loga cliques "interessantes" (botões de compra, links da PP, etc)
                if (text.match(/buy|comprar|finalizar|sim|yes|quero|want|aceitar|accept|pagar|pay/i)
                    || href.includes('centerpag')
                    || href.includes('perfectpay')
                    || onclick.includes('__pa')
                    || onclick.includes('__pb')
                    || el.classList.contains('btn-mega')
                    || el.id === 'finish-buy-btn') {

                    send({
                        type: 'buy_click',
                        text: text,
                        href: href,
                        onclick: onclick.slice(0, 300),
                        id: el.id || null,
                        classes: el.className || null,
                        tagName: el.tagName
                    });
                }
                break;
            }
            el = el.parentElement;
        }
    }, true);

    // ═══════════════════════════════════════════════════════════
    // 5. CAPTURA funções globais da PerfectPay (__pa, __pb)
    // ═══════════════════════════════════════════════════════════

    // A PerfectPay injeta __pa() (buy) e __pb() (decline) nas páginas de upsell.
    // Vamos wrappear pra capturar quando são chamadas.
    function wrapPPFunction(name) {
        var check = setInterval(function() {
            if (typeof window[name] === 'function' && !window[name].__ppWrapped) {
                var orig = window[name];
                window[name] = function() {
                    send({
                        type: 'pp_function_call',
                        functionName: name,
                        args: Array.from(arguments).map(function(a) {
                            try { return JSON.stringify(a); } catch (e) { return String(a); }
                        })
                    });
                    return orig.apply(this, arguments);
                };
                window[name].__ppWrapped = true;
                console.log('%c🔍 PP-INTERCEPT', 'color:#ff6b35;font-weight:bold', 'Wrapped', name + '()');
            }
        }, 500);
        // Para de verificar depois de 30s
        setTimeout(function() { clearInterval(check); }, 30000);
    }

    wrapPPFunction('__pa');
    wrapPPFunction('__pb');

    // ═══════════════════════════════════════════════════════════
    // 6. CAPTURA postMessage (comunicação iframe<->parent)
    // ═══════════════════════════════════════════════════════════
    window.addEventListener('message', function(event) {
        // Filtra só mensagens que podem ser da PerfectPay
        var data = event.data;
        if (!data) return;
        var str = typeof data === 'string' ? data : JSON.stringify(data);
        if (str.length < 5) return;

        // Captura se parecer relevante (payment, card, token, charge, sale, etc)
        if (/pay|card|token|charge|sale|transaction|approved|refused|3ds|cvv|amount|customer/i.test(str)) {
            send({
                type: 'postMessage',
                origin: event.origin,
                data: str.slice(0, 3000)
            });
        }
    });

    // ═══════════════════════════════════════════════════════════
    // 7. CAPTURA cookies relevantes
    // ═══════════════════════════════════════════════════════════
    try {
        var cookies = document.cookie.split(';').map(function(c) { return c.trim(); });
        var relevant = cookies.filter(function(c) {
            return /pp_|sale|token|session|cart|customer|charge|centerpag|perfectpay/i.test(c);
        });
        if (relevant.length) {
            send({
                type: 'cookies',
                cookies: relevant
            });
        }
    } catch (e) {}

    // ═══════════════════════════════════════════════════════════
    // 8. Dump de variáveis globais da PerfectPay
    // ═══════════════════════════════════════════════════════════
    setTimeout(function() {
        var globals = {};
        var keys = ['__ppConfig', '__ppData', '__ppSale', '__ppCustomer', '__ppToken',
                    'ppayConfig', 'ppayData', 'paymentConfig', 'saleData', 'customerData',
                    'checkoutConfig', 'PP_CONFIG', 'PP_DATA', 'SALE_CODE', 'TRANSACTION_TOKEN',
                    '__pa', '__pb', 'centerpagConfig'];

        keys.forEach(function(k) {
            if (window[k] !== undefined) {
                try {
                    globals[k] = typeof window[k] === 'function'
                        ? '(function) ' + window[k].toString().slice(0, 500)
                        : JSON.stringify(window[k]).slice(0, 1000);
                } catch (e) {
                    globals[k] = '(unserializable)';
                }
            }
        });

        // Busca data attributes relevantes nos scripts
        var scripts = document.querySelectorAll('script[data-sale], script[data-token], script[data-customer]');
        scripts.forEach(function(s, i) {
            var attrs = {};
            Array.from(s.attributes).forEach(function(a) {
                if (a.name.startsWith('data-')) attrs[a.name] = a.value;
            });
            if (Object.keys(attrs).length) globals['script_data_' + i] = JSON.stringify(attrs);
        });

        if (Object.keys(globals).length) {
            send({ type: 'globals', globals: globals });
        }
    }, 3000);

    // Expõe pra debug no console
    window.__ppCaptured = captured;

    console.log(
        '%c🔍 PP-INTERCEPTOR v1.0 ATIVO',
        'color:#fff;background:#ff6b35;padding:4px 12px;border-radius:4px;font-weight:bold;font-size:14px',
        '\nCapturando: fetch, XHR, form submit, postMessage, __pa()/__pb(), cookies, globals',
        '\nVer dados capturados: window.__ppCaptured'
    );
})();
