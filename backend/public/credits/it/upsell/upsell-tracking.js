/**
 * Upsell Funnel Tracking
 * Tracks visitor journey through upsell pages
 * Uses the same visitorId from main funnel for complete journey tracking
 * 
 * ENHANCED v2.1 - Added URL parameter support for cross-domain tracking
 * When PerfectPay loads upsell pages, localStorage is not available from original domain
 * So we pass visitorId via URL parameter to maintain tracking continuity
 */

const UpsellTracker = {
    API_URL: window.ZAPSPY_API_URL || window.location.origin,
    pageLoadTime: Date.now(),
    scrollDepth: 0,
    
    // Get visitor ID from URL parameter first, then localStorage, then create new
    getVisitorId: function() {
        // Priority 1: Check URL parameter (for cross-domain tracking via PerfectPay)
        const urlParams = new URLSearchParams(window.location.search);
        let visitorId = urlParams.get('vid') || urlParams.get('visitorId');
        
        // Priority 2: Check localStorage
        if (!visitorId) {
            visitorId = localStorage.getItem('funnelVisitorId');
        }
        
        // Priority 3: Create new one if nothing found
        if (!visitorId) {
            visitorId = 'v_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
            console.log('⚠️ UpsellTracker: Created new visitorId (no URL param or localStorage found)');
        }
        
        // Always save to localStorage for future use
        try {
            localStorage.setItem('funnelVisitorId', visitorId);
        } catch (e) {
            // localStorage might not be available in some contexts
        }
        
        return visitorId;
    },
    
    // Is this a REAL buyer session? True when the URL carries a PerfectPay sale
    // (ppayId — only present after a completed purchase) OR the black-mode flag
    // (_qb) was set earlier in the chain. Everything else — email-blast visitors,
    // link/security scanners pre-opening the URL, direct navigation — is ghost
    // traffic that can never charge, so we must NOT let it inflate the cu funnel
    // metrics (view/accept/decline).
    isRealBuyer: function() {
        try {
            var p = new URLSearchParams(window.location.search);
            var pp = p.get('ppayId') || p.get('ppayid') || '';
            if (/^PP[A-Z0-9]{10,}$/i.test(pp)) return true;
            if (localStorage.getItem('_qb') === '1') return true;
        } catch (e) {}
        return false;
    },

    // Get stored UTMs (uses TrackingUtils if available)
    getUTMs: function() {
        if (typeof TrackingUtils !== 'undefined') {
            return TrackingUtils.getStoredUTMs();
        }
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
        const page = window.location.pathname;
        const timeOnPage = Math.round((Date.now() - this.pageLoadTime) / 1000);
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
                ...utms, // Include UTMs in metadata
                url: window.location.href,
                referrer: document.referrer,
                timestamp: new Date().toISOString(),
                timeOnPage: timeOnPage,
                scrollDepth: this.scrollDepth,
                upsellFlow: true,
                userAgent: navigator.userAgent,
                screenWidth: window.innerWidth,
                screenHeight: window.innerHeight
            }
        };
        
        // Use TrackingUtils retry logic if available
        if (typeof TrackingUtils !== 'undefined') {
            TrackingUtils.sendWithRetry(`${this.API_URL}/api/track`, data)
                .then(result => {
                    if (!result.success) {
                        console.warn('📊 Upsell tracking failed after retries:', event);
                    }
                });
        } else {
            fetch(`${this.API_URL}/api/track`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            }).catch(err => console.log('Tracking error:', err));
        }
        
        console.log('📊 Upsell Event:', event, data);
    },
    
    // Pre-defined events
    events: {
        // Page views
        VIEW_UPSELL_1: 'upsell_1_view',
        VIEW_UPSELL_2: 'upsell_2_view',
        VIEW_UPSELL_3: 'upsell_3_view',
        VIEW_UPSELL_4: 'upsell_4_view',
        VIEW_UPSELL_5: 'upsell_5_view',
        VIEW_UPSELL_6: 'upsell_6_view',
        VIEW_UPSELL_7: 'upsell_7_view',
        VIEW_THANKYOU: 'thankyou_view',
        
        // Page ready (after any overlays/loading)
        READY_UPSELL_1: 'upsell_1_ready',
        READY_UPSELL_2: 'upsell_2_ready',
        READY_UPSELL_3: 'upsell_3_ready',
        READY_UPSELL_4: 'upsell_4_ready',
        READY_UPSELL_5: 'upsell_5_ready',
        READY_UPSELL_6: 'upsell_6_ready',
        READY_UPSELL_7: 'upsell_7_ready',
        
        // Accepts
        ACCEPT_UPSELL_1: 'upsell_1_accepted',
        ACCEPT_UPSELL_2: 'upsell_2_accepted',
        ACCEPT_UPSELL_3: 'upsell_3_accepted',
        ACCEPT_UPSELL_4: 'upsell_4_accepted',
        ACCEPT_UPSELL_5: 'upsell_5_accepted',
        ACCEPT_UPSELL_6: 'upsell_6_accepted',
        ACCEPT_UPSELL_7: 'upsell_7_accepted',
        
        // Declines
        DECLINE_UPSELL_1: 'upsell_1_declined',
        DECLINE_UPSELL_2: 'upsell_2_declined',
        DECLINE_UPSELL_3: 'upsell_3_declined',
        DECLINE_UPSELL_4: 'upsell_4_declined',
        DECLINE_UPSELL_5: 'upsell_5_declined',
        DECLINE_UPSELL_6: 'upsell_6_declined',
        DECLINE_UPSELL_7: 'upsell_7_declined',
        
        // CTA Visibility (user scrolled to CTA)
        CTA_VISIBLE_UPSELL_1: 'upsell_1_cta_visible',
        CTA_VISIBLE_UPSELL_2: 'upsell_2_cta_visible',
        CTA_VISIBLE_UPSELL_3: 'upsell_3_cta_visible',
        CTA_VISIBLE_UPSELL_4: 'upsell_4_cta_visible',
        CTA_VISIBLE_UPSELL_5: 'upsell_5_cta_visible',
        CTA_VISIBLE_UPSELL_6: 'upsell_6_cta_visible',
        CTA_VISIBLE_UPSELL_7: 'upsell_7_cta_visible',
        
        // Page exit (before leaving)
        EXIT_UPSELL_1: 'upsell_1_exit',
        EXIT_UPSELL_2: 'upsell_2_exit',
        EXIT_UPSELL_3: 'upsell_3_exit',
        EXIT_UPSELL_4: 'upsell_4_exit',
        EXIT_UPSELL_5: 'upsell_5_exit',
        EXIT_UPSELL_6: 'upsell_6_exit',
        EXIT_UPSELL_7: 'upsell_7_exit',
        
        // Engagement milestones
        ENGAGED_10S: 'engaged_10s',
        ENGAGED_30S: 'engaged_30s',
        ENGAGED_60S: 'engaged_60s',
        SCROLL_50: 'scroll_50_percent',
        SCROLL_90: 'scroll_90_percent'
    },
    
    // Get current upsell number from URL
    getCurrentUpsell: function() {
        const path = window.location.pathname;
        if (path.includes('/cu1/')) return 1;
        if (path.includes('/cu2/')) return 2;
        if (path.includes('/cu3/')) return 3;
        if (path.includes('/cu4/')) return 4;
        if (path.includes('/cu5/')) return 5;
        if (path.includes('/cu6/')) return 6;
        if (path.includes('/cu7/')) return 7;
        if (path.includes('/thankyou/') || path.includes('/gracias/')) return 'thankyou';
        return null;
    },
    
    // Auto-track page view
    trackPageView: function() {
        const upsell = this.getCurrentUpsell();
        
        if (upsell === 1) {
            this.track(this.events.VIEW_UPSELL_1);
        } else if (upsell === 2) {
            this.track(this.events.VIEW_UPSELL_2);
        } else if (upsell === 3) {
            this.track(this.events.VIEW_UPSELL_3);
        } else if (upsell === 4) {
            this.track(this.events.VIEW_UPSELL_4);
        } else if (upsell === 5) {
            this.track(this.events.VIEW_UPSELL_5);
        } else if (upsell === 6) {
            this.track(this.events.VIEW_UPSELL_6);
        } else if (upsell === 7) {
            this.track(this.events.VIEW_UPSELL_7);
        } else if (upsell === 'thankyou') {
            this.track(this.events.VIEW_THANKYOU);
        }
    },
    
    // Track accept (buy button click)
    // Uses sendBeacon for reliability since the page will navigate away immediately
    trackAccept: function() {
        const upsell = this.getCurrentUpsell();
        const self = this;
        
        // Determine which event to send
        let event = null;
        if (upsell === 1) {
            event = this.events.ACCEPT_UPSELL_1;
        } else if (upsell === 2) {
            event = this.events.ACCEPT_UPSELL_2;
        } else if (upsell === 3) {
            event = this.events.ACCEPT_UPSELL_3;
        } else if (upsell === 4) {
            event = this.events.ACCEPT_UPSELL_4;
        } else if (upsell === 5) {
            event = this.events.ACCEPT_UPSELL_5;
        } else if (upsell === 6) {
            event = this.events.ACCEPT_UPSELL_6;
        } else if (upsell === 7) {
            event = this.events.ACCEPT_UPSELL_7;
        }
        
        if (!event) return;
        
        // Build data payload
        const fbIds = this.getFacebookIds();
        const data = {
            visitorId: this.getVisitorId(),
            event: event,
            page: window.location.pathname,
            targetPhone: localStorage.getItem('targetPhone') || null,
            targetGender: localStorage.getItem('targetGender') || null,
            fbc: fbIds.fbc,
            fbp: fbIds.fbp,
            metadata: {
                action: 'buy_clicked',
                url: window.location.href,
                referrer: document.referrer,
                timestamp: new Date().toISOString(),
                timeOnPage: Math.round((Date.now() - this.pageLoadTime) / 1000),
                scrollDepth: this.scrollDepth,
                upsellFlow: true,
                userAgent: navigator.userAgent,
                screenWidth: window.innerWidth,
                screenHeight: window.innerHeight
            }
        };
        
        // Use sendBeacon for reliable delivery (page is about to navigate away)
        const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
        const beaconSent = navigator.sendBeacon(
            `${this.API_URL}/api/track`,
            blob
        );
        
        console.log('📊 Upsell Accept Event (sendBeacon):', event, beaconSent ? '✅ sent' : '❌ failed', data);
    },
    
    // Track decline (no thanks click)
    trackDecline: function() {
        const upsell = this.getCurrentUpsell();
        
        if (upsell === 1) {
            this.track(this.events.DECLINE_UPSELL_1, { action: 'declined' });
        } else if (upsell === 2) {
            this.track(this.events.DECLINE_UPSELL_2, { action: 'declined' });
        } else if (upsell === 3) {
            this.track(this.events.DECLINE_UPSELL_3, { action: 'declined' });
        } else if (upsell === 4) {
            this.track(this.events.DECLINE_UPSELL_4, { action: 'declined' });
        } else if (upsell === 5) {
            this.track(this.events.DECLINE_UPSELL_5, { action: 'declined' });
        } else if (upsell === 6) {
            this.track(this.events.DECLINE_UPSELL_6, { action: 'declined' });
        } else if (upsell === 7) {
            this.track(this.events.DECLINE_UPSELL_7, { action: 'declined' });
        }
    },
    
    // Forward the buyer's identity (email + visitorId) into the NEXT upsell hop.
    // PerfectPay redirects the 1-click to a STATIC "Link do Upsell" URL, so if we
    // do NOT push email/vid into the checkout link, the next page cannot identify
    // the buyer once localStorage is lost (in-app browsers / iOS ITP) and wrongly
    // shows the price (review mode) → buyer drops. This mirrors the front checkout
    // (cta-unified) which already appends these params so PerfectPay forwards them.
    forwardIdentity: function() {
        const params = new URLSearchParams(window.location.search);
        let email = params.get('email') || params.get('e') || '';
        if (!email) {
            try { email = localStorage.getItem('userEmail') || ''; } catch (e) { email = ''; }
        }
        const vid = this.getVisitorId();

        function withParam(url, key, val) {
            if (!val) return url;
            if (new RegExp('[?&]' + key + '=').test(url)) return url; // already present
            return url + (url.indexOf('?') === -1 ? '?' : '&') + key + '=' + encodeURIComponent(val);
        }

        // Buy buttons → PerfectPay checkout. Append so PerfectPay forwards to the
        // next page's URL. Order-safe: runs before the inline __pb() copies buyHref
        // onto the decline links, so that copy inherits the identity too.
        function appendTracking(url) {
            url = withParam(url, 'email', email);
            url = withParam(url, 'vid', vid);
            try {
                ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k) {
                    var v = localStorage.getItem(k);
                    if (v) url = withParam(url, k, v);
                });
                var fbclid = localStorage.getItem('fbclid_raw');
                if (!fbclid) {
                    var fbc0 = localStorage.getItem('_fbc') || '';
                    var m = fbc0.match(/\.([^.]+)$/);
                    if (m) fbclid = m[1];
                }
                if (fbclid) url = withParam(url, 'fbclid', fbclid);
                var zsFbc = localStorage.getItem('_fbc');
                if (zsFbc) url = withParam(url, 'zs_fbc', zsFbc);
                var zsFbp = localStorage.getItem('_fbp');
                if (!zsFbp) {
                    var cm = document.cookie.match(/_fbp=([^;]+)/);
                    if (cm) zsFbp = cm[1];
                }
                if (zsFbp) url = withParam(url, 'zs_fbp', zsFbp);
                var atk = localStorage.getItem('adToken');
                if (atk) url = withParam(url, 'atk', atk);
            } catch (e) {}
            return url;
        }

        document.querySelectorAll('a[href*="centerpag.com"], .btn-primary.btn-mega, .btn-mega').forEach(function(a) {
            if (!a.href || a.href.indexOf('centerpag.com') === -1) return;
            a.href = appendTracking(a.href);
        });

        // Skip/decline links point to same-domain ../upN/ pages. Carry identity
        // forward there too, so a "no thanks" hop keeps the buyer identified.
        document.querySelectorAll('.decline-link, a[href*="/cu2/"], a[href*="/cu3/"], a[href*="/cu4/"], a[href*="/cu5/"], a[href*="/cu6/"], a[href*="/cu7/"]').forEach(function(a) {
            if (!a.href || a.href.indexOf('centerpag.com') !== -1) return;
            a.href = withParam(withParam(a.href, 'email', email), 'vid', vid);
        });
    },
    
    // Setup click listeners
    setupListeners: function() {
        const self = this;
        
        // Track buy button clicks (PerfectPay upsell)
        document.querySelectorAll('a[href*="centerpag.com"], .btn-primary.btn-mega').forEach(btn => {
            btn.addEventListener('click', () => {
                this.trackAccept();
            });
        });
        
        // Track decline link clicks
        document.querySelectorAll('.decline-link, a[href*="up2"], a[href*="up3"], a[href*="up4"], a[href*="up5"], a[href*="up6"], a[href*="up7"], a[href*="thankyou"]').forEach(link => {
            // Only track if it's a decline action (not a buy button)
            if (!link.href.includes('centerpag.com') && !link.classList.contains('btn-mega')) {
                link.addEventListener('click', () => {
                    this.trackDecline();
                });
            }
        });
    },
    
    // Track page ready (after overlay is hidden or immediately if no overlay)
    trackPageReady: function() {
        const upsell = this.getCurrentUpsell();
        
        if (upsell === 1) {
            this.track(this.events.READY_UPSELL_1);
        } else if (upsell === 2) {
            this.track(this.events.READY_UPSELL_2);
        } else if (upsell === 3) {
            this.track(this.events.READY_UPSELL_3);
        } else if (upsell === 4) {
            this.track(this.events.READY_UPSELL_4);
        } else if (upsell === 5) {
            this.track(this.events.READY_UPSELL_5);
        } else if (upsell === 6) {
            this.track(this.events.READY_UPSELL_6);
        } else if (upsell === 7) {
            this.track(this.events.READY_UPSELL_7);
        }
    },
    
    // Setup engagement tracking
    setupEngagementTracking: function() {
        const self = this;
        const upsell = this.getCurrentUpsell();
        if (!upsell || upsell === 'thankyou') return;
        
        let tracked10s = false;
        let tracked30s = false;
        let tracked60s = false;
        let tracked50Scroll = false;
        let tracked90Scroll = false;
        let trackedCTA = false;
        
        // Time on page tracking
        setTimeout(() => {
            if (!tracked10s) {
                tracked10s = true;
                self.track(self.events.ENGAGED_10S, { upsell: upsell });
            }
        }, 10000);
        
        setTimeout(() => {
            if (!tracked30s) {
                tracked30s = true;
                self.track(self.events.ENGAGED_30S, { upsell: upsell });
            }
        }, 30000);
        
        setTimeout(() => {
            if (!tracked60s) {
                tracked60s = true;
                self.track(self.events.ENGAGED_60S, { upsell: upsell });
            }
        }, 60000);
        
        // Scroll depth tracking
        window.addEventListener('scroll', function() {
            const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
            const docHeight = document.documentElement.scrollHeight - window.innerHeight;
            const scrollPercent = Math.round((scrollTop / docHeight) * 100);
            
            self.scrollDepth = Math.max(self.scrollDepth, scrollPercent);
            
            if (scrollPercent >= 50 && !tracked50Scroll) {
                tracked50Scroll = true;
                self.track(self.events.SCROLL_50, { upsell: upsell });
            }
            
            if (scrollPercent >= 90 && !tracked90Scroll) {
                tracked90Scroll = true;
                self.track(self.events.SCROLL_90, { upsell: upsell });
            }
            
            // CTA visibility tracking
            if (!trackedCTA) {
                const ctaButton = document.querySelector('.btn-primary.btn-mega, a[href*="centerpag.com"]');
                if (ctaButton) {
                    const rect = ctaButton.getBoundingClientRect();
                    if (rect.top < window.innerHeight && rect.bottom > 0) {
                        trackedCTA = true;
                        if (upsell === 1) self.track(self.events.CTA_VISIBLE_UPSELL_1);
                        else if (upsell === 2) self.track(self.events.CTA_VISIBLE_UPSELL_2);
                        else if (upsell === 3) self.track(self.events.CTA_VISIBLE_UPSELL_3);
                        else if (upsell === 4) self.track(self.events.CTA_VISIBLE_UPSELL_4);
                        else if (upsell === 5) self.track(self.events.CTA_VISIBLE_UPSELL_5);
                        else if (upsell === 6) self.track(self.events.CTA_VISIBLE_UPSELL_6);
                        else if (upsell === 7) self.track(self.events.CTA_VISIBLE_UPSELL_7);
                    }
                }
            }
        }, { passive: true });
        
        // beforeunload removed - was interfering with checkout redirects
    },
    
    // Enrich purchase with fbc/fbp from browser (called on upsell page load)
    // The buyer just completed checkout and landed on the upsell page
    // Their browser still has _fbc/_fbp cookies - send them to backend to associate with transaction
    enrichPurchase: function() {
        const email = localStorage.getItem('userEmail');
        if (!email) {
            console.log('📊 Enrich: No email found, skipping');
            return;
        }
        
        const fbIds = this.getFacebookIds();
        const visitorId = this.getVisitorId();
        
        const gclid = (typeof TrackingUtils !== 'undefined') ? TrackingUtils.getGclid() : (localStorage.getItem('gclid') || null);
        
        if (!fbIds.fbc && !fbIds.fbp && !gclid && !visitorId) {
            console.log('📊 Enrich: No fbc/fbp/gclid/vid found, skipping');
            return;
        }
        
        const data = {
            email: email,
            fbc: fbIds.fbc,
            fbp: fbIds.fbp,
            gclid: gclid,
            visitorId: visitorId,
            ip: null,
            userAgent: navigator.userAgent
        };
        
        console.log(`📊 Enriching purchase for ${email}: fbc=${fbIds.fbc ? 'Yes' : 'No'}, fbp=${fbIds.fbp ? 'Yes' : 'No'}, gclid=${gclid ? 'Yes' : 'No'}, vid=${visitorId || 'none'}`);
        
        fetch(`${this.API_URL}/api/enrich-purchase`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        })
        .then(r => r.json())
        .then(result => {
            console.log('📊 Enrich result:', result);
        })
        .catch(err => console.log('📊 Enrich error:', err));
    },
    
    // Initialize
    init: function() {
        const self = this;

        // Gate: only track REAL buyers. Ghost traffic (email-blast opens, link
        // scanners, direct nav) has no ppayId and no _qb flag — skip it entirely
        // so the cu view/accept/decline numbers reflect actual purchasers only.
        if (!this.isRealBuyer()) {
            console.log('📊 UpsellTracker: no buyer signal (no ppayId/_qb), tracking skipped');
            return;
        }

        // Captura cookie upsell via redirect por centerpag.com (iframe bloqueado por SameSite)
        try {
            var ppayParam = new URLSearchParams(window.location.search).get('ppayId') || new URLSearchParams(window.location.search).get('ppayid') || '';
            if (ppayParam && /^PPC[A-Z0-9]{10,}$/i.test(ppayParam)) {
                var alreadyCaptured = new URLSearchParams(window.location.search).get('zs_captured') === '1';
                var capturedInSession = false;
                try { capturedInSession = sessionStorage.getItem('zs_cc') === '1'; } catch(e) {}
                if (!alreadyCaptured && !capturedInSession) {
                    try { sessionStorage.setItem('zs_cc', '1'); } catch(e) {}
                    var retUrl = window.location.href + (window.location.href.indexOf('?') === -1 ? '?' : '&') + 'zs_captured=1';
                    var captureUrl = 'https://checkout.centerpag.com/pay/PPU38CQEQHP?zs_capture=1&zs_return=' + encodeURIComponent(retUrl);
                    console.log('🔑 Cookie capture redirect:', captureUrl);
                    window.location.href = captureUrl;
                }
            }
        } catch (e) {}

        // Enrich purchase data on FIRST upsell page (buyer just completed checkout)
        // This captures fbc/fbp from browser and associates with the transaction
        this.enrichPurchase();
        
        // Track page view immediately
        this.trackPageView();
        
        // Setup click listeners when DOM is ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                self.forwardIdentity();
                self.setupListeners();
                self.setupEngagementTracking();
                
                // Track page ready immediately for UP2 and UP3 (no overlay)
                // For UP1 and UP4, it will be tracked when overlay completes
                const upsell = self.getCurrentUpsell();
                if (upsell === 2 || upsell === 3) {
                    self.trackPageReady();
                }
            });
        } else {
            this.forwardIdentity();
            this.setupListeners();
            this.setupEngagementTracking();
            
            // Track page ready immediately for UP2 and UP3 (no overlay)
            const upsell = this.getCurrentUpsell();
            if (upsell === 2 || upsell === 3) {
                this.trackPageReady();
            }
        }
        
        console.log('📊 Upsell Tracker v2.0 initialized - Visitor:', this.getVisitorId());
    }
};

// Expor no window: ledger-mode.js carrega ANTES e precisa alcançar o tracker
// (const de topo não vira propriedade de window sozinho).
try { window.UpsellTracker = UpsellTracker; } catch (e) {}

// Auto-initialize
UpsellTracker.init();

