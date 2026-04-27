/**
 * Insta Stalker API Routes
 * Proxy para RapidAPI Pro-Social (Instagram data)
 * API key fica no servidor, não exposta no frontend
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');

// RapidAPI Config - usa mesma key do ZapSpy ou key separada
const PRO_SOCIAL_HOST = 'pro-social.p.rapidapi.com';
const getRapidAPIKey = () => process.env.RAPIDAPI_KEY_INSTA || process.env.RAPIDAPI_KEY;

// ── Rate limiting por IP ──
const rateLimitCache = new Map();
const RATE_LIMIT_MAX = 30; // 30 requests per minute
const RATE_LIMIT_WINDOW = 60 * 1000;

function checkRateLimit(ip) {
    const now = Date.now();
    const data = rateLimitCache.get(ip);
    
    if (!data || now - data.firstRequestTime > RATE_LIMIT_WINDOW) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false;
    }
    
    data.count++;
    return data.count > RATE_LIMIT_MAX;
}

// Cleanup rate limit cache periodically
setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of rateLimitCache) {
        if (now - data.firstRequestTime > RATE_LIMIT_WINDOW * 2) {
            rateLimitCache.delete(ip);
        }
    }
}, 5 * 60 * 1000).unref();

// ── Helper: Proxy request to RapidAPI ──
async function proxyToRapidAPI(endpoint, params = {}) {
    const apiKey = getRapidAPIKey();
    if (!apiKey) {
        throw new Error('RAPIDAPI_KEY not configured');
    }

    const qs = new URLSearchParams(params).toString();
    const url = `https://${PRO_SOCIAL_HOST}${endpoint}${qs ? '?' + qs : ''}`;

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            'x-rapidapi-key': apiKey,
            'x-rapidapi-host': PRO_SOCIAL_HOST
        },
        timeout: 30000
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`RapidAPI error: ${response.status} - ${text.substring(0, 200)}`);
    }

    return response.json();
}

// ── Get client IP ──
function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        return forwarded.split(',')[0].trim();
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress;
}

// ══════════════════════════════════════════════════════════════
// API ENDPOINTS
// ══════════════════════════════════════════════════════════════

/**
 * GET /api/insta/userid
 * Get Instagram user ID from username
 */
router.get('/userid', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username } = req.query;
    if (!username) {
        return res.status(400).json({ error: 'Username required' });
    }

    try {
        const data = await proxyToRapidAPI('/userid/', { username: username.replace(/^@/, '') });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userid error:', error.message);
        res.status(500).json({ error: error.message });
    }
});


/**
 * Pro Social API sometimes returns a rate-limit/throttle message stuffed into
 * data fields like full_name, public_email, biography. This sanitizes the
 * response by replacing those values with empty strings so the front-end does
 * not display "Access delayed. Only the owner of the page..." as if it were
 * the user's actual name.
 */
const RATE_LIMIT_MESSAGES = [
    'Access delayed. Only the owner of the page can access this information',
    'Acceso retrasado. Solo el propietario',
    'Access denied',
    'Rate limit exceeded'
];

function sanitizeRateLimitFields(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    
    if (Array.isArray(obj)) {
        return obj.map(sanitizeRateLimitFields);
    }
    
    const cleaned = {};
    for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string') {
            const isRateLimitMsg = RATE_LIMIT_MESSAGES.some(msg => value.startsWith(msg));
            cleaned[key] = isRateLimitMsg ? '' : value;
        } else if (value && typeof value === 'object') {
            cleaned[key] = sanitizeRateLimitFields(value);
        } else {
            cleaned[key] = value;
        }
    }
    return cleaned;
}

/**
 * GET /api/insta/userinfo
 * Get Instagram user info by user ID
 */
router.get('/userinfo', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userinfo/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userinfo error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userinfo-username
 * Get Instagram user info by username (with optional safe_url)
 */
router.get('/userinfo-username', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username, safe_url } = req.query;
    if (!username) {
        return res.status(400).json({ error: 'Username required' });
    }

    try {
        const params = { username: username.replace(/^@/, '') };
        if (safe_url === 'true') params.safe_url = 'true';
        
        const data = await proxyToRapidAPI('/userinfo_username/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userinfo-username error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userposts
 * Get user posts by user ID
 */
router.get('/userposts', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userposts/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userposts error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userfollowers
 * Get user followers by username or ID
 */
router.get('/userfollowers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username_or_id, max_id } = req.query;
    if (!username_or_id) {
        return res.status(400).json({ error: 'Username or ID required' });
    }

    try {
        const params = { username_or_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userfollowers/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userfollowers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userfollowing
 * Get who the user is following
 */
router.get('/userfollowing', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username_or_id, max_id } = req.query;
    if (!username_or_id) {
        return res.status(400).json({ error: 'Username or ID required' });
    }

    try {
        const params = { username_or_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userfollowing/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userfollowing error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userstories
 * Get user stories (if public or available)
 */
router.get('/userstories', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userstories/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userstories error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userreels
 * Get user reels
 */
router.get('/userreels', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userreels/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userreels error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userhighlights
 * Get user highlights (story highlights)
 */
router.get('/userhighlights', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userhighlights/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userhighlights error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/highlightdetail
 * Get highlight detail (stories inside a highlight)
 */
router.get('/highlightdetail', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { highlight_id } = req.query;
    if (!highlight_id) {
        return res.status(400).json({ error: 'Highlight ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userhighlightdetail/', { highlight_id });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta highlightdetail error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/usertagged
 * Get posts where user is tagged
 */
router.get('/usertagged', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/usertaggedposts/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta usertagged error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/similarusers
 * Get similar users (suggestions based on profile)
 */
router.get('/similarusers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/similarusers/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta similarusers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/search
 * Search for users
 */
router.get('/search', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { query } = req.query;
    if (!query) {
        return res.status(400).json({ error: 'Search query required' });
    }

    try {
        const data = await proxyToRapidAPI('/search/', { query });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta search error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postinfo
 * Get post/media details by shortcode or ID
 */
router.get('/postinfo', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { shortcode, media_id } = req.query;
    if (!shortcode && !media_id) {
        return res.status(400).json({ error: 'Shortcode or media_id required' });
    }

    try {
        const params = shortcode ? { shortcode } : { media_id };
        const data = await proxyToRapidAPI('/postinfo/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postinfo error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postcomments
 * Get comments on a post
 */
router.get('/postcomments', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { media_id, max_id } = req.query;
    if (!media_id) {
        return res.status(400).json({ error: 'Media ID required' });
    }

    try {
        const params = { media_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/postcomments/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postcomments error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postlikers
 * Get users who liked a post
 */
router.get('/postlikers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { media_id, max_id } = req.query;
    if (!media_id) {
        return res.status(400).json({ error: 'Media ID required' });
    }

    try {
        const params = { media_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/postlikers/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postlikers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/proxy-img
 * Proxy images to avoid CORS, with weserv.nl fallback and transparent GIF as last resort
 */

// 1x1 transparent GIF as final fallback (avoids broken image icons)
const TRANSPARENT_GIF = Buffer.from(
    'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    'base64'
);

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        return response;
    } finally {
        clearTimeout(timer);
    }
}

router.get('/proxy-img', async (req, res) => {
    const { url } = req.query;
    if (!url) {
        return res.status(400).send('URL required');
    }

    // Browser-like headers to avoid Instagram CDN blocks
    const browserHeaders = {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Sec-Fetch-Dest': 'image',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'cross-site',
        'Referer': 'https://www.instagram.com/'
    };

    res.setHeader('Cache-Control', 'public, max-age=86400');
    // CORS headers REQUIRED for face-api.js to read pixels via canvas
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    // Cross-Origin Resource Policy must allow cross-origin reads from canvas
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');

    // Handle preflight
    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    // Attempt 1: direct fetch from Instagram CDN
    try {
        const response = await fetchWithTimeout(url, { headers: browserHeaders }, 6000);
        if (response.ok) {
            const contentType = response.headers.get('content-type') || 'image/jpeg';
            res.setHeader('Content-Type', contentType);
            return response.body.pipe(res);
        }
        console.warn(`[proxy-img] Direct fetch returned ${response.status} for ${url.substring(0, 80)}`);
    } catch (err) {
        console.warn(`[proxy-img] Direct fetch failed: ${err.message}`);
    }

    // Attempt 2: fallback to images.weserv.nl
    try {
        const cleanUrl = url.replace(/^https?:\/\//, '');
        const weservUrl = `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}`;
        const response = await fetchWithTimeout(weservUrl, {}, 8000);
        if (response.ok) {
            const contentType = response.headers.get('content-type') || 'image/jpeg';
            res.setHeader('Content-Type', contentType);
            res.setHeader('X-Image-Source', 'weserv-fallback');
            return response.body.pipe(res);
        }
        console.warn(`[proxy-img] Weserv fallback returned ${response.status}`);
    } catch (err) {
        console.warn(`[proxy-img] Weserv fallback failed: ${err.message}`);
    }

    // Attempt 3: serve transparent GIF (no broken image icon)
    res.setHeader('Content-Type', 'image/gif');
    res.setHeader('X-Image-Source', 'transparent-fallback');
    return res.status(200).end(TRANSPARENT_GIF);
});

/**
 * POST /api/insta/lead
 * Capture lead from Insta Stalker funnel
 */
router.post('/lead', async (req, res) => {
    try {
        const {
            username_searched,
            visitor_id,
            fbc,
            fbp,
            user_agent,
            ip_address,
            utm_source,
            utm_medium,
            utm_campaign,
            utm_content,
            utm_term,
            language
        } = req.body;

        if (!username_searched) {
            return res.status(400).json({ error: 'Username searched required' });
        }

        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || user_agent || '';

        // Insert lead into database
        const result = await pool.query(`
            INSERT INTO insta_stalker_leads (
                username_searched, visitor_id, fbc, fbp,
                user_agent, ip_address, utm_source, utm_medium,
                utm_campaign, utm_content, utm_term, language,
                created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
            RETURNING id
        `, [
            username_searched,
            visitor_id || null,
            fbc || null,
            fbp || null,
            ua,
            ip_address || clientIP,
            utm_source || null,
            utm_medium || null,
            utm_campaign || null,
            utm_content || null,
            utm_term || null,
            language || 'es'
        ]);

        console.log(`📸 Insta Stalker lead: @${username_searched} (${language || 'es'})`);

        res.json({ success: true, lead_id: result.rows[0].id });
    } catch (error) {
        console.error('Insta lead error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/config
 * Get frontend config (pixel ID, etc) - NO sensitive data
 */
router.get('/config', (req, res) => {
    res.json({
        pixel_id_es: process.env.INSTA_PIXEL_ID_ES || 'YOUR_PIXEL_ID_ES',
        pixel_id_en: process.env.INSTA_PIXEL_ID_EN || 'YOUR_PIXEL_ID_EN',
        checkout_url_es: process.env.INSTA_CHECKOUT_URL_ES || 'https://pay.perfectpay.com.br/YOUR_CHECKOUT_ES',
        checkout_url_en: process.env.INSTA_CHECKOUT_URL_EN || 'https://pay.perfectpay.com.br/YOUR_CHECKOUT_EN',
        capi_enabled: process.env.INSTA_CAPI_ENABLED === 'true'
    });
});

/**
 * POST /api/insta/capi
 * Send event to Facebook Conversions API (Server-side tracking)
 */
router.post('/capi', async (req, res) => {
    const { event_name, event_time, user_data, custom_data, language } = req.body;

    if (!event_name) {
        return res.status(400).json({ error: 'event_name required' });
    }

    // Get the right pixel token based on language
    const pixelId = language === 'en' 
        ? process.env.INSTA_PIXEL_ID_EN 
        : process.env.INSTA_PIXEL_ID_ES;
    const accessToken = language === 'en'
        ? process.env.INSTA_PIXEL_TOKEN_EN
        : process.env.INSTA_PIXEL_TOKEN_ES;

    if (!pixelId || !accessToken || pixelId.includes('YOUR_')) {
        console.log('⚠️ Insta Stalker CAPI: Pixel not configured for', language);
        return res.json({ success: false, message: 'Pixel not configured' });
    }

    try {
        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || '';

        // Build CAPI event
        const eventData = {
            event_name,
            event_time: event_time || Math.floor(Date.now() / 1000),
            event_source_url: req.headers.referer || req.headers.origin,
            action_source: 'website',
            user_data: {
                client_ip_address: clientIP,
                client_user_agent: ua,
                fbc: user_data?.fbc || null,
                fbp: user_data?.fbp || null,
                external_id: user_data?.external_id || null
            }
        };

        if (custom_data) {
            eventData.custom_data = custom_data;
        }

        // Send to Facebook CAPI
        const response = await fetch(
            `https://graph.facebook.com/v18.0/${pixelId}/events?access_token=${accessToken}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ data: [eventData] })
            }
        );

        const result = await response.json();
        
        if (result.events_received) {
            console.log(`✅ CAPI [Insta ${language.toUpperCase()}] ${event_name}: success`);
            res.json({ success: true, events_received: result.events_received });
        } else {
            console.error(`❌ CAPI [Insta ${language.toUpperCase()}] ${event_name}: failed`, result);
            res.json({ success: false, error: result });
        }
    } catch (error) {
        console.error('CAPI error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/stats
 * Get Insta Stalker stats for admin panel
 */
router.get('/stats', async (req, res) => {
    try {
        const { days = 30 } = req.query;

        // Total leads
        const totalLeads = await pool.query(`
            SELECT COUNT(*) as total FROM insta_stalker_leads
            WHERE created_at >= NOW() - INTERVAL '${parseInt(days)} days'
        `);

        // Leads by language
        const byLanguage = await pool.query(`
            SELECT language, COUNT(*) as count
            FROM insta_stalker_leads
            WHERE created_at >= NOW() - INTERVAL '${parseInt(days)} days'
            GROUP BY language
        `);

        // Daily trend
        const dailyTrend = await pool.query(`
            SELECT DATE(created_at) as date, COUNT(*) as count
            FROM insta_stalker_leads
            WHERE created_at >= NOW() - INTERVAL '${parseInt(days)} days'
            GROUP BY DATE(created_at)
            ORDER BY date DESC
        `);

        // Top searched usernames
        const topSearched = await pool.query(`
            SELECT username_searched, COUNT(*) as count
            FROM insta_stalker_leads
            WHERE created_at >= NOW() - INTERVAL '${parseInt(days)} days'
            GROUP BY username_searched
            ORDER BY count DESC
            LIMIT 20
        `);

        res.json({
            total_leads: parseInt(totalLeads.rows[0]?.total || 0),
            by_language: byLanguage.rows,
            daily_trend: dailyTrend.rows,
            top_searched: topSearched.rows
        });
    } catch (error) {
        console.error('Insta stats error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
