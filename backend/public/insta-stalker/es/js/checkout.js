/**
 * Checkout Integration - Insta Stalker
 * Integrates with PerfectPay checkout and tracks conversions
 */

(function() {
    'use strict';

    const API_BASE = '/api/insta';
    const LANGUAGE = 'es';

    // Get checkout URL from config
    async function getCheckoutUrl() {
        if (window.INSTA_CHECKOUT_URL && !window.INSTA_CHECKOUT_URL.includes('YOUR_')) {
            return window.INSTA_CHECKOUT_URL;
        }

        try {
            const res = await fetch(`${API_BASE}/config`);
            const config = await res.json();
            const url = LANGUAGE === 'es' ? config.checkout_url_es : config.checkout_url_en;
            return url;
        } catch (e) {
            console.warn('Failed to get checkout URL:', e);
            return null;
        }
    }

    // Build checkout URL with tracking parameters
    function buildCheckoutUrl(baseUrl, username) {
        if (!baseUrl || baseUrl.includes('YOUR_')) {
            console.error('❌ Checkout URL not configured! Set INSTA_CHECKOUT_URL_ES in environment.');
            return null;
        }

        const url = new URL(baseUrl);
        
        // Add visitor tracking
        const visitorId = localStorage.getItem('visitor_id');
        if (visitorId) {
            url.searchParams.set('vid', visitorId);
            // `sck` sobrevive à sobrescrita do `src` por afiliados -> match confiável.
            url.searchParams.set('sck', visitorId);
        }

        // Add Instagram username searched
        if (username) {
            url.searchParams.set('insta_user', username);
        }

        // Pré-preenche nome/email/telefone do lead (garante match por email).
        try {
            const lsName = localStorage.getItem('userName');
            const lsEmail = localStorage.getItem('userEmail');
            const lsPhone = localStorage.getItem('userWhatsApp');
            if (lsName) url.searchParams.set('name', lsName);
            if (lsEmail) url.searchParams.set('email', lsEmail);
            if (lsPhone) url.searchParams.set('phone', String(lsPhone).replace(/\D/g, ''));
        } catch (e) { /* noop */ }

        // Add UTM parameters if present
        const currentParams = new URLSearchParams(window.location.search);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(param => {
            const value = currentParams.get(param);
            if (value) url.searchParams.set(param, value);
        });

        // Add fbclid if present
        const fbclid = currentParams.get('fbclid');
        if (fbclid) url.searchParams.set('fbclid', fbclid);

        // Add fbc/fbp from cookies
        const getCookie = (name) => {
            const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
            return match ? match[2] : null;
        };
        const fbc = getCookie('_fbc');
        const fbp = getCookie('_fbp');
        if (fbc) url.searchParams.set('fbc', fbc);
        if (fbp) url.searchParams.set('fbp', fbp);

        return url.toString();
    }

    // Redirect to checkout
    window.goToCheckout = async function(username) {
        // Track InitiateCheckout event
        if (typeof trackInitiateCheckout === 'function') {
            trackInitiateCheckout(username, 27); // Default price
        }

        // Send CAPI event
        if (typeof sendCAPIEvent === 'function') {
            sendCAPIEvent('InitiateCheckout', {
                value: 27,
                currency: 'USD',
                content_ids: [username || 'unknown']
            });
        }

        // Get checkout URL
        const baseUrl = await getCheckoutUrl();
        const checkoutUrl = buildCheckoutUrl(baseUrl, username);

        if (checkoutUrl) {
            // Save to localStorage for return tracking
            localStorage.setItem('checkout_started_at', Date.now().toString());
            localStorage.setItem('checkout_username', username || '');

            // Redirect
            window.location.href = checkoutUrl;
        } else {
            console.error('❌ Checkout URL not available');
            alert('Error: Checkout no disponible. Por favor intenta de nuevo.');
        }
    };

    // Initialize checkout buttons
    function initCheckoutButtons() {
        // Find all checkout buttons by common classes/IDs
        const checkoutSelectors = [
            '[data-checkout]',
            '.checkout-btn',
            '.buy-btn',
            '.cta-button',
            '#checkout-button',
            'a[href*="perfectpay"]',
            'a[href*="checkout"]'
        ];

        checkoutSelectors.forEach(selector => {
            document.querySelectorAll(selector).forEach(btn => {
                if (btn.dataset.checkoutInitialized) return;
                btn.dataset.checkoutInitialized = 'true';

                btn.addEventListener('click', async function(e) {
                    e.preventDefault();
                    
                    // Get username from localStorage or page
                    const username = localStorage.getItem('instagram_username') ||
                                   document.querySelector('.profile-card-name')?.textContent?.replace('@', '') ||
                                   JSON.parse(localStorage.getItem('instagram_profile') || '{}').username ||
                                   'unknown';
                    
                    await goToCheckout(username);
                });
            });
        });
    }

    // Wait for DOM and initialize
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initCheckoutButtons);
    } else {
        initCheckoutButtons();
    }

    // Also run after a delay to catch dynamically added buttons
    setTimeout(initCheckoutButtons, 2000);

    console.log('✅ Checkout integration loaded');

})();
