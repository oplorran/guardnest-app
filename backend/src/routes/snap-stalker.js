/**
 * Snap Stalker API Routes — funil "Snap Detect" (Snapchat)
 *
 * Espelha a arquitetura de insta-stalker.js (config/lead/step/capi/geo), mas a
 * CAMADA DE DADOS é bem diferente: o Snapchat quase não expõe dado público de
 * conta pessoal. Testes reais (getFullProfile):
 *
 *   - perfil público/criador  -> title, profilePictureUrl, subscriberCount, data de criação
 *   - conta pessoal comum     -> só displayName + snapcode (sem foto, sem story)
 *   - conta trancada          -> data: null (nada)
 *
 * Por isso o funil é SIMULAÇÃO-FIRST (modelo WhatsApp Spy) e usa 3 âncoras REAIS:
 *   1. SNAPCODE  — app.snapchat.com gera um código real e único p/ qualquer @
 *   2. BITMOJI   — quando existe, vem embutido em base64 no SVG do snapcode
 *   3. SPOTLIGHT — getSpotlightFeed devolve usernames e rostos reais do Snapchat
 *
 * REGRA DE OURO: este endpoint NUNCA falha de forma que trave o funil. Se a API
 * cair, devolvemos tier='locked' (que é o enquadramento mais persuasivo) e o
 * fluxo continua.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { getDetailedGeoFromIP } = require('../services/geolocation');
const { authenticateToken } = require('../middleware');
const { INSTA_PIXELS } = require('../config');
const { sendToFacebookCAPI } = require('../services/facebook-capi');
const { logApiCall } = require('../lib/api-usage-log');
const { generateSuspiciousPlaces } = require('../lib/suspicious-places');

// ── RapidAPI (Snapchat) ──
const SNAP_HOST = process.env.SNAP_RAPIDAPI_HOST || 'snapchat3.p.rapidapi.com';
const getSnapKey = () => process.env.RAPIDAPI_KEY_SNAP || process.env.RAPIDAPI_KEY_INSTA || process.env.RAPIDAPI_KEY;
// Provider de fallback opcional (ex.: snapchat-scraper2). Só entra em ação em
// 401/403/429/5xx/rede. Configure SNAP_RAPIDAPI_FALLBACK_HOST + _KEY.
const SNAP_FALLBACK_HOST = process.env.SNAP_RAPIDAPI_FALLBACK_HOST || null;
const getSnapFallbackKey = () => process.env.RAPIDAPI_KEY_SNAP_FALLBACK || null;

const SNAPCODE_BASE = 'https://app.snapchat.com/web/deeplink/snapcode';
const SNAP_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

// ── Caches em memória ──
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;      // perfis: 6h
const SNAPCODE_TTL_MS = 24 * 60 * 60 * 1000;  // snapcode/bitmoji: 24h
const FACES_TTL_MS = 12 * 60 * 60 * 1000;     // spotlight: 12h
const CACHE_MAX = 3000;
const EXISTS_TTL_MS = 24 * 60 * 60 * 1000;    // existência do @: 24h
const apiCache = new Map();      // key -> { json, ts }
const snapcodeCache = new Map(); // username -> { svg, bitmoji(Buffer|null), ts }
const existsCache = new Map();   // username -> { exists, ts }
let facesCache = { list: [], ts: 0 };

function cacheSet(map, key, val) {
    map.set(key, val);
    if (map.size > CACHE_MAX) map.delete(map.keys().next().value);
}

// ── Rate limit por IP ──
const rateLimitCache = new Map();
const RATE_LIMIT_MAX = 40;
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
setInterval(() => {
    const now = Date.now();
    for (const [ip, d] of rateLimitCache) {
        if (now - d.firstRequestTime > RATE_LIMIT_WINDOW * 2) rateLimitCache.delete(ip);
    }
}, 5 * 60 * 1000).unref();

function getClientIP(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return fwd.split(',')[0].trim();
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress;
}

const TRANSPARENT_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

async function fetchWithTimeout(url, options = {}, timeoutMs = 9000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/** Chama a RapidAPI do Snapchat com cache + failover + serve-stale. */
async function snapApi(endpoint, params = {}, opts = {}) {
    const { noCache = false } = opts;
    const qs = new URLSearchParams(params).toString();
    const operation = endpoint.replace(/^\/+|\/+$/g, '') || 'root';
    const cacheKey = operation + '?' + qs;

    if (!noCache) {
        const hit = apiCache.get(cacheKey);
        if (hit && (Date.now() - hit.ts) < CACHE_TTL_MS) return hit.json;
    }

    const providers = [];
    const key = getSnapKey();
    if (key) providers.push({ host: SNAP_HOST, key, tag: 'snapchat3' });
    if (SNAP_FALLBACK_HOST && getSnapFallbackKey()) {
        providers.push({ host: SNAP_FALLBACK_HOST, key: getSnapFallbackKey(), tag: 'snap_fallback' });
    }
    if (!providers.length) throw new Error('RAPIDAPI_KEY_SNAP not configured');

    let lastErr = null;
    for (let i = 0; i < providers.length; i++) {
        const p = providers[i];
        const startedAt = Date.now();
        try {
            const url = `https://${p.host}${endpoint}${qs ? '?' + qs : ''}`;
            const r = await fetchWithTimeout(url, {
                headers: { 'x-rapidapi-key': p.key, 'x-rapidapi-host': p.host },
            }, 15000);
            if (!r.ok) {
                const text = await r.text();
                const err = new Error(`SnapAPI ${r.status}: ${text.slice(0, 160)}`);
                err.statusCode = r.status;
                throw err;
            }
            const json = await r.json();
            logApiCall({ provider: p.tag, operation, ok: true, statusCode: 200, durationMs: Date.now() - startedAt });
            if (!noCache) cacheSet(apiCache, cacheKey, { json, ts: Date.now() });
            return json;
        } catch (err) {
            lastErr = err;
            logApiCall({ provider: p.tag, operation, ok: false, statusCode: err.statusCode || null, durationMs: Date.now() - startedAt, error: err.message });
            const code = err.statusCode || 0;
            const canFailover = (i < providers.length - 1) && (code === 401 || code === 403 || code === 429 || code >= 500 || code === 0);
            if (!canFailover) break;
        }
    }

    // Anti-apagão: último snapshot bom, mesmo expirado.
    const stale = apiCache.get(cacheKey);
    if (!noCache && stale) return stale.json;
    throw lastErr || new Error('SnapAPI request failed');
}

const cleanUsername = (u) => String(u || '').trim().replace(/^@+/, '').replace(/[^\w.\-]/g, '').slice(0, 40).toLowerCase();

/**
 * Busca o SVG do Snapcode (endpoint público da própria Snapchat, sem custo de
 * API) e extrai o Bitmoji embutido em base64, quando existe.
 * Sempre funciona: a Snapchat devolve 200 + código válido para qualquer @.
 */
async function getSnapcode(username) {
    const hit = snapcodeCache.get(username);
    if (hit && (Date.now() - hit.ts) < SNAPCODE_TTL_MS) return hit;

    const url = `${SNAPCODE_BASE}?username=${encodeURIComponent(username)}&type=SVG&bitmoji=enable`;
    const r = await fetchWithTimeout(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
    }, 9000);
    if (!r.ok) throw new Error(`snapcode ${r.status}`);
    const svg = await r.text();

    // Bitmoji: <image xlink:href="data:image/png;base64,....">
    let bitmoji = null;
    const m = svg.match(/href="data:image\/(png|jpeg);base64,([^"]+)"/);
    if (m && m[2]) {
        try { bitmoji = { buf: Buffer.from(m[2], 'base64'), mime: `image/${m[1]}` }; } catch (e) {}
    }
    const entry = { svg, bitmoji, ts: Date.now() };
    cacheSet(snapcodeCache, username, entry);
    return entry;
}

/**
 * Confirma se o @ existe de fato.
 *
 * O getFullProfile devolve `info: null` tanto para conta inexistente quanto
 * para conta sem superfície pública, e o Snapcode é gerado para QUALQUER
 * string — então nenhum dos dois prova existência. www.snapchat.com/add/<u>
 * responde 200 para conta real (inclusive pessoal) e 404 para inexistente.
 * HEAD seguindo redirect resolve isso em ~0.5s sem baixar corpo.
 *
 * Retorna true/false, ou null quando não foi possível verificar (nesse caso
 * quem chama deve seguir sem afirmar nada).
 */
async function accountExists(username) {
    const hit = existsCache.get(username);
    if (hit && (Date.now() - hit.ts) < EXISTS_TTL_MS) return hit.exists;

    try {
        const r = await fetchWithTimeout(`https://www.snapchat.com/add/${encodeURIComponent(username)}`, {
            method: 'HEAD',
            redirect: 'follow',
            headers: { 'User-Agent': SNAP_UA },
        }, 6000);

        // Só 200 e 404 são conclusivos; qualquer outro status é indefinido.
        let exists = null;
        if (r.status === 200) exists = true;
        else if (r.status === 404) exists = false;

        if (exists !== null) cacheSet(existsCache, username, { exists, ts: Date.now() });
        return exists;
    } catch (e) {
        console.warn(`[snap] exists @${username} falhou: ${e.message}`);
        return null;
    }
}

/** Normaliza getFullProfile em algo estável — e sempre "vendável". */
function normalizeProfile(username, json) {
    const data = json && json.data ? json.data : null;
    const info = data && data.profile ? data.profile.info : null;

    if (!info) {
        // Nada público: o enquadramento mais forte do funil.
        return {
            username,
            display_name: null,
            avatar_url: null,
            bio: null,
            subscriber_count: null,
            created_at: null,
            account_age_days: null,
            has_story: false,
            has_highlights: false,
            has_spotlight: false,
            tier: 'locked',
            lock_level: 3,
            privacy_score: 98,
        };
    }

    const display = info.title || info.displayName || info.mutableName || null;
    const subs = info.subscriberCount != null ? parseInt(info.subscriberCount, 10) : null;
    const createdMs = info.creationTimestampMs && info.creationTimestampMs.value
        ? parseInt(info.creationTimestampMs.value, 10) : null;
    const hasStory = !!info.hasStory;
    const hasHl = !!info.hasCuratedHighlights;
    const hasSpot = !!info.hasSpotlightHighlights;

    // subscriberCount só existe em perfil público (criador/negócio). Conta
    // pessoal cai em 'personal': existe, mas sem superfície pública.
    const tier = subs != null ? 'public_creator' : 'personal';

    return {
        username,
        display_name: display,
        avatar_url: info.profilePictureUrl || info.squareHeroImageUrl || null,
        bio: info.bio || null,
        subscriber_count: Number.isFinite(subs) ? subs : null,
        created_at: createdMs ? new Date(createdMs).toISOString() : null,
        account_age_days: createdMs ? Math.floor((Date.now() - createdMs) / 86400000) : null,
        has_story: hasStory,
        has_highlights: hasHl,
        has_spotlight: hasSpot,
        tier,
        lock_level: tier === 'personal' ? 2 : 1,
        privacy_score: tier === 'personal' ? 91 : 64,
    };
}

// ══════════════════════════════════════════════════════════════
// GET /api/snap/profile?username=alvo
// Coração da etapa de "localizamos a conta". Combina API + snapcode + bitmoji.
// NUNCA retorna erro fatal: na pior hipótese devolve tier='locked'.
// ══════════════════════════════════════════════════════════════
router.get('/profile', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) return res.status(429).json({ error: 'Rate limit exceeded' });

    const username = cleanUsername(req.query.username);
    if (!username) return res.status(400).json({ error: 'username required' });

    // Existência roda em paralelo com o perfil: são hosts diferentes, então não
    // custa latência somada.
    const existsPromise = accountExists(username);

    let profile;
    let apiOk = true;
    try {
        const json = await snapApi('/getFullProfile', { username });
        profile = normalizeProfile(username, json);
    } catch (e) {
        apiOk = false;
        console.warn(`[snap] getFullProfile @${username} falhou: ${e.message}`);
        profile = normalizeProfile(username, null); // locked
    }

    // Se a conta tem dado público, ela obviamente existe — não precisa do check.
    // Ele importa no caso `locked`, onde "trancada" e "inexistente" são
    // indistinguíveis pela API. Dizer "localizada" para um @ inventado é o que
    // um lead desconfiado usa para nos desmascarar.
    const exists = profile.tier === 'locked' ? await existsPromise : true;
    profile.exists = exists;

    // Snapcode + bitmoji (independente da RapidAPI — é endpoint da Snapchat).
    let hasBitmoji = false;
    try {
        const sc = await getSnapcode(username);
        hasBitmoji = !!sc.bitmoji;
    } catch (e) {
        console.warn(`[snap] snapcode @${username} falhou: ${e.message}`);
    }

    profile.snapcode_url = `/api/snap/snapcode?username=${encodeURIComponent(username)}`;
    profile.has_bitmoji = hasBitmoji;
    // Avatar: bitmoji real (via nosso proxy) > foto do perfil público > nada.
    if (hasBitmoji) {
        profile.avatar_url = `/api/snap/avatar?username=${encodeURIComponent(username)}`;
    } else if (profile.avatar_url) {
        profile.avatar_url = `/api/snap/proxy-img?url=${encodeURIComponent(profile.avatar_url)}`;
    }

    res.set('Cache-Control', 'public, max-age=300');
    res.json({ success: true, api_ok: apiOk, profile });
});

// GET /api/snap/snapcode?username= — SVG real da Snapchat (proxy p/ cache/CORS)
router.get('/snapcode', async (req, res) => {
    const username = cleanUsername(req.query.username);
    if (!username) return res.status(400).send('username required');
    try {
        const sc = await getSnapcode(username);
        res.set('Content-Type', 'image/svg+xml');
        res.set('Cache-Control', 'public, max-age=86400');
        res.set('Access-Control-Allow-Origin', '*');
        return res.send(sc.svg);
    } catch (e) {
        res.set('Content-Type', 'image/gif');
        return res.status(200).end(TRANSPARENT_GIF);
    }
});

// GET /api/snap/avatar?username= — Bitmoji real extraído do Snapcode
router.get('/avatar', async (req, res) => {
    const username = cleanUsername(req.query.username);
    if (!username) return res.status(400).send('username required');
    try {
        const sc = await getSnapcode(username);
        if (sc.bitmoji) {
            res.set('Content-Type', sc.bitmoji.mime);
            res.set('Cache-Control', 'public, max-age=86400');
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Cross-Origin-Resource-Policy', 'cross-origin');
            return res.end(sc.bitmoji.buf);
        }
    } catch (e) { /* cai no gif */ }
    res.set('Content-Type', 'image/gif');
    res.set('Cache-Control', 'public, max-age=3600');
    return res.status(200).end(TRANSPARENT_GIF);
});

// ══════════════════════════════════════════════════════════════
// GET /api/snap/faces?count=30
// Rostos + usernames REAIS do Spotlight público. Usado para popular
// "suspeitos"/stories/chats com gente de verdade do Snapchat (muito mais
// crível que banco de imagens). Cache de 12h — 1 chamada de API por meio dia.
// ══════════════════════════════════════════════════════════════
// O feed traz dois tipos de card por story: o de ÁUDIO (thumbnail genérica da
// música, repetida em milhares de stories) e o de PERFIL (foto do criador +
// snapcodeUrl). Só o de perfil serve. Filtro: exige snapcodeUrl com username=
// e deduplica também por thumbnail, senão a grade sai com a mesma imagem 12x.
function collectFaces(node, out, seenUser, seenThumb, depth = 0) {
    if (!node || depth > 10 || out.length >= 120) return;
    if (Array.isArray(node)) {
        for (const item of node) collectFaces(item, out, seenUser, seenThumb, depth + 1);
        return;
    }
    if (typeof node !== 'object') return;

    const thumb = node.thumbnailUrl;
    const snapcodeUrl = node.snapcodeUrl;
    if (typeof thumb === 'string' && thumb.startsWith('http')
        && typeof snapcodeUrl === 'string' && snapcodeUrl.includes('username=')) {
        const m = snapcodeUrl.match(/username=([^&]+)/);
        const uname = m ? decodeURIComponent(m[1]) : (node.subtitle || '');
        const uKey = String(uname).toLowerCase();
        // Handle de verdade é minúsculo: filtra rótulos que o feed também expõe
        // com snapcodeUrl ("@mentioned", "Lodging", categorias...).
        const looksLikeHandle = /^[a-z0-9][a-z0-9._-]{2,29}$/.test(uname);
        if (looksLikeHandle && !seenUser.has(uKey) && !seenThumb.has(thumb)) {
            seenUser.add(uKey);
            seenThumb.add(thumb);
            out.push({ username: uname, thumb });
        }
    }
    for (const k of Object.keys(node)) collectFaces(node[k], out, seenUser, seenThumb, depth + 1);
}

router.get('/faces', async (req, res) => {
    const count = Math.max(4, Math.min(60, parseInt(req.query.count, 10) || 30));
    try {
        if (!facesCache.list.length || (Date.now() - facesCache.ts) > FACES_TTL_MS) {
            const json = await snapApi('/getSpotlightFeed', {});
            const out = [];
            collectFaces(json, out, new Set(), new Set());
            if (out.length) facesCache = { list: out, ts: Date.now() };
        }
        const list = facesCache.list.slice(0, count).map((f) => ({
            username: f.username,
            avatar: `/api/snap/proxy-img?url=${encodeURIComponent(f.thumb)}`,
            snapcode: `/api/snap/snapcode?username=${encodeURIComponent(f.username)}`,
        }));
        res.set('Cache-Control', 'public, max-age=3600');
        res.json({ success: true, count: list.length, faces: list });
    } catch (e) {
        console.warn('[snap] faces falhou:', e.message);
        // Nunca trava o funil: o front tem pool de fallback local.
        res.json({ success: false, count: 0, faces: [] });
    }
});

/** Detecta o tipo real da imagem pelos magic bytes (a CDN mente no header). */
function sniffImageType(buf) {
    if (buf.length < 12) return 'image/jpeg';
    if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
    return 'image/jpeg';
}

// GET /api/snap/proxy-img?url= — proxy de imagem (CDN da Snapchat + weserv)
router.get('/proxy-img', async (req, res) => {
    const { url } = req.query;
    if (!url) return res.status(400).send('URL required');

    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') return res.status(204).end();

    const headers = {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Referer': 'https://www.snapchat.com/',
    };

    // ATENÇÃO: com o fetch nativo do Node (undici), response.body é um web
    // ReadableStream e NÃO tem .pipe(). Bufferizar é o caminho correto aqui —
    // são thumbnails de poucas dezenas de KB.
    const send = async (r, source) => {
        const buf = Buffer.from(await r.arrayBuffer());
        let ct = r.headers.get('content-type') || '';
        // A CDN da Snapchat devolve application/octet-stream (e o conteúdo é
        // WebP na maioria dos casos). Sem content-type de imagem correto o
        // browser pode não renderizar — então detectamos pelos magic bytes.
        if (!ct.startsWith('image/')) ct = sniffImageType(buf);
        res.setHeader('Content-Type', ct);
        if (source) res.setHeader('X-Image-Source', source);
        return res.end(buf);
    };

    try {
        const r = await fetchWithTimeout(url, { headers }, 7000);
        if (r.ok) return await send(r);
    } catch (e) {
        console.warn(`[snap] proxy-img direto falhou: ${e.message}`);
    }

    try {
        const clean = String(url).replace(/^https?:\/\//, '');
        const r = await fetchWithTimeout(`https://images.weserv.nl/?url=${encodeURIComponent(clean)}`, {}, 8000);
        if (r.ok) return await send(r, 'weserv-fallback');
    } catch (e) {
        console.warn(`[snap] proxy-img weserv falhou: ${e.message}`);
    }

    res.setHeader('Content-Type', 'image/gif');
    return res.status(200).end(TRANSPARENT_GIF);
});

// ══════════════════════════════════════════════════════════════
// GET /api/snap/geo-locations — dados do Snap Map (lugares reais perto do lead)
// ══════════════════════════════════════════════════════════════
router.get('/geo-locations', async (req, res) => {
    try {
        const lang = String(req.query.lang || 'en').slice(0, 2).toLowerCase();
        const target = cleanUsername(req.query.target) || 'anon';
        const count = parseInt(req.query.count, 10) || 7;
        const geo = await getDetailedGeoFromIP(getClientIP(req));
        const out = generateSuspiciousPlaces({ geo, target, count, lang });
        res.json({ success: true, ...out });
    } catch (error) {
        console.error('[snap] geo-locations error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// GET /api/snap/config — pixel + checkout + preços (público, sem token)
// ══════════════════════════════════════════════════════════════
router.get('/config', async (req, res) => {
    // Sem fallback de propósito: apontar para o checkout de OUTRO produto (ex.:
    // Gram Detect) tornaria o funil "testável", mas qualquer venda entregaria o
    // produto errado. Vazio => o CTA mostra estado "checkout não configurado".
    // Basta criar os produtos e setar SNAP_CHECKOUT_URL_EN_BASIC/COMPLETE.
    let basic = process.env.SNAP_CHECKOUT_URL_EN_BASIC || '';
    let complete = process.env.SNAP_CHECKOUT_URL_EN_COMPLETE || '';
    // Escolha do painel admin. A URL cadastrada ali vence a env; sem escolha,
    // segue o comportamento antigo (PerfectPay, ou o que a env tiver).
    let gateway = '';
    try {
        const svc = require('../services/checkout-por-funil');
        gateway = svc.gatewayPara('snapchat', 'en', req.query.aff).gateway;
        basic = svc.urlDe('snapchat', 'en', gateway, 'basic') || basic;
        complete = svc.urlDe('snapchat', 'en', gateway, 'complete') || complete;
        if (gateway) res.set('Cache-Control', 'no-store');
    } catch (_e) { gateway = ''; }

    // Código da jornada resolvido: cru quando o gateway é o da plataforma dele,
    // traduzido quando o funil só oferece o outro. '' = usa o da sessão.
    let aff = '';
    if (req.query.aff) {
        try {
            aff = (await require('../services/checkout-por-funil')
                .resolver('snapchat', 'en', String(req.query.aff))).aff;
        } catch (_e) { aff = ''; }
    }

    res.json({
        // Pixel: usa o dedicado quando existir; senão reaproveita o do funil
        // Instagram para o tracking já funcionar no dia 1.
        pixel_id_en: process.env.SNAP_PIXEL_ID_EN || process.env.INSTA_PIXEL_ID_EN || (INSTA_PIXELS.en || {}).id || 'YOUR_PIXEL_ID_EN',

        checkout_url_en_basic: basic,
        checkout_url_en_complete: complete,
        checkout_url_en: complete,
        gateway_en: gateway,
        aff_en: aff,

        price_basic: parseFloat(process.env.SNAP_PRICE_BASIC || '37'),
        price_complete: parseFloat(process.env.SNAP_PRICE_COMPLETE || '67'),
        currency: process.env.SNAP_CURRENCY || 'USD',

        checkout_configured: !!complete,
        capi_enabled: (process.env.SNAP_CAPI_ENABLED || 'true') !== 'false',

        // Upsells 1..7 (1-click PerfectPay). Vêm daqui em vez de hardcoded no
        // HTML para trocar link/preço sem redeploy do frontend.
        upsells: upsellConfig(),
    });
});

/** Monta a lista de upsells a partir de SNAP_UPSELL_URL_N / SNAP_UPSELL_PRICE_N. */
function upsellConfig() {
    const out = [];
    for (let i = 1; i <= 7; i++) {
        const url = process.env[`SNAP_UPSELL_URL_${i}`] || '';
        out.push({
            n: i,
            url,
            price: parseFloat(process.env[`SNAP_UPSELL_PRICE_${i}`] || '47'),
            configured: !!url,
        });
    }
    return out;
}

// ══════════════════════════════════════════════════════════════
// POST /api/snap/lead — captura/atualiza lead (mesma lógica anti-duplicata do insta)
// ══════════════════════════════════════════════════════════════
router.post('/lead', async (req, res) => {
    try {
        const {
            username_searched, visitor_id, fbc, fbp, user_agent, ip_address,
            utm_source, utm_medium, utm_campaign, utm_content, utm_term,
            language, name, email, phone, city, state, country, country_code,
            target_gender,
        } = req.body || {};

        if (!username_searched) return res.status(400).json({ error: 'username_searched required' });

        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || user_agent || '';
        const lang = language || 'en';
        const hasContact = !!(email || phone || name);

        // Ping de busca (sem contato): reaproveita a linha do mesmo
        // (visitor_id, username) em vez de inserir de novo a cada página.
        if (!hasContact && visitor_id) {
            try {
                const reuse = await pool.query(`
                    UPDATE snap_stalker_leads
                    SET utm_source   = COALESCE(utm_source, $2),
                        utm_medium   = COALESCE(utm_medium, $3),
                        utm_campaign = COALESCE(utm_campaign, $4),
                        utm_content  = COALESCE(utm_content, $5),
                        utm_term     = COALESCE(utm_term, $6),
                        fbc          = COALESCE(fbc, $7),
                        fbp          = COALESCE(fbp, $8),
                        target_gender = COALESCE(target_gender, $9)
                    WHERE id = (
                        SELECT id FROM snap_stalker_leads
                        WHERE visitor_id = $1 AND LOWER(username_searched) = LOWER($10)
                        ORDER BY created_at DESC LIMIT 1
                    )
                    RETURNING id
                `, [visitor_id, utm_source || null, utm_medium || null, utm_campaign || null,
                    utm_content || null, utm_term || null, fbc || null, fbp || null,
                    target_gender || null, username_searched]);
                if (reuse.rows.length) return res.json({ success: true, lead_id: reuse.rows[0].id, reused: true });
            } catch (e) {
                console.error('[snap] lead reuse error:', e.message);
            }
        }

        let geoCity = city || null, geoState = state || null;
        let geoCountry = country || null, geoCC = country_code || null;
        if (!geoCity || !geoCC) {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    geoCity = geoCity || g.city || null;
                    geoState = geoState || g.state || null;
                    geoCountry = geoCountry || g.country || null;
                    geoCC = geoCC || g.country_code || null;
                }
            } catch (e) {}
        }

        if (hasContact && visitor_id) {
            const upd = await pool.query(`
                UPDATE snap_stalker_leads
                SET name = COALESCE($1, name), email = COALESCE($2, email),
                    phone = COALESCE($3, phone), city = COALESCE($4, city),
                    state = COALESCE($5, state), country = COALESCE($6, country),
                    country_code = COALESCE($7, country_code),
                    target_gender = COALESCE($8, target_gender),
                    fbc = COALESCE($9, fbc), fbp = COALESCE($10, fbp),
                    contact_captured_at = NOW()
                WHERE id = (
                    SELECT id FROM snap_stalker_leads
                    WHERE visitor_id = $11 ORDER BY created_at DESC LIMIT 1
                )
                RETURNING id
            `, [name || null, email || null, phone || null, geoCity, geoState,
                geoCountry, geoCC, target_gender || null, fbc || null, fbp || null, visitor_id]);
            if (upd.rows.length) {
                console.log(`👻 Snap lead CONTACT: ${email || phone || name} (@${username_searched})`);
                return res.json({ success: true, lead_id: upd.rows[0].id, updated: true });
            }
        }

        const result = await pool.query(`
            INSERT INTO snap_stalker_leads (
                username_searched, visitor_id, fbc, fbp, user_agent, ip_address,
                country, country_code, city, state,
                utm_source, utm_medium, utm_campaign, utm_content, utm_term, language,
                name, email, phone, target_gender, contact_captured_at, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW())
            RETURNING id
        `, [username_searched, visitor_id || null, fbc || null, fbp || null, ua,
            ip_address || clientIP, geoCountry, geoCC, geoCity, geoState,
            utm_source || null, utm_medium || null, utm_campaign || null,
            utm_content || null, utm_term || null, lang,
            name || null, email || null, phone || null, target_gender || null,
            hasContact ? new Date() : null]);

        console.log(`👻 Snap Stalker lead: @${username_searched}${hasContact ? ' +contact' : ''} (${lang})`);
        res.json({ success: true, lead_id: result.rows[0].id });
    } catch (error) {
        console.error('[snap] lead error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// POST /api/snap/step — etapa mais avançada alcançada (só avança)
// ══════════════════════════════════════════════════════════════
const SNAP_STEP_RANKS = {
    analyzing: 2,
    map: 3,
    chats: 4,
    lead_capture: 5,
    cta: 6,
    checkout: 7,
};
router.post('/step', async (req, res) => {
    try {
        const { visitor_id, step } = req.body || {};
        const rank = SNAP_STEP_RANKS[String(step || '').toLowerCase()];
        if (!visitor_id || !rank) return res.status(400).json({ error: 'visitor_id and valid step required' });

        const tier = typeof req.body.tier === 'string' ? req.body.tier.slice(0, 20) : null;
        const profileFound = (req.body.profile_found === true || req.body.profile_found === false)
            ? req.body.profile_found : null;

        const upd = await pool.query(`
            UPDATE snap_stalker_leads
            SET furthest_step = CASE WHEN $2 > COALESCE(furthest_step_rank, 1) THEN $3 ELSE furthest_step END,
                furthest_step_rank = GREATEST(COALESCE(furthest_step_rank, 1), $2),
                target_tier = COALESCE($4, target_tier),
                profile_found = COALESCE($5, profile_found),
                reached_analyzing_at    = CASE WHEN $2 >= 2 THEN COALESCE(reached_analyzing_at, NOW())    ELSE reached_analyzing_at END,
                reached_map_at          = CASE WHEN $2 >= 3 THEN COALESCE(reached_map_at, NOW())          ELSE reached_map_at END,
                reached_chats_at        = CASE WHEN $2 >= 4 THEN COALESCE(reached_chats_at, NOW())        ELSE reached_chats_at END,
                reached_lead_capture_at = CASE WHEN $2 >= 5 THEN COALESCE(reached_lead_capture_at, NOW()) ELSE reached_lead_capture_at END,
                reached_cta_at          = CASE WHEN $2 >= 6 THEN COALESCE(reached_cta_at, NOW())          ELSE reached_cta_at END,
                reached_checkout_at     = CASE WHEN $2 >= 7 THEN COALESCE(reached_checkout_at, NOW())     ELSE reached_checkout_at END
            WHERE id = (
                SELECT id FROM snap_stalker_leads WHERE visitor_id = $1
                ORDER BY created_at DESC LIMIT 1
            )
            RETURNING id
        `, [visitor_id, rank, String(step).toLowerCase(), tier, profileFound]);

        if (!upd.rows.length) return res.json({ success: true, updated: false });
        res.json({ success: true, updated: true, lead_id: upd.rows[0].id });
    } catch (error) {
        console.error('[snap] step error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// POST /api/snap/capi — Facebook Conversions API (server-side)
// ══════════════════════════════════════════════════════════════
router.post('/capi', async (req, res) => {
    const { event_name, event_time, event_id, event_source_url, user_data, custom_data, language } = req.body || {};
    if (!event_name) return res.status(400).json({ error: 'event_name required' });

    const lang = /^[a-z]{2}$/.test(language || '') ? language : 'en';
    const LANG = lang.toUpperCase();
    const pixelId = process.env['SNAP_PIXEL_ID_' + LANG] || process.env.SNAP_PIXEL_ID_EN
        || process.env.INSTA_PIXEL_ID_EN || (INSTA_PIXELS.en || {}).id;
    const accessToken = process.env['SNAP_PIXEL_TOKEN_' + LANG] || process.env.SNAP_PIXEL_TOKEN_EN
        || process.env.INSTA_PIXEL_TOKEN_EN || (INSTA_PIXELS.en || {}).token;

    if (!pixelId || !accessToken || String(pixelId).includes('YOUR_')) {
        return res.json({ success: false, message: 'Pixel not configured' });
    }

    try {
        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || '';
        const ud = user_data || {};

        let city = ud.city || null, state = ud.state || null;
        let country = ud.country || ud.country_code || null, zip = ud.zip || null;
        if (!city || !country) {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    city = city || g.city || null;
                    state = state || g.state || null;
                    country = country || g.country_code || null;
                    zip = zip || g.zip || null;
                }
            } catch (e) {}
        }

        const results = await sendToFacebookCAPI(
            event_name,
            {
                email: ud.email || null, phone: ud.phone || null,
                firstName: ud.name || ud.firstName || null,
                city, state, country, zip, ip: clientIP, userAgent: ua,
                fbc: ud.fbc || null, fbp: ud.fbp || null,
                externalId: ud.external_id || null,
            },
            custom_data || {},
            event_source_url || req.headers.referer || req.headers.origin,
            event_id || null,
            { language: lang, pixelIds: [pixelId], accessToken, eventTime: event_time ? event_time * 1000 : null }
        );

        const ok = Array.isArray(results) && results.some((r) => r && r.success);
        if (ok) console.log(`✅ CAPI [Snap ${LANG}] ${event_name}: success`);
        res.json({ success: ok, results });
    } catch (error) {
        console.error('[snap] CAPI error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// ADMIN — funil por etapa
// ══════════════════════════════════════════════════════════════
router.get('/funnel', authenticateToken, async (req, res) => {
    try {
        const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));
        const lang = req.query.language ? String(req.query.language).slice(0, 5) : null;
        const langWhere = lang ? 'AND language = $2' : '';
        const params = lang ? [days, lang] : [days];

        const r = await pool.query(`
            SELECT
                COUNT(*)::int AS searches,
                COUNT(*) FILTER (WHERE reached_analyzing_at IS NOT NULL)::int    AS analyzing,
                COUNT(*) FILTER (WHERE reached_map_at IS NOT NULL)::int          AS map,
                COUNT(*) FILTER (WHERE reached_chats_at IS NOT NULL)::int        AS chats,
                COUNT(*) FILTER (WHERE reached_lead_capture_at IS NOT NULL)::int AS lead_capture,
                COUNT(*) FILTER (WHERE reached_cta_at IS NOT NULL)::int          AS cta,
                COUNT(*) FILTER (WHERE reached_checkout_at IS NOT NULL)::int     AS checkout,
                COUNT(*) FILTER (WHERE email IS NOT NULL)::int                   AS with_email,
                COUNT(*) FILTER (WHERE converted = true)::int                    AS conversions,
                COUNT(*) FILTER (WHERE target_tier = 'locked')::int              AS tier_locked,
                COUNT(*) FILTER (WHERE target_tier = 'personal')::int            AS tier_personal,
                COUNT(*) FILTER (WHERE target_tier = 'public_creator')::int      AS tier_public
            FROM snap_stalker_leads
            WHERE created_at >= NOW() - ($1 || ' days')::interval ${langWhere}
        `, params);

        res.json({ success: true, days, language: lang, funnel: r.rows[0] });
    } catch (error) {
        console.error('[snap] funnel error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ADMIN — números gerais
router.get('/stats', authenticateToken, async (req, res) => {
    try {
        const r = await pool.query(`
            SELECT
                COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE email IS NOT NULL)::int AS total_emails,
                COUNT(*) FILTER (WHERE converted = true)::int AS conversions,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS last_24h,
                COUNT(DISTINCT LOWER(username_searched))::int AS unique_targets
            FROM snap_stalker_leads
        `);
        res.json({ success: true, stats: r.rows[0] });
    } catch (error) {
        console.error('[snap] stats error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
