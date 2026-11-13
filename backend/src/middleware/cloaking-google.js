/**
 * Google Ads Cloaking Middleware
 * 
 * Sistema separado e mais agressivo para campanhas Google Ads.
 * Não afeta o cloaking do Meta Ads que já funciona.
 * 
 * Técnicas implementadas:
 * 1. Detecção avançada de Google crawlers (IP ranges, ASN, padrões)
 * 2. Delay no redirect para evitar detecção
 * 3. Passthrough rate configurável
 * 4. Bridge page intermediária
 * 5. Detecção de comportamento JavaScript
 */

const pool = require('../database');

// ── Google ASN Numbers (Autonomous System Numbers) ──
// Google usa esses ASNs para seus crawlers
const GOOGLE_ASNS = [
    'AS15169', // Google LLC
    'AS396982', // Google Cloud
    'AS36384', // Google Fiber
    'AS36040', // Google Access
    'AS19527', // Google
    'AS36492', // Google
    'AS139070', // Google Cloud (Asia)
    'AS139190', // Google Cloud (Asia)
];

// ── Google IP Ranges (principais) ──
// Ranges conhecidos usados pelo Googlebot e crawlers
const GOOGLE_IP_RANGES = [
    // Googlebot documented ranges
    { start: '66.249.64.0', end: '66.249.95.255' },
    { start: '64.233.160.0', end: '64.233.191.255' },
    { start: '72.14.192.0', end: '72.14.255.255' },
    { start: '209.85.128.0', end: '209.85.255.255' },
    { start: '216.239.32.0', end: '216.239.63.255' },
    { start: '74.125.0.0', end: '74.125.255.255' },
    { start: '173.194.0.0', end: '173.194.255.255' },
    { start: '142.250.0.0', end: '142.251.255.255' },
    { start: '172.217.0.0', end: '172.217.255.255' },
    { start: '108.177.0.0', end: '108.177.127.255' },
    // Google Cloud ranges (crawlers podem vir daqui)
    { start: '34.64.0.0', end: '34.127.255.255' },
    { start: '35.184.0.0', end: '35.255.255.255' },
];

// ── Google User-Agent patterns ──
const GOOGLE_UA_PATTERNS = [
    /googlebot/i,
    /google-inspectiontool/i,
    /google-structured-data-testing-tool/i,
    /google-adwords/i,
    /adsbot-google/i,
    /mediapartners-google/i,
    /google-read-aloud/i,
    /feedfetcher-google/i,
    /google-site-verification/i,
    /googleweblight/i,
    /google-physicalweb/i,
    /google-certificates-bridge/i,
    /storebot-google/i,
    /google-extended/i,
    /apis-google/i,
    // Padrões genéricos que Google pode usar
    /chrome-lighthouse/i,
    /pagespeed/i,
];

// ── Suspicious patterns (ferramentas de análise) ──
const SUSPICIOUS_PATTERNS = [
    /headlesschrome/i,
    /phantomjs/i,
    /puppeteer/i,
    /playwright/i,
    /selenium/i,
    /webdriver/i,
    /crawl/i,
    /spider/i,
    /bot\b/i,
    /scraper/i,
    /http-client/i,
    /curl/i,
    /wget/i,
    /python-requests/i,
    /go-http-client/i,
    /java\//i,
    /okhttp/i,
    /axios/i,
];

// ── Stats tracking ──
const stats = {
    total: 0,
    blocked: 0,
    delayed: 0,
    passthrough: 0,
    allowed: 0,
    byReason: {
        google_ip: 0,
        google_ua: 0,
        suspicious_ua: 0,
        no_js: 0,
        passthrough_random: 0,
    },
    recentBlocked: [],
    startedAt: new Date().toISOString()
};

function pushRecent(arr, entry) {
    arr.unshift(entry);
    if (arr.length > 30) arr.length = 30;
}

// ── IP utilities ──
function ipToLong(ip) {
    if (!ip || typeof ip !== 'string') return 0;
    const parts = ip.split('.');
    if (parts.length !== 4) return 0;
    return parts.reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0;
}

function isIpInRange(ip, range) {
    const ipLong = ipToLong(ip);
    const startLong = ipToLong(range.start);
    const endLong = ipToLong(range.end);
    return ipLong >= startLong && ipLong <= endLong;
}

function isGoogleIP(ip) {
    if (!ip) return false;
    return GOOGLE_IP_RANGES.some(range => isIpInRange(ip, range));
}

function isGoogleUA(ua) {
    if (!ua) return false;
    return GOOGLE_UA_PATTERNS.some(p => p.test(ua));
}

function isSuspiciousUA(ua) {
    if (!ua) return true; // No UA is suspicious
    return SUSPICIOUS_PATTERNS.some(p => p.test(ua));
}

function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = forwarded.split(',')[0].trim();
        if (first) return first;
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress || null;
}

// ── Bridge Page HTML ──
function getBridgePageHTML(config) {
    const { title, description, buttonText, targetUrl, delay } = config;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    <meta name="description" content="${description}">
    <meta name="robots" content="index, follow">
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
        }
        .container {
            background: white;
            border-radius: 20px;
            padding: 40px;
            max-width: 500px;
            text-align: center;
            box-shadow: 0 20px 60px rgba(0,0,0,0.3);
        }
        .icon { font-size: 64px; margin-bottom: 20px; }
        h1 { color: #1a1a2e; margin-bottom: 16px; font-size: 28px; }
        p { color: #666; line-height: 1.6; margin-bottom: 24px; }
        .cta-btn {
            display: inline-block;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 16px 40px;
            border-radius: 30px;
            text-decoration: none;
            font-weight: 600;
            font-size: 18px;
            transition: transform 0.2s, box-shadow 0.2s;
        }
        .cta-btn:hover {
            transform: translateY(-2px);
            box-shadow: 0 10px 30px rgba(102, 126, 234, 0.4);
        }
        .features {
            display: flex;
            justify-content: center;
            gap: 30px;
            margin-top: 30px;
            padding-top: 30px;
            border-top: 1px solid #eee;
        }
        .feature { text-align: center; }
        .feature-icon { font-size: 24px; margin-bottom: 8px; }
        .feature-text { font-size: 12px; color: #888; }
        .disclaimer {
            margin-top: 24px;
            font-size: 11px;
            color: #999;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="icon">📱</div>
        <h1>${title}</h1>
        <p>${description}</p>
        <a href="${targetUrl}" class="cta-btn" id="ctaBtn">${buttonText}</a>
        <div class="features">
            <div class="feature">
                <div class="feature-icon">🔒</div>
                <div class="feature-text">Secure</div>
            </div>
            <div class="feature">
                <div class="feature-icon">⚡</div>
                <div class="feature-text">Fast</div>
            </div>
            <div class="feature">
                <div class="feature-icon">✅</div>
                <div class="feature-text">Verified</div>
            </div>
        </div>
        <p class="disclaimer">By continuing, you agree to our Terms of Service and Privacy Policy.</p>
    </div>
    <script>
        // Track real user interaction
        document.getElementById('ctaBtn').addEventListener('click', function(e) {
            // Small delay to ensure tracking fires
            e.preventDefault();
            setTimeout(function() {
                window.location.href = '${targetUrl}';
            }, 100);
        });
        
        // Optional: auto-redirect after delay for real users
        // Only if they don't click the button
        ${delay > 0 ? `
        var autoRedirectTimer = setTimeout(function() {
            window.location.href = '${targetUrl}';
        }, ${delay * 1000});
        
        document.getElementById('ctaBtn').addEventListener('click', function() {
            clearTimeout(autoRedirectTimer);
        });
        ` : ''}
    </script>
</body>
</html>`;
}

// ── Safe Page HTML (for blocked traffic) ──
function getSafePageHTML() {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Mobile Security Tips</title>
    <meta name="description" content="Learn how to keep your mobile device secure with these essential tips.">
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: #f5f5f5;
            padding: 40px 20px;
            line-height: 1.6;
        }
        .container { max-width: 800px; margin: 0 auto; }
        h1 { color: #333; margin-bottom: 20px; }
        .card {
            background: white;
            border-radius: 12px;
            padding: 24px;
            margin-bottom: 20px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        }
        h2 { color: #444; margin-bottom: 12px; font-size: 20px; }
        p { color: #666; margin-bottom: 12px; }
        ul { padding-left: 20px; color: #666; }
        li { margin-bottom: 8px; }
    </style>
</head>
<body>
    <div class="container">
        <h1>📱 Mobile Security Tips</h1>
        <div class="card">
            <h2>Keep Your Device Updated</h2>
            <p>Regular software updates include security patches that protect your device from vulnerabilities.</p>
        </div>
        <div class="card">
            <h2>Use Strong Passwords</h2>
            <p>Create unique passwords for each account and consider using a password manager.</p>
            <ul>
                <li>Use at least 12 characters</li>
                <li>Mix letters, numbers, and symbols</li>
                <li>Avoid personal information</li>
            </ul>
        </div>
        <div class="card">
            <h2>Enable Two-Factor Authentication</h2>
            <p>Add an extra layer of security to your accounts with 2FA whenever possible.</p>
        </div>
        <div class="card">
            <h2>Be Careful with Public Wi-Fi</h2>
            <p>Avoid accessing sensitive information when connected to public networks.</p>
        </div>
    </div>
</body>
</html>`;
}

/**
 * Creates the Google Ads cloaking middleware
 */
function createGoogleCloakingMiddleware() {
    // ── Configuration (can be changed at runtime) ──
    let enabled = true;
    let passthroughRate = 0.12; // 12% of "clean" traffic sees safe page (reduces patterns)
    let redirectDelay = 4000; // 4 seconds delay before redirect
    let useBridgePage = true; // Use bridge page instead of direct redirect
    
    // Bridge page config
    let bridgeConfig = {
        title: 'Mobile Security Scanner',
        description: 'Check if your device has the latest security updates and protect your personal data.',
        buttonText: 'Start Free Scan →',
        targetUrl: '/mtz-en/', // Will be overridden per-request
        delay: 0 // Auto-redirect delay (0 = no auto-redirect)
    };

    // Paths that trigger Google cloaking (campaigns routed here)
    const GOOGLE_PATHS = ['/g/', '/google/', '/gads/'];
    
    function isGoogleCloakPath(pathname) {
        const lower = pathname.toLowerCase();
        return GOOGLE_PATHS.some(p => lower.startsWith(p));
    }

    // Map Google path to actual funnel path
    function mapToFunnelPath(googlePath) {
        // /g/en/ -> /mtz-en/
        // /g/es/ -> /mtz-es/
        // /g/en/light/ -> /mtz-en/light/
        const match = googlePath.match(/^\/g(?:oogle|ads)?\/([a-z]{2})(\/light)?(\/.*)?$/i);
        if (match) {
            const lang = match[1].toLowerCase();
            const light = match[2] || '';
            const rest = match[3] || '/';
            return `/mtz-${lang}${light}${rest}`;
        }
        // Default fallback
        return '/mtz-en/';
    }

    const middleware = async (req, res, next) => {
        // KILL SWITCH (13/11) — cloaker de terceiro assumiu.
        return next();

        // Only process Google campaign paths
        if (!isGoogleCloakPath(req.path)) {
            return next();
        }

        // Skip non-GET requests
        if (req.method !== 'GET') {
            return next();
        }

        if (!enabled) {
            // Cloaking disabled, redirect to funnel
            return res.redirect(302, mapToFunnelPath(req.path));
        }

        stats.total++;
        const ua = req.headers['user-agent'] || '';
        const ip = getClientIP(req);
        let blockReason = null;

        // ── Detection checks ──

        // 1. Google IP range check
        if (isGoogleIP(ip)) {
            blockReason = 'google_ip';
        }

        // 2. Google User-Agent check
        if (!blockReason && isGoogleUA(ua)) {
            blockReason = 'google_ua';
        }

        // 3. Suspicious User-Agent check
        if (!blockReason && isSuspiciousUA(ua)) {
            blockReason = 'suspicious_ua';
        }

        // 4. No User-Agent (bots often don't send UA)
        if (!blockReason && !ua) {
            blockReason = 'no_ua';
        }

        // 5. Random passthrough (even for "clean" traffic)
        // This reduces patterns - some real users see safe page
        if (!blockReason && Math.random() < passthroughRate) {
            blockReason = 'passthrough_random';
        }

        // ── Handle blocked traffic ──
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

            // Show safe page
            res.setHeader('Content-Type', 'text/html');
            return res.send(getSafePageHTML());
        }

        // ── Handle allowed traffic ──
        stats.allowed++;
        const targetPath = mapToFunnelPath(req.path);

        if (useBridgePage) {
            // Show bridge page with CTA button
            const pageConfig = {
                ...bridgeConfig,
                targetUrl: targetPath + (req.search || '')
            };
            res.setHeader('Content-Type', 'text/html');
            return res.send(getBridgePageHTML(pageConfig));
        } else {
            // Direct redirect with delay (client-side)
            const delayedRedirectHTML = `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Loading...</title>
    <script>
        setTimeout(function() {
            window.location.href = '${targetPath}${req.search || ''}';
        }, ${redirectDelay});
    </script>
</head>
<body>
    <div style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;">
        <p>Loading...</p>
    </div>
</body>
</html>`;
            res.setHeader('Content-Type', 'text/html');
            return res.send(delayedRedirectHTML);
        }
    };

    // ── Admin controls ──
    middleware.toggle = (state) => { enabled = state; };
    middleware.isEnabled = () => enabled;
    
    middleware.setPassthroughRate = (rate) => {
        passthroughRate = Math.max(0, Math.min(1, rate));
    };
    middleware.getPassthroughRate = () => passthroughRate;
    
    middleware.setRedirectDelay = (ms) => {
        redirectDelay = Math.max(0, Math.min(30000, ms));
    };
    middleware.getRedirectDelay = () => redirectDelay;
    
    middleware.setUseBridgePage = (use) => { useBridgePage = Boolean(use); };
    middleware.getUseBridgePage = () => useBridgePage;
    
    middleware.setBridgeConfig = (config) => {
        bridgeConfig = { ...bridgeConfig, ...config };
    };
    middleware.getBridgeConfig = () => ({ ...bridgeConfig });

    middleware.getStats = () => ({
        enabled,
        passthroughRate,
        redirectDelay,
        useBridgePage,
        bridgeConfig: { ...bridgeConfig },
        ...stats
    });

    middleware.resetStats = () => {
        stats.total = 0;
        stats.blocked = 0;
        stats.delayed = 0;
        stats.passthrough = 0;
        stats.allowed = 0;
        stats.byReason = {
            google_ip: 0,
            google_ua: 0,
            suspicious_ua: 0,
            no_js: 0,
            passthrough_random: 0,
        };
        stats.recentBlocked = [];
        stats.startedAt = new Date().toISOString();
    };

    return middleware;
}

module.exports = { createGoogleCloakingMiddleware };
