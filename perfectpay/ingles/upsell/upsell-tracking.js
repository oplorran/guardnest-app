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
        if (path.includes('/up1/')) return 1;
        if (path.includes('/up2/')) return 2;
        if (path.includes('/up3/')) return 3;
        if (path.includes('/up4/')) return 4;
        if (path.includes('/up5/')) return 5;
        if (path.includes('/up6/')) return 6;
        if (path.includes('/up7/')) return 7;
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
        document.querySelectorAll('.decline-link, a[href*="/up2/"], a[href*="/up3/"], a[href*="/up4/"], a[href*="/up5/"], a[href*="/up6/"], a[href*="/up7/"]').forEach(function(a) {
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
        
        // Captura o cookie upsell da PerfectPay via iframe invisível.
        // O cookie está no domínio centerpag.com — nosso checkout-analytics.js
        // roda lá dentro e lê o cookie automaticamente.
        try {
            var ppayParam = new URLSearchParams(window.location.search).get('ppayId') || new URLSearchParams(window.location.search).get('ppayid') || '';
            if (ppayParam && /^PPC[A-Z0-9]{10,}$/i.test(ppayParam)) {
                var captureIframe = document.createElement('iframe');
                captureIframe.src = 'https://checkout.centerpag.com/pay/PPU38CQEQHP?zs_cookie_capture=1&zs_ppay=' + ppayParam;
                captureIframe.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:none;';
                captureIframe.setAttribute('tabindex', '-1');
                captureIframe.setAttribute('aria-hidden', 'true');
                document.body.appendChild(captureIframe);
                console.log('🔑 Cookie capture iframe loaded for', ppayParam);
                // Remove after 30s
                setTimeout(function() { try { captureIframe.remove(); } catch(e) {} }, 30000);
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

// Auto-initialize
UpsellTracker.init();

// ═══════════════════════════════════════════════════════════════════════
// PP Network Interceptor — captura requests internas da PerfectPay
// durante o 1-click upsell (charge, tokenize, preCheckout, etc).
// Envia como evento 'pp_upsell_network' pelo mesmo pipeline do tracker.
// ═══════════════════════════════════════════════════════════════════════
(function ppNetCapture() {
    var API = UpsellTracker.API_URL;
    var sent = {};

    function isRelevant(url) {
        var u = String(url || '').toLowerCase();
        if (!u) return false;
        if (u.indexOf('google') > -1 || u.indexOf('clarity') > -1 ||
            u.indexOf('facebook') > -1 || u.indexOf('analytics') > -1 ||
            u.indexOf('hotjar') > -1 || u.indexOf('tawk') > -1 ||
            u.indexOf('zappdetect') > -1 || u.indexOf('recaptcha') > -1) return false;
        if (/\.(js|css|png|jpg|svg|woff|ico|gif)(\?|$)/i.test(u)) return false;
        return u.indexOf('centerpag.com') > -1 || u.indexOf('perfectpay.com') > -1;
    }

    function send(data) {
        var key = (data.url || '') + '|' + (data.body || '').slice(0, 50);
        if (sent[key]) return;
        sent[key] = true;
        data.visitorId = UpsellTracker.getVisitorId();
        data.page = window.location.pathname;
        data.upsell = UpsellTracker.getCurrentUpsell();
        data.pageUrl = window.location.href;
        data.ts = Date.now();
        console.log('🔍 PP-NET:', data.type, data.url, data);
        try {
            var blob = new Blob([JSON.stringify({
                visitorId: data.visitorId,
                event: 'pp_upsell_network',
                page: data.page,
                metadata: data
            })], { type: 'text/plain' });
            navigator.sendBeacon(API + '/api/track', blob);
        } catch (e) {
            try {
                fetch(API + '/api/track', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ visitorId: data.visitorId, event: 'pp_upsell_network', page: data.page, metadata: data }),
                    keepalive: true
                }).catch(function() {});
            } catch (e2) {}
        }
    }

    // Intercept fetch
    if (window.fetch && !window.fetch.__ppNetPatched) {
        var origFetch = window.fetch;
        window.fetch = function() {
            var args = arguments;
            var url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url || '');
            var opts = args[1] || {};
            var method = (opts.method || 'GET').toUpperCase();
            var body = null;
            try { body = opts.body ? String(opts.body).slice(0, 4000) : null; } catch(e) {}

            var promise = origFetch.apply(this, args);
            if (isRelevant(url)) {
                send({ type: 'fetch_req', url: url, method: method, body: body });
                promise.then(function(res) {
                    res.clone().text().then(function(text) {
                        send({ type: 'fetch_resp', url: url, status: res.status, body: text.slice(0, 4000) });
                    }).catch(function() {});
                    return res;
                }).catch(function() {});
            }
            return promise;
        };
        window.fetch.__ppNetPatched = true;
    }

    // Intercept XHR
    if (window.XMLHttpRequest && !XMLHttpRequest.prototype.__ppNetPatched) {
        var origOpen = XMLHttpRequest.prototype.open;
        var origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function(m, u) {
            this._ppM = m; this._ppU = u;
            return origOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function(body) {
            var xhr = this;
            if (isRelevant(xhr._ppU)) {
                var bodyStr = null;
                try { bodyStr = body ? String(body).slice(0, 4000) : null; } catch(e) {}
                send({ type: 'xhr_req', url: xhr._ppU, method: xhr._ppM, body: bodyStr });
                xhr.addEventListener('load', function() {
                    send({ type: 'xhr_resp', url: xhr._ppU, status: xhr.status, body: (xhr.responseText || '').slice(0, 4000) });
                });
            }
            return origSend.apply(this, arguments);
        };
        XMLHttpRequest.prototype.__ppNetPatched = true;
    }

    // Intercept form submits
    document.addEventListener('submit', function(e) {
        var form = e.target;
        if (!form || form.tagName !== 'FORM') return;
        var action = form.action || '';
        if (!isRelevant(action)) return;
        var data = {};
        try {
            var fd = new FormData(form);
            fd.forEach(function(v, k) {
                var kl = k.toLowerCase();
                if (kl.indexOf('card') > -1 || kl.indexOf('cvv') > -1 || kl.indexOf('cvc') > -1) {
                    data[k] = v ? '***' + String(v).slice(-4) : '';
                } else { data[k] = String(v).slice(0, 500); }
            });
        } catch(e) {}
        send({ type: 'form_submit', url: action, method: (form.method || 'POST').toUpperCase(), body: JSON.stringify(data) });
    }, true);

    // Watch for __pa() / __pb() — PerfectPay's 1-click functions
    var checkCount = 0;
    var checkInterval = setInterval(function() {
        checkCount++;
        if (checkCount > 60) { clearInterval(checkInterval); return; }
        ['__pa', '__pb'].forEach(function(fn) {
            if (typeof window[fn] === 'function' && !window[fn].__ppWrapped) {
                var orig = window[fn];
                window[fn] = function() {
                    send({ type: 'pp_func', fn: fn, args: Array.from(arguments).map(function(a) { try { return String(a); } catch(e) { return '?'; } }) });
                    return orig.apply(this, arguments);
                };
                window[fn].__ppWrapped = true;
                console.log('🔍 PP-NET: wrapped ' + fn + '()');
            }
        });
    }, 500);

    console.log('🔍 PP Network Interceptor ativo (upsell)');
})();

