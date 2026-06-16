/**
 * Funnel Tracker - Compatible with Drop-off System
 * Sends events with the exact names expected by /api/admin/funnel/dropoff
 */
(function() {
    'use strict';

    const API_BASE = '/api/t';
    const HEARTBEAT_INTERVAL = 30000;
    const STORAGE_KEY = 'zap_visitor_id';

    // Detect funnel language from URL
    function detectLanguage() {
        const path = window.location.pathname.toLowerCase();
        const host = window.location.hostname.toLowerCase();
        
        if (path.includes('/mtz-en') || host.includes('mtz-en')) return 'en';
        if (path.includes('/mtz-es') || host.includes('mtz-es')) return 'es';
        if (path.includes('/ingles') || path.includes('/en')) return 'en';
        if (path.includes('/espanhol') || path.includes('/es')) return 'es';
        if (path.includes('/portugues') || path.includes('/pt')) return 'pt';
        if (path.includes('/frances') || path.includes('/fr')) return 'fr';
        return 'en';
    }

    // Detect funnel source (mtz vs main)
    function detectSource() {
        const path = window.location.pathname.toLowerCase();
        if (path.includes('/mtz-')) return 'mtz';
        return 'main';
    }

    // Get or create visitor ID
    function getVisitorId() {
        let vid = localStorage.getItem(STORAGE_KEY);
        if (!vid) {
            vid = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem(STORAGE_KEY, vid);
        }
        return vid;
    }

    // Send event to server
    async function sendEvent(eventName, extra = {}) {
        try {
            const payload = {
                event: eventName,
                funnel: detectLanguage(),
                visitor_id: getVisitorId(),
                page_url: window.location.href,
                referrer: document.referrer,
                metadata: {
                    funnelLanguage: detectLanguage(),
                    funnelSource: detectSource(),
                    ...extra
                }
            };

            await fetch(API_BASE + '/event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            });
            console.log('📊 Event:', eventName);
        } catch (e) {}
    }

    // Auto-detect page and send appropriate event
    function autoTrack() {
        const path = window.location.pathname.toLowerCase();
        const page = path.split('/').pop()?.replace('.html', '') || 'index';

        // Map pages to events (exact names expected by Drop-off)
        if (page === 'index' || page === '' || page === 'login') {
            sendEvent('page_view_cadastro');
        } else if (page === 'dashboard') {
            sendEvent('page_view_dashboard');
        } else if (page === 'phone') {
            sendEvent('page_view_phone');
        } else if (page === 'conversas') {
            sendEvent('page_view_conversas');
        } else if (page === 'chat') {
            sendEvent('page_view_chat');
        } else if (page === 'cta-unified' || page === 'cta') {
            sendEvent('page_view_cta');
        }
    }

    // Heartbeat to keep user "online"
    async function heartbeat() {
        try {
            await fetch(API_BASE + '/heartbeat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    visitor_id: getVisitorId(),
                    funnel: detectLanguage(),
                    page_url: window.location.href
                }),
                keepalive: true
            });
        } catch (e) {}
    }

    // Public API for manual event tracking
    window.FunnelTracker = {
        // Event names matching Drop-off system
        trackEmailCaptured: () => sendEvent('email_captured'),
        trackGenderSelected: (gender) => sendEvent('gender_selected', { gender }),
        trackPhoneSubmitted: (phone) => sendEvent('phone_submitted', { phone_prefix: phone?.substring(0, 4) }),
        trackCheckoutClicked: (plan) => sendEvent('checkout_clicked', { plan }),
        trackThankYou: () => sendEvent('thankyou_view'),
        
        // Generic tracker
        track: sendEvent,
        getVisitorId: getVisitorId,
        // Push the target phone/gender onto the already-captured lead
        backfillTarget: function() { backfillTarget(); }
    };

    // Backfill the target's WhatsApp/gender onto the already-captured lead.
    // The funnel captures the email BEFORE the user enters the target number, so
    // the initial /api/leads call has no targetPhone. As soon as both pieces are
    // present in localStorage (e.g. on the page right after phone.html), push the
    // target once per value so the admin "Alvo" column is populated again.
    function backfillTarget() {
        try {
            var email = localStorage.getItem('userEmail');
            var targetPhone = localStorage.getItem('targetPhone') || '';
            if (!email || !targetPhone) return;
            if (localStorage.getItem('targetBackfilled') === targetPhone) return;
            var apiBase = window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app';
            fetch(apiBase + '/api/leads/target', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: email,
                    whatsapp: localStorage.getItem('userWhatsApp') || '',
                    targetPhone: targetPhone,
                    targetGender: localStorage.getItem('targetGender') || ''
                }),
                keepalive: true
            }).then(function() {
                try { localStorage.setItem('targetBackfilled', targetPhone); } catch (e) {}
            }).catch(function() {});
        } catch (e) {}
    }

    // Auto-track on page load
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() { autoTrack(); backfillTarget(); });
    } else {
        autoTrack();
        backfillTarget();
    }

    // Start heartbeat
    setInterval(heartbeat, HEARTBEAT_INTERVAL);
    heartbeat();
})();
