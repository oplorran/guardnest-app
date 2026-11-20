/**
 * Funnel Tracker (v2) — single source of truth for funnel step events.
 *
 * IMPORTANT: the event ids emitted here MUST match the step ids the backend
 * expects in routes/admin-funnel-analytics.js (WHATSAPP_FUNNEL_STEPS). The
 * `events` map below is the contract used by the funnel pages.
 *
 * Compatibility: pages may reference either the constant
 * (FunnelTracker.events.EMAIL_CAPTURED) or pass a bare string. `sendEvent`
 * normalizes any known UPPER_SNAKE alias to its canonical id, so both work.
 */
(function() {
    'use strict';

    const API_BASE = '/api/t';
    const HEARTBEAT_INTERVAL = 30000;
    const STORAGE_KEY = 'zap_visitor_id';

    // Canonical funnel step ids — keep in sync with the backend step list.
    const EVENTS = {
        LANDING_VIEW:            'landing_view',
        EMAIL_CAPTURED:          'email_submit',
        DASHBOARD_VIEW:          'dashboard_view',
        GENDER_SELECTED:         'gender_select',
        PHONE_VIEW:              'phone_view',
        PHONE_SUBMITTED:         'phone_submit',
        HACKING_START:           'hacking_start',
        HACKING_PROFILE_FOUND:   'hacking_profile_found',
        HACKING_ANALYSIS_START:  'hacking_analysis_start',
        HACKING_COMPLETE:        'hacking_complete',
        ACCOUNT_VIEW:            'account_view',
        CONVERSAS_VIEW:          'conversas_view',
        CONVERSAS_UNLOCK_CLICK:  'conversas_unlock_click',
        CHAT_VIEW:               'chat_view',
        CTA_VIEW:                'cta_view',
        PLAN_SELECT:             'plan_select',
        TIER_SELECTED:           'plan_select',
        CHECKOUT_CLICKED:        'checkout_click',
        QUIZ_STARTED:            'quiz_start',
        QUIZ_QUESTION_ANSWERED:  'quiz_answer',
        QUIZ_COMPLETED:          'quiz_complete',
        QUIZ_CTA_CLICKED:        'quiz_cta_click',
        THANKYOU:                'thankyou_view',
        PURCHASE:                'purchase'
    };

    // Detect funnel language from URL
    function detectLanguage() {
        const path = (window.__ZS_VPATH||location.pathname).toLowerCase();
        const host = window.location.hostname.toLowerCase();

        if (path.includes('/mtz-en') || host.includes('mtz-en')) return 'en';
        if (path.includes('/mtz-es') || host.includes('mtz-es')) return 'es';
        if (path.includes('/ingles') || path.includes('/en')) return 'en';
        if (path.includes('/espanhol') || path.includes('/es')) return 'es';
        if (path.includes('/portugues') || path.includes('/pt')) return 'pt';
        if (path.includes('/frances') || path.includes('/fr')) return 'fr';
        if (path.includes('/italiano') || path.includes('/it')) return 'it';
        if (path.includes('/alemao') || path.includes('/de')) return 'de';
        return 'en';
    }

    // Detect channel (whatsapp vs instagram) so the funnel key matches the
    // canonical registry keys (whatsapp-en, insta-es, ...).
    function detectChannel() {
        const path = (window.__ZS_VPATH||location.pathname).toLowerCase();
        const host = window.location.hostname.toLowerCase();
        if (path.includes('/insta') || host.includes('insta') ||
            path.includes('/report-') || path.includes('/vw')) return 'insta';
        return 'whatsapp';
    }

    function funnelKey() {
        return detectChannel() + '-' + detectLanguage();
    }

    // Detect funnel source (mtz vs main)
    function detectSource() {
        const path = (window.__ZS_VPATH||location.pathname).toLowerCase();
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

    // Normalize a raw event name to its canonical id (alias-safe).
    function normalizeEvent(name) {
        if (!name) return null;
        if (Object.prototype.hasOwnProperty.call(EVENTS, name)) return EVENTS[name];
        return name;
    }

    // Send event to server
    async function sendEvent(eventName, extra = {}) {
        const ev = normalizeEvent(eventName);
        if (!ev) return; // guard against pages passing an undefined constant
        try {
            const payload = {
                event: ev,
                funnel: funnelKey(),
                visitor_id: getVisitorId(),
                page_url: window.location.href,
                referrer: document.referrer,
                metadata: {
                    funnelLanguage: detectLanguage(),
                    funnelChannel: detectChannel(),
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
        } catch (e) {}
    }

    // Fire an event at most once per page load (for view/step events that could
    // otherwise re-fire on re-renders). Keeps funnel_events tidy.
    const _fired = {};
    function sendOnce(eventName, extra = {}) {
        const ev = normalizeEvent(eventName);
        if (!ev || _fired[ev]) return;
        _fired[ev] = true;
        sendEvent(ev, extra);
    }

    // Auto-detect page and send the matching canonical view event
    function autoTrack() {
        const path = (window.__ZS_VPATH||location.pathname).toLowerCase();
        const page = path.split('/').pop()?.replace('.html', '') || 'index';

        if (page === 'phone') {
            sendOnce(EVENTS.PHONE_VIEW);
        } else if (page === 'account') {
            sendOnce(EVENTS.ACCOUNT_VIEW);
        } else if (page === 'conversas') {
            sendOnce(EVENTS.CONVERSAS_VIEW);
        } else if (page === 'chat') {
            sendOnce(EVENTS.CHAT_VIEW);
        } else if (page === 'cta-unified' || page === 'cta') {
            sendOnce(EVENTS.CTA_VIEW);
        } else if (page === 'index' || page === '' || page === 'landing' || page === 'bridge') {
            // index.html instant-redirects to phone.html (GENDER_FIRST_V1), so a
            // landing_view here is just the entry hop before phone_view.
            sendOnce(EVENTS.LANDING_VIEW);
        } else if (page === 'dashboard' || page === 'login') {
            // Side-loop pages (returning users / quiz), not the main spy flow.
            sendOnce(EVENTS.DASHBOARD_VIEW);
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
                    funnel: funnelKey(),
                    page_url: window.location.href
                }),
                keepalive: true
            });
        } catch (e) {}
    }

    // Public API
    window.FunnelTracker = {
        // Canonical step ids (pages reference FunnelTracker.events.X)
        events: EVENTS,

        // Generic trackers
        track: sendEvent,
        trackOnce: sendOnce,
        getVisitorId: getVisitorId,

        // Convenience helpers (kept for backward compatibility)
        trackEmailCaptured: () => sendEvent(EVENTS.EMAIL_CAPTURED),
        trackGenderSelected: (gender) => sendEvent(EVENTS.GENDER_SELECTED, { gender }),
        trackPhoneSubmitted: (phone) => sendEvent(EVENTS.PHONE_SUBMITTED, { phone_prefix: phone?.substring(0, 4) }),
        trackCheckoutClicked: (plan) => sendEvent(EVENTS.CHECKOUT_CLICKED, { plan }),
        trackThankYou: () => sendEvent(EVENTS.THANKYOU),

        // Push the target phone/gender onto the already-captured lead
        backfillTarget: function() { backfillTarget(); }
    };

    // Backfill the target's WhatsApp/gender onto the already-captured lead.
    // The funnel captures the email BEFORE the user enters the target number, so
    // the initial /api/leads call has no targetPhone. As soon as both pieces are
    // present in localStorage, push the target once per value so the admin "Alvo"
    // column is populated again.
    function backfillTarget() {
        try {
            var email = localStorage.getItem('userEmail');
            var targetPhone = localStorage.getItem('targetPhone') || '';
            if (!email || !targetPhone) return;
            if (localStorage.getItem('targetBackfilled') === targetPhone) return;
            var apiBase = window.ZAPSPY_API_URL || location.origin;
            var ownWa = localStorage.getItem('userWhatsApp') || '';
            if (ownWa.replace(/\D/g, '') === String(targetPhone).replace(/\D/g, '')) ownWa = '';
            fetch(apiBase + '/api/leads/target', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: email,
                    whatsapp: ownWa,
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

// Carrega o tracking PADRONIZADO (zspy-stage.js) — fonte única do funil. Idempotente.
(function(){try{if(!window.__zspyStageLoaded){window.__zspyStageLoaded=1;var s=document.createElement('script');s.src='/aff/shared/js/zspy-stage.js?v=zs1113';s.async=true;(document.head||document.documentElement).appendChild(s);}}catch(e){}})();
