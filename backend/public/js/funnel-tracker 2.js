/**
 * Funnel Analytics Tracker
 * Tracks user journey through funnel steps
 * Include this script on all funnel pages
 */
(function() {
    'use strict';

    const API_BASE = '/api/t';
    const HEARTBEAT_INTERVAL = 30000; // 30 seconds
    const STORAGE_KEY = 'zap_visitor_id';
    const SESSION_KEY = 'zap_session_id';

    // Detect funnel from URL
    function detectFunnel() {
        const path = window.location.pathname.toLowerCase();
        if (path.includes('/insta-es')) return 'insta-es';
        if (path.includes('/insta-en')) return 'insta-en';
        if (path.includes('/ingles/light')) return 'whatsapp-en-light';
        if (path.includes('/espanhol/light')) return 'whatsapp-es-light';
        if (path.includes('/ingles') || path.includes('/en')) return 'whatsapp-en';
        if (path.includes('/espanhol') || path.includes('/es')) return 'whatsapp-es';
        if (path.includes('/mtz-en')) return 'whatsapp-mtz-en';
        if (path.includes('/mtz-es')) return 'whatsapp-mtz-es';
        return 'unknown';
    }

    // Detect current page/step
    function detectPage() {
        const path = window.location.pathname;
        const filename = path.split('/').pop() || 'index.html';
        return filename.replace('.html', '') || 'index';
    }

    // Generate unique ID
    function generateId() {
        return 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
    }

    // Get or create visitor ID
    function getVisitorId() {
        let vid = localStorage.getItem(STORAGE_KEY);
        if (!vid) {
            vid = generateId();
            localStorage.setItem(STORAGE_KEY, vid);
        }
        return vid;
    }

    // Get or create session ID
    function getSessionId() {
        let sid = sessionStorage.getItem(SESSION_KEY);
        if (!sid) {
            sid = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 6);
            sessionStorage.setItem(SESSION_KEY, sid);
        }
        return sid;
    }

    // Get UTM parameters
    function getUTMs() {
        const params = new URLSearchParams(window.location.search);
        return {
            utm_source: params.get('utm_source'),
            utm_medium: params.get('utm_medium'),
            utm_campaign: params.get('utm_campaign'),
            utm_content: params.get('utm_content'),
            utm_term: params.get('utm_term')
        };
    }

    // Send event to server
    async function sendEvent(eventType, metadata = {}) {
        try {
            const utms = getUTMs();
            const payload = {
                event: eventType,
                funnel: detectFunnel(),
                step: detectPage(),
                visitor_id: getVisitorId(),
                session_id: getSessionId(),
                page_url: window.location.href,
                referrer: document.referrer,
                ...utms,
                metadata: {
                    ...metadata,
                    screen_width: window.innerWidth,
                    screen_height: window.innerHeight,
                    timestamp: Date.now()
                }
            };

            await fetch(API_BASE + '/event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            });

            console.log('📊 [Tracker] Event sent:', eventType);
        } catch (err) {
            console.warn('📊 [Tracker] Failed to send event:', err.message);
        }
    }

    // Send heartbeat
    async function sendHeartbeat() {
        try {
            await fetch(API_BASE + '/heartbeat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    visitor_id: getVisitorId(),
                    funnel: detectFunnel(),
                    page_url: window.location.href
                }),
                keepalive: true
            });
        } catch (err) {
            // Silent fail for heartbeat
        }
    }

    // Public API
    window.FunnelTracker = {
        // Track custom event
        track: function(eventType, metadata) {
            sendEvent(eventType, metadata);
        },

        // Get visitor ID
        getVisitorId: getVisitorId,

        // Get session ID
        getSessionId: getSessionId,

        // ========== WhatsApp Spy Events (ordem real do fluxo) ==========
        
        // 1. Email Capture (index.html)
        trackLandingView: () => sendEvent('landing_view'),
        trackEmailSubmit: (email) => sendEvent('email_submit', { email_domain: email?.split('@')[1] }),
        
        // 2. Quiz (quiz/index.html)
        trackQuizStart: () => sendEvent('quiz_start'),
        trackQuizQ1: (answer) => sendEvent('quiz_q1', { answer }),
        trackQuizQ2: (answer) => sendEvent('quiz_q2', { answer }),
        trackQuizQ3: (answer) => sendEvent('quiz_q3', { answer }),
        trackQuizComplete: (score) => sendEvent('quiz_complete', { score }),
        
        // 3. Dashboard (dashboard.html)
        trackDashboardView: () => sendEvent('dashboard_view'),
        trackGenderSelect: (gender) => sendEvent('gender_select', { gender }),
        
        // 4. Phone Input + Hacking (phone.html)
        trackPhoneView: () => sendEvent('phone_view'),
        trackPhoneSubmit: (countryCode) => sendEvent('phone_submit', { country_code: countryCode }),
        trackHackingStart: () => sendEvent('hacking_start'),
        trackHackingProfileFound: () => sendEvent('hacking_profile_found'),
        trackHackingAnalysisStart: () => sendEvent('hacking_analysis_start'),
        trackHackingComplete: (stats) => sendEvent('hacking_complete', stats),
        
        // 5. Conversas (conversas.html)
        trackConversasView: () => sendEvent('conversas_view'),
        trackConversasModalClose: () => sendEvent('conversas_modal_close'),
        trackConversasUnlockClick: () => sendEvent('conversas_unlock_click'),
        trackChatClick: (chatIndex) => sendEvent('chat_click', { chat_index: chatIndex }),
        
        // 6. CTA/Pricing (cta-unified.html)
        trackCtaView: () => sendEvent('cta_view'),
        trackPlanEssentialsClick: () => sendEvent('plan_essentials_click'),
        trackPlanCompleteClick: () => sendEvent('plan_complete_click'),
        trackCheckoutClick: (plan, price) => sendEvent('checkout_click', { plan, price }),
        
        // 7. Purchase (external)
        trackPurchase: (plan, price, orderId) => sendEvent('purchase', { plan, price, order_id: orderId }),

        // Predefined events for Insta Stalker
        trackUsernameInput: (username) => sendEvent('username_input', { username_partial: username.substring(0, 3) + '***' }),
        trackBruteforceStart: () => sendEvent('bruteforce_start'),
        trackBruteforceComplete: () => sendEvent('bruteforce_complete'),
        trackFeedView: () => sendEvent('feed_view'),
        trackStoryClick: () => sendEvent('story_click'),
        trackDirectView: () => sendEvent('direct_view'),

        // Scroll depth tracking
        trackScrollDepth: function(percentage) {
            sendEvent('scroll_depth', { depth: percentage });
        },

        // Time on page tracking
        trackTimeOnPage: function(seconds) {
            sendEvent('time_on_page', { seconds });
        }
    };

    // Auto-track page view on load
    document.addEventListener('DOMContentLoaded', function() {
        const page = detectPage();
        const path = window.location.pathname;
        
        // Map page to appropriate event (WhatsApp Spy flow)
        let eventType = 'page_view';
        
        if (path.includes('/quiz/')) {
            eventType = 'quiz_start';
        } else if (page === 'index' || page === '') {
            eventType = 'landing_view';
        } else if (page === 'dashboard') {
            eventType = 'dashboard_view';
        } else if (page === 'phone') {
            eventType = 'phone_view';
        } else if (page === 'conversas') {
            eventType = 'conversas_view';
        } else if (page === 'chat') {
            eventType = 'chat_view';
        } else if (page === 'cta-unified' || page === 'cta') {
            eventType = 'cta_view';
        } else if (page === 'feed') {
            eventType = 'feed_view';
        } else if (page === 'direct') {
            eventType = 'direct_view';
        }

        sendEvent(eventType);
        console.log('📊 [Tracker] Auto-tracked:', eventType, '| Page:', page);

        // Start heartbeat
        setInterval(sendHeartbeat, HEARTBEAT_INTERVAL);
        sendHeartbeat();
    });

    // Track scroll depth
    let maxScroll = 0;
    const scrollMilestones = [25, 50, 75, 100];
    const trackedMilestones = new Set();

    window.addEventListener('scroll', function() {
        const scrollPercent = Math.round(
            (window.scrollY / (document.documentElement.scrollHeight - window.innerHeight)) * 100
        );
        
        if (scrollPercent > maxScroll) {
            maxScroll = scrollPercent;
            
            for (const milestone of scrollMilestones) {
                if (scrollPercent >= milestone && !trackedMilestones.has(milestone)) {
                    trackedMilestones.add(milestone);
                    sendEvent('scroll_depth', { depth: milestone });
                }
            }
        }
    });

    // Track time on page
    let timeOnPage = 0;
    const timeMilestones = [30, 60, 120, 300]; // seconds
    const trackedTimeMilestones = new Set();

    setInterval(function() {
        timeOnPage++;
        
        for (const milestone of timeMilestones) {
            if (timeOnPage >= milestone && !trackedTimeMilestones.has(milestone)) {
                trackedTimeMilestones.add(milestone);
                sendEvent('time_on_page', { seconds: milestone });
            }
        }
    }, 1000);

    // Track exit intent (mouse leaving viewport)
    document.addEventListener('mouseleave', function(e) {
        if (e.clientY < 0) {
            sendEvent('exit_intent');
        }
    }, { once: true });

    // Track before unload
    window.addEventListener('beforeunload', function() {
        sendEvent('page_exit', { 
            time_spent: timeOnPage,
            max_scroll: maxScroll
        });
    });

    console.log('📊 [Tracker] Funnel Tracker initialized | Funnel:', detectFunnel(), '| Visitor:', getVisitorId().substring(0, 12) + '...');
})();
