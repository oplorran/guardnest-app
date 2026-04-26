/**
 * Cloaking Middleware
 * Filters visitors by country, device type, and known bots.
 * Brazil + Desktop + Bots → redirect to white page
 * Other countries + Mobile → serve real funnel
 *
 * Persistence:
 *  - In-memory counters (fast)
 *  - Periodic flush to cloaking_daily_stats table (every FLUSH_INTERVAL_MS)
 *  - Survives restarts; provides historic chart in admin panel
 */
const { getCountryFromIP, checkVPNProxy } = require('../services/geolocation');
const pool = require('../database');

// ── Cache for geo results per IP (avoid repeated lookups) ──
const geoResultCache = new Map();
const GEO_RESULT_TTL = 5 * 60 * 1000; // 5 min

// ── Stats tracking (in-memory, current session) ──
const stats = {
    blocked: 0,
    allowed: 0,
    bypassed: 0,
    byReason: { country: 0, desktop: 0, bot: 0 },
    byBypass: { ip: 0, token: 0 },
    recentBlocked: [],   // last 50
    recentAllowed: [],   // last 50
    recentBypassed: [],  // last 50
    startedAt: new Date().toISOString()
};

// ── Pending deltas to flush to DB (resets on each flush) ──
const pendingDelta = {
    allowed: 0,
    blocked: 0,
    bot: 0,
    desktop: 0,
    country: 0
};
const FLUSH_INTERVAL_MS = 30 * 1000; // 30s

async function flushPendingToDb() {
    const d = { ...pendingDelta };
    if (d.allowed === 0 && d.blocked === 0) return; // nothing to do
    // reset the buffer immediately so concurrent requests start a new accumulator
    pendingDelta.allowed = 0;
    pendingDelta.blocked = 0;
    pendingDelta.bot = 0;
    pendingDelta.desktop = 0;
    pendingDelta.country = 0;
    try {
        await pool.query(`
            INSERT INTO cloaking_daily_stats (date, allowed, blocked, bot_count, desktop_count, country_count, updated_at)
            VALUES (CURRENT_DATE, $1, $2, $3, $4, $5, NOW())
            ON CONFLICT (date) DO UPDATE SET
                allowed = cloaking_daily_stats.allowed + EXCLUDED.allowed,
                blocked = cloaking_daily_stats.blocked + EXCLUDED.blocked,
                bot_count = cloaking_daily_stats.bot_count + EXCLUDED.bot_count,
                desktop_count = cloaking_daily_stats.desktop_count + EXCLUDED.desktop_count,
                country_count = cloaking_daily_stats.country_count + EXCLUDED.country_count,
                updated_at = NOW()
        `, [d.allowed, d.blocked, d.bot, d.desktop, d.country]);
    } catch (err) {
        // Re-add deltas to buffer so we don't lose them
        pendingDelta.allowed += d.allowed;
        pendingDelta.blocked += d.blocked;
        pendingDelta.bot += d.bot;
        pendingDelta.desktop += d.desktop;
        pendingDelta.country += d.country;
        console.error('⚠️ Cloaking flush failed (will retry next interval):', err.message);
    }
}

// Start periodic flush (only once)
let flushTimer = null;
function startFlushTimer() {
    if (flushTimer) return;
    flushTimer = setInterval(flushPendingToDb, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
    // Also flush on shutdown signals
    const flushOnExit = async () => {
        try { await flushPendingToDb(); } catch {}
    };
    process.once('SIGTERM', flushOnExit);
    process.once('SIGINT', flushOnExit);
    process.once('beforeExit', flushOnExit);
}

function pushRecent(arr, entry) {
    arr.unshift(entry);
    if (arr.length > 50) arr.length = 50;
}

// ── Bot detection patterns ──
const BOT_PATTERNS = [
    /googlebot/i,
    /bingbot/i,
    /slurp/i,
    /duckduckbot/i,
    /baiduspider/i,
    /yandexbot/i,
    /facebookexternalhit/i,
    /facebot/i,
    /twitterbot/i,
    /linkedinbot/i,
    /whatsapp/i,
    /telegrambot/i,
    /pinterestbot/i,
    /perfectpay/i,
    /hotmart/i,
    /monetizze/i,
    /semrush/i,
    /ahrefs/i,
    /mj12bot/i,
    /dotbot/i,
    /petalbot/i,
    /bytespider/i,
    /gptbot/i,
    /chatgpt/i,
    /claudebot/i,
    /applebot/i,
    /headlesschrome/i,
    /phantomjs/i,
    /puppeteer/i,
    /playwright/i,
    /selenium/i,
    /crawl/i,
    /spider/i,
    /bot\b/i,
    /scraper/i
];

// ── AdSpy Tools detection (ZERO risk - these are spy tool User-Agents) ──
const ADSPY_PATTERNS = [
    /adspy/i,
    /bigspy/i,
    /poweradspy/i,
    /dropispy/i,
    /pipiads/i,
    /adplexity/i,
    /spyfu/i,
    /socialadscout/i,
    /adbeat/i,
    /whatrunswhere/i,
    /adsector/i,
    /anstrex/i,
    /adsviser/i,
    /adheart/i,
    /minea/i,
    /droppoint/i,
    /ecomhunt/i,
    /niche\s*scraper/i,
    /commerce\s*inspector/i,
    /intelligynce/i,
    /sell\s*the\s*trend/i,
    /pexda/i,
    /thieve/i,
    /spypush/i,
    /mobidea/i,
    /adplexity/i
];

// ── Suspicious Referrers (spy/scraper sites - ZERO risk to block) ──
const SUSPICIOUS_REFERRERS = [
    'adspy.com',
    'bigspy.com',
    'poweradspy.com',
    'dropispy.com',
    'pipiads.com',
    'adplexity.com',
    'spyfu.com',
    'socialadscout.com',
    'anstrex.com',
    'adheart.me',
    'minea.com',
    'droppoint.io',
    'ecomhunt.com',
    'nichescraper.com',
    'commerceinspector.com',
    'pexda.com',
    'thieve.co',
    'spypush.com',
    'similarweb.com',
    'builtwith.com',
    'wappalyzer.com'
];

// ── Datacenter/Cloud Provider ASN names (scrapers often run on these) ──
const DATACENTER_PATTERNS = [
    /amazon/i,
    /aws/i,
    /google\s*cloud/i,
    /microsoft\s*azure/i,
    /digitalocean/i,
    /linode/i,
    /vultr/i,
    /ovh/i,
    /hetzner/i,
    /contabo/i,
    /hostinger/i,
    /cloudflare/i,
    /oracle\s*cloud/i,
    /ibm\s*cloud/i,
    /alibaba\s*cloud/i,
    /tencent\s*cloud/i,
    /scaleway/i,
    /upcloud/i
];

// ── Rate limiting cache (IP -> { count, firstRequestTime }) ──
const rateLimitCache = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute window
const RATE_LIMIT_MAX_REQUESTS = 30; // max 30 page requests per minute (very generous)
const RATE_LIMIT_CLEANUP_INTERVAL = 5 * 60 * 1000; // cleanup every 5 min

// Cleanup old rate limit entries periodically
setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of rateLimitCache) {
        if (now - data.firstRequestTime > RATE_LIMIT_WINDOW_MS * 2) {
            rateLimitCache.delete(ip);
        }
    }
}, RATE_LIMIT_CLEANUP_INTERVAL).unref?.();

function checkRateLimit(ip) {
    if (!ip) return false; // can't rate limit without IP
    
    const now = Date.now();
    const data = rateLimitCache.get(ip);
    
    if (!data) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false; // not rate limited
    }
    
    // Reset window if expired
    if (now - data.firstRequestTime > RATE_LIMIT_WINDOW_MS) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false;
    }
    
    // Increment and check
    data.count++;
    if (data.count > RATE_LIMIT_MAX_REQUESTS) {
        return true; // RATE LIMITED
    }
    
    return false;
}

function isAdSpyTool(ua) {
    if (!ua) return false;
    return ADSPY_PATTERNS.some(p => p.test(ua));
}

function isSuspiciousReferrer(referrer) {
    if (!referrer) return false;
    const lower = referrer.toLowerCase();
    return SUSPICIOUS_REFERRERS.some(domain => lower.includes(domain));
}

// ── Mobile detection via User-Agent ──
const MOBILE_PATTERNS = [
    /Android/i,
    /webOS/i,
    /iPhone/i,
    /iPad/i,
    /iPod/i,
    /BlackBerry/i,
    /IEMobile/i,
    /Opera Mini/i,
    /Mobile/i,
    /mobile/i,
    /CriOS/i,
    /FxiOS/i
];

function isBot(ua) {
    if (!ua) return true; // no UA = suspicious
    return BOT_PATTERNS.some(p => p.test(ua));
}

function isMobile(ua) {
    if (!ua) return false;
    return MOBILE_PATTERNS.some(p => p.test(ua));
}

function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = forwarded.split(',')[0].trim();
        if (first) return first;
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress || null;
}

/**
 * Get country from cache - NON-BLOCKING
 * If not in cache, returns null immediately and fetches in background
 * This prevents 100-300ms delay for first-time visitors
 * Spies will be blocked on their SECOND visit (after cache is populated)
 */
function getCountryCached(ip) {
    if (!ip) return null;

    const cached = geoResultCache.get(ip);
    if (cached && Date.now() - cached.ts < GEO_RESULT_TTL) {
        return cached.code;
    }

    // Not in cache - fetch in BACKGROUND (non-blocking)
    // First visit passes through, second visit will be blocked if needed
    fetchCountryInBackground(ip);
    
    return null; // Return null = don't block this request
}

/**
 * Fetch country in background and store in cache
 * Called when IP is not in cache - populates cache for future requests
 */
function fetchCountryInBackground(ip) {
    // Mark as "pending" to avoid multiple parallel fetches for same IP
    if (geoResultCache.get(ip)?.pending) return;
    geoResultCache.set(ip, { code: null, ts: Date.now(), pending: true });

    getCountryFromIP(ip).then(geo => {
        const code = geo?.country_code?.toUpperCase() || null;
        geoResultCache.set(ip, { code, ts: Date.now() });
        
        if (code) {
            console.log(`🌍 Background geo lookup: ${ip} -> ${code}`);
        }

        // Cleanup old entries periodically
        if (geoResultCache.size > 5000) {
            const now = Date.now();
            for (const [k, v] of geoResultCache) {
                if (now - v.ts > GEO_RESULT_TTL) geoResultCache.delete(k);
            }
        }
    }).catch(() => {
        // On error, remove pending flag so it can retry later
        geoResultCache.delete(ip);
    });
}

// ── Funnel paths that should be cloaked ──
const FUNNEL_PREFIXES = ['/ingles', '/espanhol', '/portugues', '/frances', '/en', '/es', '/pt', '/fr', '/mtz-en', '/mtz-es', '/insta-es', '/insta-en'];

// Paths that should NEVER be cloaked (API, admin, webhooks, tracking)
const SKIP_PREFIXES = ['/api/', '/admin', '/t/'];

// Path SUFFIXES that should never be cloaked even when inside a funnel prefix.
// Used for email-recovery bridge pages: leads receive a link in their inbox
// and may open it from any device (desktop, mobile) and any country, so the
// cloaking rules (block desktop / block BR) would lock real customers out.
// Recovery URLs are not exposed to ad reviewers (they only live in emails),
// so whitelisting them here does not weaken cloaking for paid traffic.
const SKIP_SUFFIX_PATTERNS = [
    /\/recovery(\/|$)/i
];

// ── Asset extensions that should NOT be counted in cloaking stats ──
// These are loaded automatically by browsers after the main page loads.
// Counting them would inflate visitor numbers by 10-20x.
const ASSET_EXTENSIONS = [
    '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.mp3', '.mp4', '.webm', '.ogg', '.wav',
    '.json', '.xml', '.txt', '.map', '.pdf'
];

function isAssetRequest(pathname) {
    const lower = pathname.toLowerCase();
    return ASSET_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function isFunnelPath(pathname) {
    const lower = pathname.toLowerCase();
    return FUNNEL_PREFIXES.some(p => lower === p || lower.startsWith(p + '/'));
}

function isSkipPath(pathname) {
    const lower = pathname.toLowerCase();
    if (SKIP_PREFIXES.some(p => lower.startsWith(p))) return true;
    if (SKIP_SUFFIX_PATTERNS.some(re => re.test(lower))) return true;
    return false;
}

/**
 * Creates the cloaking middleware.
 * Call once at startup, returns the Express middleware function.
 */
function createCloakingMiddleware() {
    let enabled = (process.env.CLOAKING_ENABLED || 'true').toLowerCase() === 'true';
    const whiteURL = process.env.CLOAKING_WHITE_URL || '';
    const blockedCountries = (process.env.CLOAKING_BLOCKED_COUNTRIES || 'BR')
        .split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
    const blockDesktop = (process.env.CLOAKING_BLOCK_DESKTOP || 'true').toLowerCase() === 'true';
    const cloakDomains = (process.env.CLOAKING_DOMAINS || '')
        .split(',').map(d => d.trim().toLowerCase()).filter(Boolean);

    // ── Advanced filter toggles (can be changed at runtime via admin panel) ──
    let filterAdSpy = true;      // Block AdSpy tools (ZERO risk - always on by default)
    let filterReferrer = true;   // Block suspicious referrers (ZERO risk - always on by default)
    let filterRateLimit = true;  // Block rate-limited IPs (LOW risk - on by default)
    let filterDatacenter = false; // Block datacenter IPs (MEDIUM risk - off by default)
    let filterVPN = false;        // Block VPN/Proxy (MEDIUM risk - off by default)

    // ── Bypass config (lets developer test funnels without tripping the cloaker) ──
    const bypassToken = (process.env.CLOAKING_BYPASS_TOKEN || '').trim();
    const allowedIps = (process.env.CLOAKING_ALLOWED_IPS || '')
        .split(',').map(s => s.trim()).filter(Boolean);
    const BYPASS_COOKIE = 'cloak_bypass';
    const BYPASS_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
    const BYPASS_QUERY_KEYS = ['cloak_bypass', 'cb'];

    function getQueryToken(req) {
        for (const k of BYPASS_QUERY_KEYS) {
            if (req.query && typeof req.query[k] === 'string' && req.query[k]) return req.query[k];
        }
        return null;
    }

    function getCookieToken(req) {
        // cookie-parser populates req.cookies
        return (req.cookies && req.cookies[BYPASS_COOKIE]) || null;
    }

    const middleware = async (req, res, next) => {
        const host = (req.hostname || '').toLowerCase();
        const isCloakDomain = cloakDomains.length > 0 && cloakDomains.some(d => host.includes(d));

        // On cloaking domains: cloak everything except API/admin paths
        // On other domains: only cloak funnel paths
        if (isCloakDomain) {
            if (isSkipPath(req.path)) return next();
        } else {
            if (!isFunnelPath(req.path)) return next();
        }

        // Skip asset requests (CSS, JS, images, fonts, etc.)
        // These are loaded automatically by browsers and would inflate visitor counts
        if (isAssetRequest(req.path)) return next();

        // Skip if disabled
        if (!enabled) return next();

        // Need a white URL to redirect to
        if (!whiteURL) return next();

        // Skip non-GET requests (API calls etc)
        if (req.method !== 'GET') return next();

        const ua = req.headers['user-agent'] || '';
        const ip = getClientIP(req);

        // ── BYPASS CHECK (runs before any block reason) ──
        // 1) Token via query or cookie. Query also persists as cookie for 30 days.
        if (bypassToken) {
            const qTok = getQueryToken(req);
            const cTok = getCookieToken(req);
            const matched = (qTok && qTok === bypassToken) || (cTok && cTok === bypassToken);
            if (matched) {
                if (qTok && qTok === bypassToken) {
                    // Persist so subsequent requests don't need ?cloak_bypass=...
                    try {
                        res.cookie(BYPASS_COOKIE, bypassToken, {
                            maxAge: BYPASS_COOKIE_MAX_AGE_MS,
                            httpOnly: true,
                            secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                            sameSite: 'lax',
                            path: '/'
                        });
                    } catch {}
                }
                stats.bypassed++;
                stats.byBypass.token++;
                pushRecent(stats.recentBypassed, {
                    ts: new Date().toISOString(),
                    ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                    via: 'token',
                    path: req.path,
                    ua: ua.substring(0, 60)
                });
                return next();
            }
        }
        // 2) IP allowlist (covers curl/healthchecks and your own static IPs)
        if (ip && allowedIps.length > 0 && allowedIps.includes(ip)) {
            stats.bypassed++;
            stats.byBypass.ip++;
            pushRecent(stats.recentBypassed, {
                ts: new Date().toISOString(),
                ip: ip.replace(/\d+$/, 'xxx'),
                via: 'ip',
                path: req.path,
                ua: ua.substring(0, 60)
            });
            return next();
        }

        let blockReason = null;
        const referrer = req.headers['referer'] || req.headers['referrer'] || '';

        // 1) Bot check (fastest, no async)
        if (isBot(ua)) {
            blockReason = 'bot';
        }

        // 2) AdSpy tool detection (ZERO risk - these are spy tool UAs)
        if (!blockReason && filterAdSpy && isAdSpyTool(ua)) {
            blockReason = 'adspy';
        }

        // 3) Suspicious referrer (ZERO risk - coming from spy sites)
        if (!blockReason && filterReferrer && isSuspiciousReferrer(referrer)) {
            blockReason = 'referrer';
        }

        // 4) Desktop check (fast, no async)
        if (!blockReason && blockDesktop && !isMobile(ua)) {
            blockReason = 'desktop';
        }

        // 5) Country check (async geo lookup)
        if (!blockReason && blockedCountries.length > 0) {
            const country = await getCountryCached(ip);
            if (country && blockedCountries.includes(country)) {
                blockReason = 'country';
            }
        }

        // 6) Rate limiting (LOW risk - blocks aggressive scrapers)
        if (!blockReason && filterRateLimit && checkRateLimit(ip)) {
            blockReason = 'ratelimit';
        }

        // 7) VPN/Proxy and Datacenter detection (MEDIUM risk - async API call)
        // Debug: log filter states
        if (filterVPN || filterDatacenter) {
            console.log(`🔍 VPN/DC filters active - filterVPN=${filterVPN}, filterDatacenter=${filterDatacenter}`);
        }
        if (!blockReason && (filterVPN || filterDatacenter)) {
            try {
                const vpnInfo = await checkVPNProxy(ip);
                console.log(`🔍 VPN check for ${ip}: proxy=${vpnInfo.proxy}, hosting=${vpnInfo.hosting}, source=${vpnInfo.source}`);
                if (filterVPN && vpnInfo.proxy) {
                    blockReason = 'vpn';
                    console.log(`🚫 Blocking ${ip} - VPN/Proxy detected`);
                } else if (filterDatacenter && vpnInfo.hosting) {
                    blockReason = 'datacenter';
                    console.log(`🚫 Blocking ${ip} - Datacenter detected`);
                }
            } catch (e) {
                console.log(`⚠️ VPN check failed for ${ip}: ${e.message}`);
                // Silently fail - don't block if API fails
            }
        }

        if (blockReason) {
            stats.blocked++;
            stats.byReason[blockReason] = (stats.byReason[blockReason] || 0) + 1;
            pendingDelta.blocked++;
            if (blockReason === 'bot') pendingDelta.bot++;
            else if (blockReason === 'desktop') pendingDelta.desktop++;
            else if (blockReason === 'country') pendingDelta.country++;
            else if (blockReason === 'adspy') pendingDelta.adspy = (pendingDelta.adspy || 0) + 1;
            else if (blockReason === 'referrer') pendingDelta.referrer = (pendingDelta.referrer || 0) + 1;
            else if (blockReason === 'ratelimit') pendingDelta.ratelimit = (pendingDelta.ratelimit || 0) + 1;
            else if (blockReason === 'vpn') pendingDelta.vpn = (pendingDelta.vpn || 0) + 1;
            else if (blockReason === 'datacenter') pendingDelta.datacenter = (pendingDelta.datacenter || 0) + 1;
            pushRecent(stats.recentBlocked, {
                ts: new Date().toISOString(),
                ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                reason: blockReason,
                ua: ua.substring(0, 80),
                path: req.path,
                ref: referrer ? referrer.substring(0, 60) : ''
            });

            return res.redirect(302, whiteURL);
        }

        // Allowed through
        stats.allowed++;
        pendingDelta.allowed++;
        pushRecent(stats.recentAllowed, {
            ts: new Date().toISOString(),
            ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
            path: req.path,
            ua: ua.substring(0, 40)
        });

        next();
    };

    // Start periodic flush so historic chart gets data
    startFlushTimer();

    // Expose toggle + stats for admin routes
    middleware.toggle = (state) => { enabled = state; };
    middleware.isEnabled = () => enabled;
    middleware.getStats = () => ({
        enabled,
        whiteURL: whiteURL ? whiteURL.substring(0, 60) + '...' : '(not set)',
        blockedCountries,
        blockDesktop,
        bypass: {
            tokenConfigured: Boolean(bypassToken),
            allowedIpCount: allowedIps.length
        },
        filters: {
            adspy: filterAdSpy,
            referrer: filterReferrer,
            ratelimit: filterRateLimit,
            datacenter: filterDatacenter,
            vpn: filterVPN
        },
        ...stats
    });
    middleware.resetStats = () => {
        stats.blocked = 0;
        stats.allowed = 0;
        stats.bypassed = 0;
        stats.byReason = { country: 0, desktop: 0, bot: 0, adspy: 0, referrer: 0, ratelimit: 0, vpn: 0, datacenter: 0 };
        stats.byBypass = { ip: 0, token: 0 };
        stats.recentBlocked = [];
        stats.recentAllowed = [];
        stats.recentBypassed = [];
        stats.startedAt = new Date().toISOString();
        rateLimitCache.clear();
    };
    middleware.flushNow = flushPendingToDb;
    
    // ── Advanced filter controls ──
    middleware.getFilters = () => ({
        adspy: filterAdSpy,
        referrer: filterReferrer,
        ratelimit: filterRateLimit,
        datacenter: filterDatacenter,
        vpn: filterVPN
    });
    middleware.setFilter = (filterName, state) => {
        switch (filterName) {
            case 'adspy': filterAdSpy = Boolean(state); break;
            case 'referrer': filterReferrer = Boolean(state); break;
            case 'ratelimit': filterRateLimit = Boolean(state); break;
            case 'datacenter': filterDatacenter = Boolean(state); break;
            case 'vpn': filterVPN = Boolean(state); break;
            default: return false;
        }
        console.log(`🛡️ Cloaking filter "${filterName}" ${state ? 'ENABLED' : 'DISABLED'}`);
        return true;
    };

    return middleware;
}

module.exports = { createCloakingMiddleware };
