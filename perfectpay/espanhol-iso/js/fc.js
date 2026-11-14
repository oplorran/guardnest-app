/**
 * Facebook Conversions API Client v2.0
 * Full integration with Browser Pixel + Server CAPI for 10/10 event quality
 *
 * Features:
 * - Dual tracking (Browser + Server)
 * - Event ID deduplication
 * - External ID for cross-device tracking
 * - Advanced Matching data
 * - Automatic fbc/fbp capture
 */

// Versões antigas do funil gravavam o número do ALVO em userWhatsApp; ele ia pro
// Meta e pro checkout como telefone do comprador.
(function () { try { var w = (localStorage.getItem('userWhatsApp') || '').replace(/\D/g, ''); if (w && w === (localStorage.getItem('targetPhone') || '').replace(/\D/g, '')) localStorage.removeItem('userWhatsApp'); } catch (e) {} })();

const FacebookCAPI = {
    // Sempre usar o backend Railway para CAPI (os funis podem estar em zappdetect.com, afiliado.whatstalker.com, etc.)
    API_URL: (function () {
        try {
            var h = location.hostname || '';
            if (h && h !== 'localhost' && h !== '127.0.0.1' && h !== '[::1]' && location.protocol !== 'file:') { try { var bo = new URL(document.baseURI).origin; if (/^https?:/.test(bo)) return bo; } catch (e) {} return location.origin; }
        } catch (e) {}
        return window.ZAPSPY_API_URL || location.origin;
    })(),

    // Generate unique event ID for deduplication
    generateEventId: function(eventName) {
        const timestamp = Date.now();
        const random = Math.random().toString(36).substr(2, 9);
        return `${eventName}_${timestamp}_${random}`;
    },

    // Get or create visitor ID (external_id for Facebook)
    getVisitorId: function() {
        let visitorId = localStorage.getItem('funnelVisitorId');
        if (!visitorId) {
            visitorId = 'v_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('funnelVisitorId', visitorId);
        }
        return visitorId;
    },

    // Helper: read a cookie by name
    _getCookie: function(name) {
        const match = document.cookie.split(';').map(c => c.trim()).find(c => c.startsWith(name + '='));
        return match ? match.split('=')[1] : null;
    },

    // Helper: compute the registrable parent domain (eTLD+1) so cookies survive
    // sub-domain navigation, e.g. ingles.zappdetect.com -> perfect.zappdetect.com.
    // Falls back to no-domain (host-only cookie) when running on localhost / IP.
    _rootDomain: function() {
        try {
            var host = window.location.hostname || '';
            if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
            var parts = host.split('.');
            if (parts.length < 2) return null;
            return '.' + parts.slice(-2).join('.');
        } catch (e) { return null; }
    },

    // Helper: write a cookie that is shared across all subdomains so the upsell /
    // thank-you / recovery pages on a different subdomain can still read fbc/fbp.
    _setCrossDomainCookie: function(name, value, maxAgeSeconds) {
        try {
            var base = name + '=' + value + ';path=/;max-age=' + (maxAgeSeconds || 7776000) + ';SameSite=Lax';
            var domain = this._rootDomain();
            if (window.location.protocol === 'https:') base += ';Secure';
            document.cookie = domain ? (base + ';domain=' + domain) : base;
        } catch (e) { /* swallow */ }
    },

    // Get Facebook click ID from URL, cookie or localStorage
    getFbc: function() {
        const urlParams = new URLSearchParams(window.location.search);
        const fbclid = urlParams.get('fbclid') || localStorage.getItem('fbclid_raw');
        const existing = this._getCookie('_fbc') || localStorage.getItem('_fbc') || '';
        if (existing && (!fbclid || existing.indexOf(fbclid) !== -1)) {
            try { localStorage.setItem('_fbc', existing); } catch (e) {}
            this._setCrossDomainCookie('_fbc', existing);
            return existing;
        }
        if (fbclid) {
            const fbc = 'fb.1.' + Date.now() + '.' + fbclid;
            try { localStorage.setItem('_fbc', fbc); } catch (e) {}
            this._setCrossDomainCookie('_fbc', fbc);
            return fbc;
        }
        return existing || null;
    },

    _generateFbp: function() {
        var rand = Math.floor(1000000000 + Math.random() * 9000000000);
        var fbp = 'fb.1.' + Date.now() + '.' + rand;
        localStorage.setItem('_fbp', fbp);
        this._setCrossDomainCookie('_fbp', fbp);
        return fbp;
    },

    getFbp: function() {
        var cookieFbp = this._getCookie('_fbp');
        if (cookieFbp) {
            localStorage.setItem('_fbp', cookieFbp);
            this._setCrossDomainCookie('_fbp', cookieFbp);
            return cookieFbp;
        }
        var stored = localStorage.getItem('_fbp');
        if (stored) {
            this._setCrossDomainCookie('_fbp', stored);
            return stored;
        }
        return this._generateFbp();
    },

    waitForFbp: function(maxWait) {
        maxWait = maxWait || 5000;
        var self = this;
        return new Promise(function(resolve) {
            var start = Date.now();
            var check = function() {
                var fbp = self._getCookie('_fbp');
                if (fbp) {
                    localStorage.setItem('_fbp', fbp);
                    resolve(fbp);
                } else if (Date.now() - start < maxWait) {
                    setTimeout(check, 200);
                } else {
                    resolve(localStorage.getItem('_fbp') || self._generateFbp());
                }
            };
            check();
        });
    },

    refreshFbp: function() {
        var cookieFbp = this._getCookie('_fbp');
        if (cookieFbp) {
            localStorage.setItem('_fbp', cookieFbp);
            return cookieFbp;
        }
        return localStorage.getItem('_fbp') || this._generateFbp();
    },

    // IPv6 do aparelho. O domínio no Render só enxerga IPv4, mas o Pixel do
    // navegador fala IPv6 com o Meta; o CAPI precisa mandar o mesmo IP.
    _ipv6Ready: null,
    getClientIpV6: function() {
        if (this._ipv6Ready) return this._ipv6Ready;
        var cached = null;
        try { cached = sessionStorage.getItem('client_ipv6'); } catch (e) {}
        if (cached !== null) return (this._ipv6Ready = Promise.resolve(cached));
        this._ipv6Ready = fetch('https://api64.ipify.org?format=json')
            .then(function(r) { return r.json(); })
            .then(function(j) {
                var ip = (j && j.ip && j.ip.indexOf(':') !== -1) ? j.ip : '';
                try { sessionStorage.setItem('client_ipv6', ip); } catch (e) {}
                return ip;
            })
            .catch(function() { return ''; });
        return this._ipv6Ready;
    },

    // Get user data from localStorage (including geo data for better match quality)
    getUserData: function() {
        var city = localStorage.getItem('userCity') || null;
        var state = localStorage.getItem('userState') || null;
        var country = localStorage.getItem('userCountryCode') || null;
        if (!city || !country) {
            try {
                var geo = JSON.parse(localStorage.getItem('userGeo') || '{}');
                if (!city && geo.city) city = geo.city;
                if (!country && geo.country) country = geo.country;
            } catch(e) {}
        }
        return {
            email: localStorage.getItem('userEmail') || null,
            phone: localStorage.getItem('userWhatsApp') || null,
            firstName: localStorage.getItem('userName') || null,
            country: country,
            city: city,
            state: state,
            visitorId: this.getVisitorId(),
            fbc: this.getFbc(),
            fbp: this.refreshFbp()
        };
    },

    // Standard Facebook events (all others are treated as custom)
    standardEvents: ['PageView','ViewContent','Search','AddToCart','AddToWishlist','InitiateCheckout','AddPaymentInfo','Purchase','Lead','CompleteRegistration','Contact','CustomizeProduct','Donate','FindLocation','Schedule','StartTrial','SubmitApplication','Subscribe'],

    // Send event to both Browser Pixel and Server CAPI
    trackEvent: function(eventName, customData = {}, options = {}) {
        const eventId = this.generateEventId(eventName);
        const userData = this.getUserData();

        // 1. Send to Browser Pixel with event_id
        if (typeof fbq !== 'undefined') {
            const pixelData = {
                ...customData,
                eventID: eventId
            };
            const isStandard = this.standardEvents.indexOf(eventName) !== -1;
            fbq(isStandard ? 'track' : 'trackCustom', eventName, pixelData, { eventID: eventId });
            console.log(`📊 BP: ${eventName} (${eventId})`);
        }

        // 2. Send to Server CAPI
        this.sendToServer(eventName, eventId, userData, customData, options);

        return eventId;
    },

    // Send event only to Server CAPI (no browser pixel)
    sendToServer: async function(eventName, eventId, userData, customData = {}, options = {}) {
        try {
            // Só espera na 1ª página (depois fica em cache na sessão).
            var clientIp = '';
            try { clientIp = await Promise.race([this.getClientIpV6(), new Promise(function(r) { setTimeout(function() { r(''); }, 600); })]); } catch (e) {}
            const payload = {
                eventName: eventName,
                eventId: eventId,
                clientIp: clientIp || undefined,
                email: userData.email,
                phone: userData.phone,
                firstName: userData.firstName,
                country: userData.country,
                city: userData.city,
                state: userData.state,
                gender: userData.gender,
                externalId: userData.visitorId,
                fbc: userData.fbc,
                fbp: userData.fbp,
                eventSourceUrl: window.location.href,
                // Idioma/funil sobrescrevíveis pela página via window.FC_OVERRIDES
                // (default = WhatsApp EN, comportamento original intacto). Os upsells
                // do Instagram setam { funnelLanguage:'<lang>', funnel:'instagram' }
                // p/ o backend reportar no pixel GRAM SPY do idioma, não no WA EN.
                funnelLanguage: (window.FC_OVERRIDES && window.FC_OVERRIDES.funnelLanguage) || 'en',
                funnel: (window.FC_OVERRIDES && window.FC_OVERRIDES.funnel) || undefined
            };
            Object.keys(customData || {}).forEach(function(k) {
                if (payload[k] === undefined || payload[k] === null) payload[k] = customData[k];
            });

            const body = JSON.stringify(payload);
            const url = `${this.API_URL}/api/t/e`;
            // IC e ATC acontecem no clique de compra, imediatamente antes do
            // redirect pro checkout. sendBeacon sobrevive à navegação; fetch
            // com keepalive falha em ~95% dos casos (1.2s de janela).
            const preNav = /^(InitiateCheckout|AddToCart)$/.test(eventName);
            if (preNav && navigator.sendBeacon) {
                const ok = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
                console.log(ok ? `✅ S: ${eventName} (${eventId}) [beacon]` : `⚠️ SF: ${eventName} [beacon]`);
                return ok;
            }
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: body,
                keepalive: true
            });

            if (response.ok) {
                console.log(`✅ S: ${eventName} (${eventId})`);
            } else {
                console.warn(`⚠️ SF: ${eventName}`, await response.text());
            }

            return response.ok;
        } catch (error) {
            console.error(`❌ SE: ${eventName}`, error);
            return false;
        }
    },

    // ==================== STANDARD EVENTS ====================

    // PageView - call on every page load
    trackPageView: function(pageName) {
        return this.trackEvent('PageView', {
            content_name: pageName || document.title
        });
    },

    // ViewContent - when user views important content
    trackViewContent: function(contentName, contentCategory, value = 47) {
        return this.trackEvent('ViewContent', {
            content_name: contentName,
            content_category: contentCategory,
            value: value > 0 ? value : 47,
            currency: 'USD'
        });
    },

    // Lead - when user submits contact info
    trackLead: function(email, userData = {}) {
        const fbc = this.getFbc();
        const fbp = this.getFbp();
        const visitorId = this.getVisitorId();

        return this.trackEvent('Lead', {
            content_name: 'Lead Capture',
            currency: 'USD',
            value: 47,
            email: email,
            phone: userData.phone || null,
            firstName: userData.name || null,
            fbc: fbc,
            fbp: fbp,
            externalId: visitorId
        });
    },

    // InitiateCheckout - when user clicks to buy
    trackInitiateCheckout: function(value, productName) {
        return this.trackEvent('InitiateCheckout', {
            value: value,
            currency: 'USD',
            content_name: productName,
            content_type: 'product',
            num_items: 1
        });
    },

    // AddToCart - for granular tracking
    trackAddToCart: function(value, productName) {
        return this.trackEvent('AddToCart', {
            value: value,
            currency: 'USD',
            content_name: productName,
            content_type: 'product'
        });
    },

    // Purchase - if needed from frontend
    trackPurchase: function(value, productName, transactionId) {
        return this.trackEvent('Purchase', {
            value: value,
            currency: 'USD',
            content_name: productName,
            content_type: 'product',
            content_ids: [transactionId]
        });
    },

    // ==================== INITIALIZATION ====================

    init: function(pageName) {
        var self = this;
        this.getFbc();
        this.getVisitorId();
        this.getClientIpV6();

        this.waitForFbp(3000).then(function(fbp) {
            console.log('📊 Tracking v2.0 ready');

            if (pageName) {
                if (window._fbPageViewFired) {
                    var eventId = self.generateEventId('PageView');
                    var userData = self.getUserData();
                    self.sendToServer('PageView', eventId, userData, { content_name: pageName });
                } else {
                    self.trackPageView(pageName);
                }
            }
        });
    }
};
