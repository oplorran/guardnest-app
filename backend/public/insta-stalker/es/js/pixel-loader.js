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
            console.warn('⚠️ Pixel ID not configured. Set INSTA_PIXEL_ID_ES in environment.');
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

    // Track custom events
    window.trackInstaEvent = function(eventName, params = {}) {
        if (typeof fbq !== 'undefined') {
            fbq('track', eventName, params);
            console.log('📊 Event tracked:', eventName, params);
        }
    };

    // Track ViewContent (when user searches a profile)
    window.trackProfileSearch = function(username) {
        window.trackInstaEvent('ViewContent', {
            content_name: 'Profile Search',
            content_category: 'Instagram Stalker',
            content_ids: [username],
            content_type: 'profile'
        });
    };

    // Track Lead (when user sees feed/direct)
    window.trackLead = function(username) {
        window.trackInstaEvent('Lead', {
            content_name: 'Profile Viewed',
            content_category: 'Instagram Stalker',
            content_ids: [username]
        });
    };

    // Track InitiateCheckout (when user goes to CTA)
    window.trackInitiateCheckout = function(username, value = 0) {
        window.trackInstaEvent('InitiateCheckout', {
            content_name: 'Checkout Started',
            content_category: 'Instagram Stalker',
            content_ids: [username],
            value: value,
            currency: 'USD'
        });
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

    // Send CAPI event (server-side)
    window.sendCAPIEvent = async function(eventName, customData = {}) {
        try {
            const getCookie = (name) => {
                const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
                return match ? match[2] : null;
            };

            await fetch(`${API_BASE}/capi`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    event_name: eventName,
                    language: LANGUAGE,
                    user_data: {
                        fbc: getCookie('_fbc'),
                        fbp: getCookie('_fbp'),
                        external_id: localStorage.getItem('visitor_id')
                    },
                    custom_data: customData
                })
            });
            console.log('📡 CAPI event sent:', eventName);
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
