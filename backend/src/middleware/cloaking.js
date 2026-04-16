/**
 * Cloaking Middleware
 * Filters visitors by country, device type, and known bots.
 * Brazil + Desktop + Bots → redirect to white page
 * Other countries + Mobile → serve real funnel
 */
const { getCountryFromIP } = require('../services/geolocation');

// ── Cache for geo results per IP (avoid repeated lookups) ──
const geoResultCache = new Map();
const GEO_RESULT_TTL = 5 * 60 * 1000; // 5 min

// ── Stats tracking ──
const stats = {
    blocked: 0,
    allowed: 0,
    byReason: { country: 0, desktop: 0, bot: 0 },
    recentBlocked: [],  // last 50
    recentAllowed: [],  // last 50
    startedAt: new Date().toISOString()
};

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

async function getCountryCached(ip) {
    if (!ip) return null;

    const cached = geoResultCache.get(ip);
    if (cached && Date.now() - cached.ts < GEO_RESULT_TTL) {
        return cached.code;
    }

    try {
        const geo = await getCountryFromIP(ip);
        const code = geo?.country_code?.toUpperCase() || null;
        geoResultCache.set(ip, { code, ts: Date.now() });

        // Cleanup old entries periodically
        if (geoResultCache.size > 5000) {
            const now = Date.now();
            for (const [k, v] of geoResultCache) {
                if (now - v.ts > GEO_RESULT_TTL) geoResultCache.delete(k);
            }
        }

        return code;
    } catch {
        return null;
    }
}

// ── Funnel paths that should be cloaked ──
const FUNNEL_PREFIXES = ['/ingles', '/espanhol', '/portugues', '/frances', '/en', '/es', '/pt', '/fr', '/mtz-en', '/mtz-es'];

// Paths that should NEVER be cloaked (API, admin, webhooks, tracking)
const SKIP_PREFIXES = ['/api/', '/admin', '/t/'];

function isFunnelPath(pathname) {
    const lower = pathname.toLowerCase();
    return FUNNEL_PREFIXES.some(p => lower === p || lower.startsWith(p + '/'));
}

function isSkipPath(pathname) {
    const lower = pathname.toLowerCase();
    return SKIP_PREFIXES.some(p => lower.startsWith(p));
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

        // Skip if disabled
        if (!enabled) return next();

        // Need a white URL to redirect to
        if (!whiteURL) return next();

        // Skip non-GET requests (API calls etc)
        if (req.method !== 'GET') return next();

        const ua = req.headers['user-agent'] || '';
        const ip = getClientIP(req);
        let blockReason = null;

        // 1) Bot check (fastest, no async)
        if (isBot(ua)) {
            blockReason = 'bot';
        }

        // 2) Desktop check (fast, no async)
        if (!blockReason && blockDesktop && !isMobile(ua)) {
            blockReason = 'desktop';
        }

        // 3) Country check (async geo lookup)
        if (!blockReason && blockedCountries.length > 0) {
            const country = await getCountryCached(ip);
            if (country && blockedCountries.includes(country)) {
                blockReason = 'country';
            }
        }

        if (blockReason) {
            stats.blocked++;
            stats.byReason[blockReason] = (stats.byReason[blockReason] || 0) + 1;
            pushRecent(stats.recentBlocked, {
                ts: new Date().toISOString(),
                ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                reason: blockReason,
                ua: ua.substring(0, 80),
                path: req.path
            });

            return res.redirect(302, whiteURL);
        }

        // Allowed through
        stats.allowed++;
        pushRecent(stats.recentAllowed, {
            ts: new Date().toISOString(),
            ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
            path: req.path,
            ua: ua.substring(0, 40)
        });

        next();
    };

    // Expose toggle + stats for admin routes
    middleware.toggle = (state) => { enabled = state; };
    middleware.isEnabled = () => enabled;
    middleware.getStats = () => ({
        enabled,
        whiteURL: whiteURL ? whiteURL.substring(0, 60) + '...' : '(not set)',
        blockedCountries,
        blockDesktop,
        ...stats
    });
    middleware.resetStats = () => {
        stats.blocked = 0;
        stats.allowed = 0;
        stats.byReason = { country: 0, desktop: 0, bot: 0 };
        stats.recentBlocked = [];
        stats.recentAllowed = [];
        stats.startedAt = new Date().toISOString();
    };

    return middleware;
}

module.exports = { createCloakingMiddleware };
