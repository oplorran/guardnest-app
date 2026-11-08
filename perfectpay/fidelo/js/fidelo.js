/* ==========================================================================
   Fidelo — lógica de fluxo compartilhada entre as telas.
   Preserva UTMs/token entre etapas, guarda estado, gera números
   determinísticos do alvo e monta o checkout PerfectPay com tracking.
   ========================================================================== */
(function () {
    var CHECKOUT_BASE = 'https://go.centerpag.com/';
    // 08/11: CTA aponta pro checkout PPU38CPQ3N9 (go.centerpag.com/PPU38CPQ3N9)
    var CHECKOUT_CODES = { basic: 'PPU38CPQ3N9', complete: 'PPU38CPQ3N9' };
    var CHECKOUT_VALUE = { basic: 37, complete: 67 };

    var FH = {
        qs: function () { return window.location.search || ''; },
        hash: function () { return window.location.hash || ''; },

        go: function (page) {
            window.location.href = page + this.qs() + this.hash();
        },

        set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
        get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },

        // Garante visitor ids (mesmos usados pelo email-capture.js e pelo backend)
        ensureVisitor: function () {
            var v = this.get('funnelVisitorId');
            if (!v) { v = 'v_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9); this.set('funnelVisitorId', v); }
            var c = this.get('zap_visitor_id');
            if (!c) { c = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9); this.set('zap_visitor_id', c); }
            return v;
        },

        // Hash determinístico -> mesma "evidência" pra mesmo número/pessoa
        seed: function (str) {
            var h = 0, s = String(str || 'fidelo');
            for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) % 1000003; }
            return h;
        },
        faixa: function (seed, min, max, salt) {
            var h = (seed * 131 + (salt || 0) * 977) % 1000003;
            return min + (h % (max - min + 1));
        },

        maskPhone: function (full) {
            var s = String(full || '').replace(/[^0-9+]/g, '');
            if (s.length <= 4) return s;
            return s.slice(0, s.length - 4).replace(/[0-9]/g, '•') + s.slice(-4);
        },

        // Reaproveita a lista completa de DDIs do email-capture.js, com fallback enxuto
        countryOptions: function () {
            if (window.EmailCapture && window.EmailCapture.countryCodes) return window.EmailCapture.countryCodes;
            return '<option value="+1" selected>🇺🇸 +1</option>'
                + '<option value="+44">🇬🇧 +44</option>'
                + '<option value="+61">🇦🇺 +61</option>'
                + '<option value="+1">🇨🇦 +1</option>';
        },

        // Checkout: captura e-mail (se faltar) e redireciona pro PerfectPay com tracking
        checkout: function (tier) {
            tier = CHECKOUT_CODES[tier] ? tier : 'complete';
            var self = this;
            var email = this.get('userEmail');
            if (!email && window.EmailCapture) {
                window.EmailCapture.show(function () { self._redirectCheckout(tier); });
                return;
            }
            this._redirectCheckout(tier);
        },

        _redirectCheckout: function (tier) {
            var code = CHECKOUT_CODES[tier];
            var value = CHECKOUT_VALUE[tier];
            // Pixel + CAPI InitiateCheckout
            try {
                if (typeof fbq === 'function') {
                    var eid = 'InitiateCheckout_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
                    fbq('track', 'InitiateCheckout', { content_name: 'Fidelo VIP Access', currency: 'USD', value: value }, { eventID: eid });
                }
            } catch (e) {}
            try { if (window.FunnelTracker) FunnelTracker.track('checkout_click', { value: value }); } catch (e) {}

            var url = CHECKOUT_BASE + code + '?zs_source=Fidelo';
            var camp = this.get('utm_campaign') || 'fidelo';
            url += '&zs_funnel=' + encodeURIComponent(camp);
            ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
                var v = FH.get(k); if (v) url += '&' + k + '=' + encodeURIComponent(v);
            });
            var em = this.get('userEmail'); if (em) url += '&email=' + encodeURIComponent(em);
            var nm = this.get('userName'); if (nm) url += '&name=' + encodeURIComponent(nm);
            window.location.href = url;
        }
    };

    // Captura UTMs da URL logo na entrada (mesmo contrato do tracking-utils)
    try {
        var params = new URLSearchParams(window.location.search);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
            if (params.get(k)) FH.set(k, params.get(k));
        });
    } catch (e) {}

    window.FH = FH;
})();
