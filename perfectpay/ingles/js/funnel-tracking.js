/**
 * Funnel Tracking System
 * Tracks visitor journey through the sales funnel
 * Requires: tracking-utils.js to be loaded first
 */

const FunnelTracker = {
    // Backend API URL - configure after deploying
    API_URL: (function () {
        try {
            var h = location.hostname || '';
            if (h && h !== 'localhost' && h !== '127.0.0.1' && h !== '[::1]' && location.protocol !== 'file:') { try { var bo = new URL(document.baseURI).origin; if (/^https?:/.test(bo)) return bo; } catch (e) {} return location.origin; }
        } catch (e) {}
        return window.ZAPSPY_API_URL || location.origin;
    })(),
    
    // Get or create visitor ID (uses TrackingUtils if available)
    getVisitorId: function() {
        if (typeof TrackingUtils !== 'undefined') {
            return TrackingUtils.getVisitorId();
        }
        // Fallback if TrackingUtils not loaded
        let visitorId = localStorage.getItem('funnelVisitorId');
        if (!visitorId) {
            visitorId = 'v_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            localStorage.setItem('funnelVisitorId', visitorId);
        }
        return visitorId;
    },
    
    // Get stored UTMs (uses TrackingUtils if available)
    getUTMs: function() {
        if (typeof TrackingUtils !== 'undefined') {
            return TrackingUtils.getStoredUTMs();
        }
        // Fallback
        const utms = {};
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(param => {
            const value = localStorage.getItem(param);
            if (value) utms[param] = value;
        });
        return utms;
    },
    
    // Get Facebook IDs for CAPI attribution (fbc/fbp)
    getFacebookIds: function() {
        if (typeof FacebookCAPI !== 'undefined') {
            return { fbc: FacebookCAPI.getFbc(), fbp: FacebookCAPI.getFbp() };
        }
        return { fbc: localStorage.getItem('_fbc') || null, fbp: localStorage.getItem('_fbp') || null };
    },
    
    // Track an event
    track: function(event, metadata = {}) {
        const visitorId = this.getVisitorId();
        const targetPhone = localStorage.getItem('targetPhone') || null;
        const targetGender = localStorage.getItem('targetGender') || null;
        const page = (window.__ZS_VPATH||location.pathname).split('/').pop() || 'index';
        const utms = this.getUTMs();
        const fbIds = this.getFacebookIds();
        
        const data = {
            visitorId,
            event,
            page,
            targetPhone,
            targetGender,
            funnelLanguage: 'en',
            funnelSource: 'main',
            fbc: fbIds.fbc,
            fbp: fbIds.fbp,
            metadata: {
                ...metadata,
                ...utms,
                url: window.location.href,
                referrer: document.referrer,
                timestamp: new Date().toISOString()
            }
        };
        
        // Use TrackingUtils retry logic if available
        if (typeof TrackingUtils !== 'undefined') {
            TrackingUtils.sendWithRetry(`${this.API_URL}/api/track`, data)
                .then(result => {
                    if (!result.success) {
                        console.warn('📊 Funnel tracking failed after retries:', event);
                    }
                });
        } else {
            // Fallback to simple fetch
            fetch(`${this.API_URL}/api/track`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            }).catch(err => console.log('Tracking error:', err));
        }
        
    },
    
    // Pre-defined events
    events: {
        // Page views
        PAGE_VIEW_LANDING: 'page_view_landing',
        PAGE_VIEW_CADASTRO: 'page_view_cadastro',
        PAGE_VIEW_DASHBOARD: 'page_view_dashboard',
        PAGE_VIEW_PHONE: 'page_view_phone',
        PAGE_VIEW_CONVERSAS: 'page_view_conversas',
        PAGE_VIEW_CHAT: 'page_view_chat',
        PAGE_VIEW_CTA: 'page_view_cta',
        PAGE_VIEW_QUIZ: 'page_view_quiz',
        
        // Actions
        GENDER_SELECTED: 'gender_selected',
        PHONE_SUBMITTED: 'phone_submitted',
        EMAIL_CAPTURED: 'email_captured',
        CHECKOUT_CLICKED: 'checkout_clicked',
        QUIZ_STARTED: 'quiz_started',
        QUIZ_QUESTION_ANSWERED: 'quiz_question_answered',
        QUIZ_COMPLETED: 'quiz_completed',
        QUIZ_CTA_CLICKED: 'quiz_cta_clicked',
        
        // Engagement
        SCROLL_50: 'scroll_50_percent',
        SCROLL_100: 'scroll_100_percent',
        TIME_30S: 'time_on_page_30s',
        TIME_60S: 'time_on_page_60s',
        CTA_HOVER: 'cta_button_hover',
        
        // Exit
        EXIT_INTENT: 'exit_intent_shown'
    },
    
    // Auto-track page view based on current page
    autoTrackPageView: function() {
        const path = (window.__ZS_VPATH||location.pathname);
        const page = path.split('/').pop() || 'index';
        
        // Quiz folder gets a dedicated page-view event
        if (path.indexOf('/quiz/') !== -1) {
            this.track(this.events.PAGE_VIEW_QUIZ);
            return;
        }
        
        const pageEvents = {
            'index.html': this.events.PAGE_VIEW_CADASTRO,
            'login.html': this.events.PAGE_VIEW_CADASTRO,
            'dashboard.html': this.events.PAGE_VIEW_DASHBOARD,
            'bridge.html': this.events.PAGE_VIEW_LANDING,
            'landing.html': this.events.PAGE_VIEW_LANDING,
            'phone.html': this.events.PAGE_VIEW_PHONE,
            'conversas.html': this.events.PAGE_VIEW_CONVERSAS,
            'chat.html': this.events.PAGE_VIEW_CHAT,
            'cta-unified.html': this.events.PAGE_VIEW_CTA
        };
        
        const event = pageEvents[page];
        if (event) {
            this.track(event);
        }
    },
    
    // Track scroll depth
    trackScrollDepth: function() {
        let scrolled50 = false;
        let scrolled100 = false;
        
        window.addEventListener('scroll', () => {
            const scrollPercent = (window.scrollY / (document.body.scrollHeight - window.innerHeight)) * 100;
            
            if (scrollPercent >= 50 && !scrolled50) {
                scrolled50 = true;
                this.track(this.events.SCROLL_50);
            }
            
            if (scrollPercent >= 95 && !scrolled100) {
                scrolled100 = true;
                this.track(this.events.SCROLL_100);
            }
        });
    },
    
    // Track time on page
    trackTimeOnPage: function() {
        setTimeout(() => this.track(this.events.TIME_30S), 30000);
        setTimeout(() => this.track(this.events.TIME_60S), 60000);
    },
    
    // Initialize auto-tracking
    init: function() {
        // CRITICAL: Create visitorId IMMEDIATELY on page load
        const visitorId = this.getVisitorId();
        console.log('📊 Funnel Tracker initialized with visitorId:', visitorId);
        
        // Auto track page view
        this.autoTrackPageView();
        
        // Rolagem e tempo-na-página DESLIGADOS: eram 50,4% de tudo que entrava
        // em funnel_events (282.472 de 560.996 eventos em 7 dias) e nenhuma
        // consulta do backend ou do painel lia esses eventos. Era esse peso que
        // fazia as queries do painel estourarem o teto de 20s.
        // As funções seguem definidas acima, caso um dia se queira medir isso
        // de novo — mas então com amostragem, não em 100% do tráfego.
    }
};

// Auto-initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => FunnelTracker.init());
} else {
    FunnelTracker.init();
}
