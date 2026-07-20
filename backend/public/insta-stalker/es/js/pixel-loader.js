/**
 * Meta Pixel Loader - Insta Stalker
 * Carrega o Pixel ID do backend e inicializa o tracking
 * Com suporte a CAPI (Conversions API)
 */

(function() {
    'use strict';

    const API_BASE = '/api/insta';
    const LANGUAGE = 'es';

    // Load config from backend
    async function loadPixelConfig() {
        try {
            const res = await fetch(`${API_BASE}/config`);
            const config = await res.json();
            return config;
        } catch (e) {
            console.warn('Failed to load pixel config:', e);
            return null;
        }
    }

    // Initialize Meta Pixel
    function initPixel(pixelId) {
        if (!pixelId || pixelId.includes('YOUR_PIXEL')) {
            console.warn('⚠️ Pixel ID not configured. Set INSTA_PIXEL_ID_EN in environment.');
            return;
        }

        !function(f,b,e,v,n,t,s) {
            if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)
        }(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');

        fbq('init', pixelId);
        fbq('track', 'PageView');

        console.log('✅ Meta Pixel initialized:', pixelId);
    }

    // Gera um event_id unico p/ deduplicar Pixel (browser) x CAPI (server).
    window.newEventId = function(prefix) {
        return (prefix || 'ev') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    };

    // Track custom events. eventId (opcional) casa o evento do Pixel com o da
    // CAPI de mesmo nome -> Meta deduplica e nao conta em dobro.
    window.trackInstaEvent = function(eventName, params = {}, eventId) {
        if (typeof fbq !== 'undefined') {
            if (eventId) fbq('track', eventName, params, { eventID: eventId });
            else fbq('track', eventName, params);
            console.log('📊 Event tracked:', eventName, params, eventId ? '(id: ' + eventId + ')' : '');
        }
    };

    // Track ViewContent (when user searches a profile). eventId (opcional) casa
    // com o mesmo evento enviado via CAPI -> Meta deduplica.
    window.trackProfileSearch = function(username, eventId) {
        window.trackInstaEvent('ViewContent', {
            content_name: 'Profile Search',
            content_category: 'Instagram Stalker',
            content_ids: [username],
            content_type: 'profile'
        }, eventId);
    };

    // Track Lead (when user sees feed/direct). eventId (opcional) casa com o
    // mesmo evento enviado via CAPI -> Meta deduplica.
    window.trackLead = function(username, eventId) {
        window.trackInstaEvent('Lead', {
            content_name: 'Profile Viewed',
            content_category: 'Instagram Stalker',
            content_ids: [username]
        }, eventId);
    };

    // Track InitiateCheckout (when user goes to CTA)
    window.trackInitiateCheckout = function(username, value = 0, eventId) {
        window.trackInstaEvent('InitiateCheckout', {
            content_name: 'Checkout Started',
            content_category: 'Instagram Stalker',
            content_ids: [username],
            value: value,
            currency: 'USD'
        }, eventId);
    };

    // Track Purchase (called from checkout page)
    window.trackPurchase = function(value, currency = 'USD', transactionId = null) {
        const params = {
            value: value,
            currency: currency,
            content_category: 'Instagram Stalker'
        };
        if (transactionId) {
            params.transaction_id = transactionId;
        }
        window.trackInstaEvent('Purchase', params);
    };

    // Send CAPI event (server-side). eventId deve ser o MESMO usado no Pixel
    // para o Meta deduplicar os dois envios do mesmo evento.
    window.sendCAPIEvent = async function(eventName, customData = {}, eventId) {
        try {
            const getCookie = (name) => {
                const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
                return match ? match[2] : null;
            };

            var ls = function (k) { try { return localStorage.getItem(k) || null; } catch (e) { return null; } };

            await fetch(`${API_BASE}/capi`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // keepalive: garante que o evento (ex.: InitiateCheckout no clique
                // de comprar) seja enviado mesmo com o redirect imediato p/ checkout.
                keepalive: true,
                body: JSON.stringify({
                    event_name: eventName,
                    event_id: eventId || null,
                    event_source_url: window.location.href,
                    language: LANGUAGE,
                    user_data: {
                        fbc: getCookie('_fbc'),
                        fbp: getCookie('_fbp'),
                        external_id: ls('visitor_id'),
                        // PII capturado no step de lead-capture (quando existir).
                        // Sobe muito o match quality do InitiateCheckout/Purchase.
                        email: ls('userEmail'),
                        phone: ls('userWhatsApp') || ls('userPhone'),
                        name: ls('userName'),
                        city: ls('userCity'),
                        state: ls('userState'),
                        country: ls('userCountryCode')
                    },
                    custom_data: customData
                })
            });
            console.log('📡 CAPI event sent:', eventName, eventId ? '(id: ' + eventId + ')' : '');
        } catch (e) {
            console.warn('CAPI send failed:', e);
        }
    };

    // Get visitor ID for CAPI
    function getOrCreateVisitorId() {
        let visitorId = localStorage.getItem('visitor_id');
        if (!visitorId) {
            visitorId = 'insta_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('visitor_id', visitorId);
        }
        return visitorId;
    }

    // Initialize on load
    loadPixelConfig().then(config => {
        if (config) {
            const pixelId = LANGUAGE === 'es' ? config.pixel_id_es : config.pixel_id_en;
            initPixel(pixelId);
            
            // Store checkout URL for later use
            window.INSTA_CHECKOUT_URL = LANGUAGE === 'es' ? config.checkout_url_es : config.checkout_url_en;
            window.INSTA_CAPI_ENABLED = config.capi_enabled;
        }
        
        // Initialize visitor ID
        getOrCreateVisitorId();
    });

})();
