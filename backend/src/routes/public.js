const express = require('express');
const util = require('util');
const router = express.Router();
const pool = require('../database');
const funnelRegistry = require('../lib/funnel-registry');
const { INSTA_PIXELS, TINDER_PIXELS, VIREON_PIXEL } = require('../config');
const { authenticateToken, requireAdmin, leadLimiter, apiLimiter, waCheckLimiter, invalidateCache } = require('../middleware');
const { sendToFacebookCAPI, hashData, sendMissingCAPIPurchases, backfillTransactionFbcFbp, enrichUserDataFromLead, fillGeoFromIP } = require('../services/facebook-capi');
const { sendMissingGoogleAdsPurchases } = require('../services/google-ads-conversion');
const { getCountryFromIP, getDetailedGeoFromIP, getGeoLocal, generateSuspiciousLocations } = require('../services/geolocation');
const net = require('net');
const { zapiProfilePicture } = require('../services/zapi');
const { enrichWhatsappProfileFromRapid, getCircuitBreakerState, resetRapidCircuitBreaker } = require('../services/whatsapp-data-rapid');
const { fetchProfileFromScraper, fetchProfilePicFromScraper, resetScraperCircuitBreaker, getScraperCBState } = require('../services/whatsapp-data-scraper');
const { hasRapidKeyForWhatsAppCheck } = require('../lib/rapid-keys');
const { consumeRapid } = require('../lib/rapid-budget');
const { fetchAvatarFromApi33, isWa33Enabled } = require('../services/whatsapp-api33');
const { fetchProfileFromData10, isData10Enabled } = require('../services/whatsapp-data10');
const { fetchPhotoFromProfileData, isProfileDataEnabled } = require('../services/whatsapp-profile-data');
const { fetchWhatsappBarricade, isWhatsappBarricadeEnabled } = require('../services/whatsapp-barricade');
const { negativeCacheTtlMs } = require('../lib/wa-error-classify');
const { withWaCheckSlot, getWaCheckSlotState } = require('../services/wa-check-slot');
const activeCampaign = require('../services/activecampaign');
const { emailLookalike } = require('../lib/email-lookalike');

const WHATSAPP_CHECK_LOG_WIDTH = 76;

// Negative cache: avoid re-checking numbers where no photo was found (saves API credits)
const _negativeCache = new Map();
const NEGATIVE_CACHE_MAX = 8000;
const NEGATIVE_CACHE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

/* AVATAR_BG_RESOLVE_V34
 * When the first /api/whatsapp-check call returns picture=null with checkHint='try_later'
 * (Rapid/Scraper timed out or circuit breaker tripped), we schedule a single background
 * retry ~10s later. If that retry finds a photo, it's downloaded into _avatarCache and
 * the DB. The frontend's V3.3 silent late poll (5s/15s/30s/60s) then fetches it from
 * /api/avatar/:phone and updates the UI in place. The Map is keyed by phone with a TTL
 * so a number is never retried more than once per minute, no matter how many times it
 * appears in the funnel.
 */
const _bgResolveInflight = new Map();
const BG_RESOLVE_DEBOUNCE_MS = 60 * 1000;
const BG_RESOLVE_DELAY_MS = 5 * 1000;
const BG_RESOLVE_MAX_INFLIGHT = 200;
function _pruneNegativeCache() {
    if (_negativeCache.size <= NEGATIVE_CACHE_MAX) return;
    const now = Date.now();
    for (const [k, v] of _negativeCache) {
        if (now >= v.expiresAt) _negativeCache.delete(k);
    }
    if (_negativeCache.size > NEGATIVE_CACHE_MAX) {
        let oldest = null, oldestTime = Infinity;
        for (const [k, v] of _negativeCache) {
            if (v.checkedAt < oldestTime) { oldestTime = v.checkedAt; oldest = k; }
        }
        if (oldest) _negativeCache.delete(oldest);
    }
}

// NEG_CACHE_BOGUS_WINDOW_V1: entre o deploy das barricadas (23/10/2026 21:26 UTC) e o fix do
// fallback (24/10 03:22 UTC) o /whatsapp-check consultou SÓ a barricada e gravou "sem foto"
// sem nenhum provedor antigo ter rodado. Essas entradas são falsas: apagadas no boot e
// ignoradas se ainda aparecerem.
const NEG_CACHE_BOGUS_FROM = Date.parse('2026-10-23T21:20:00Z');
const NEG_CACHE_BOGUS_TO = Date.parse('2026-10-24T03:23:00Z');
function _isBogusNegEntry(checkedAt) {
    return Number.isFinite(checkedAt) && checkedAt >= NEG_CACHE_BOGUS_FROM && checkedAt <= NEG_CACHE_BOGUS_TO;
}

// Load negative cache from DB on startup (survives restarts)
async function _loadNegativeCacheFromDb() {
    try {
        try {
            const purged = await pool.query(
                `DELETE FROM whatsapp_negative_cache WHERE checked_at BETWEEN to_timestamp($1/1000.0) AND to_timestamp($2/1000.0)`,
                [NEG_CACHE_BOGUS_FROM, NEG_CACHE_BOGUS_TO]
            );
            if (purged.rowCount) console.log(`📱 Negative cache: ${purged.rowCount} entradas da janela "barricada exclusiva" apagadas`);
        } catch (_) { /* tabela pode não existir ainda */ }
        const result = await pool.query(`
            SELECT phone, name, about, is_business, face, osint, checked_at, expires_at, scraper_checked
            FROM whatsapp_negative_cache 
            WHERE expires_at > NOW()
            ORDER BY checked_at DESC
            LIMIT $1
        `, [NEGATIVE_CACHE_MAX]);
        for (const row of result.rows) {
            const checkedAt = new Date(row.checked_at).getTime();
            _negativeCache.set(row.phone, {
                checkedAt,
                // Respeita o prazo que foi GRAVADO. Antes recalculava como 4h fixas,
                // o que jogava fora a diferenciação de TTL: entrada de 10min (cota
                // estourada, não sabemos se há foto) virava 4h, e entrada de 24h
                // (404 confirmado) encurtava para 4h.
                expiresAt: new Date(row.expires_at).getTime(),
                name: row.name,
                about: row.about,
                isBusiness: row.is_business || false,
                face: row.face,
                osint: row.osint || _emptyOsint(),
                // Sem persistir isto, toda entrada voltava do banco sem a marca de
                // completa e caía no BYPASS — ou seja, o cache negativo era descartado
                // a cada deploy e os 3 provedores eram consultados de novo.
                scraperChecked: row.scraper_checked === true
            });
        }
        if (result.rows.length > 0) {
            console.log(`📱 Negative cache: loaded ${result.rows.length} entries from DB`);
        }
    } catch (e) {
        // Table may not exist yet — will be created on first write
    }
}

async function _saveNegativeCacheToDb(phone, entry) {
    try {
        await pool.query(`
            INSERT INTO whatsapp_negative_cache (phone, name, about, is_business, face, osint, checked_at, expires_at, scraper_checked)
            VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7/1000.0), to_timestamp($8/1000.0), $9)
            ON CONFLICT (phone) DO UPDATE SET
                name = EXCLUDED.name, about = EXCLUDED.about, is_business = EXCLUDED.is_business,
                face = EXCLUDED.face, osint = EXCLUDED.osint,
                checked_at = EXCLUDED.checked_at, expires_at = EXCLUDED.expires_at,
                scraper_checked = EXCLUDED.scraper_checked
        `, [phone, entry.name || null, entry.about || null, entry.isBusiness || false,
            JSON.stringify(entry.face || null), JSON.stringify(entry.osint || _emptyOsint()),
            entry.checkedAt, entry.expiresAt, entry.scraperChecked === true]);
    } catch (e) { /* silent — first call may fail if table doesn't exist */ }
}

// Initialize negative cache table and load existing entries
(async () => {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS whatsapp_negative_cache (
                phone VARCHAR(20) PRIMARY KEY,
                name VARCHAR(255),
                about TEXT,
                is_business BOOLEAN DEFAULT false,
                face JSONB,
                osint JSONB,
                checked_at TIMESTAMPTZ NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                scraper_checked BOOLEAN DEFAULT false
            )
        `);
        await pool.query(`ALTER TABLE whatsapp_negative_cache ADD COLUMN IF NOT EXISTS scraper_checked BOOLEAN DEFAULT false`);
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_neg_cache_expires ON whatsapp_negative_cache (expires_at)`);
        await _loadNegativeCacheFromDb();
    } catch (e) {
        console.log('📱 Negative cache DB init skipped:', e.message);
    }
})();
function _emptyOsint() {
    return { breachesCount: 0, telegramFound: false, telegramUsername: null, reverseImageMatches: 0, aboutHistory: [], location: null, countryCode: null, businessCategory: null, googleResultsCount: 0, aiReportSummary: null, carrier: null, riskLevel: null };
}

/** Quando WHATSAPP_SKIP_RAPID_IF_CACHED=1 e já há foto em cache — poupa créditos Rapid. */
function _rapidSkippedWhenPhotoCached() {
    return {
        name: null,
        fallbackImage: null,
        about: null,
        isBusiness: false,
        face: null,
        osint: _emptyOsint(),
        diag: {
            rapid: {
                attempted: false,
                skippedReason: 'cached_photo_skip',
                error: null,
                durationMs: 0,
                leakResultCount: 0,
                nameExtracted: false,
                rapidFullMode: false
            }
        }
    };
}

// Cross-API photo cache: save RapidAPI photos to Z-API's DB cache for future reuse
async function _savePhotoToZapiCache(phone, url) {
    // data: URLs (binário inlined da Rapid v2) não devem ser persistidos em
    // `picture_url` — explodiriam a coluna. O binário já é gravado em
    // `picture_data` por `_downloadAndCacheAvatar` logo em seguida.
    if (!url || (typeof url === 'string' && url.startsWith('data:'))) return;
    try {
        await pool.query(`
            INSERT INTO profile_picture_cache (phone, picture_url, fetched_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (phone) DO UPDATE SET picture_url = $2, fetched_at = NOW()
        `, [phone, url]);
    } catch (e) { /* silent */ }
}

// ==================== Avatar Image Proxy (solves WhatsApp CDN URL expiration + iOS issues) ====================
const _avatarCache = new Map();
const AVATAR_CACHE_MAX = 3000;
const AVATAR_CACHE_TTL = 6 * 60 * 60 * 1000; // 6h in memory

function _evictOldestAvatar() {
    if (_avatarCache.size < AVATAR_CACHE_MAX) return;
    let oldestKey = null, oldestTime = Infinity;
    for (const [k, v] of _avatarCache) {
        if (v.cachedAt < oldestTime) { oldestTime = v.cachedAt; oldestKey = k; }
    }
    if (oldestKey) _avatarCache.delete(oldestKey);
}

async function _downloadAndCacheAvatar(phone, url) {
    try {
        let buffer;
        let contentType;

        // Suporte a data URLs (Rapid v2 /picture/{phone} já entrega binário inline).
        // Evita um fetch extra contra `data:image/...;base64,...` que `undici` rejeitaria.
        if (typeof url === 'string' && url.startsWith('data:')) {
            const m = url.match(/^data:([^;,]+)(?:;[^,]*)?,(.*)$/);
            if (!m) return false;
            const mime = m[1] || 'image/jpeg';
            const isBase64 = /;base64/i.test(url);
            try {
                buffer = isBase64
                    ? Buffer.from(m[2], 'base64')
                    : Buffer.from(decodeURIComponent(m[2]), 'binary');
            } catch (_e) { return false; }
            contentType = mime;
        } else {
            // Alguns CDNs de foto (fbcdn/whatsapp/akamai) devolvem 403/429 pra
            // requisição "crua" sem User-Agent, e a URL assinada é efêmera —
            // por isso ~8% das fotos que a Rapid achava não chegavam ao cliente.
            // Tentamos até 3x (backoff curto) com cara de navegador; só desiste
            // em erro definitivo (404/410) ou depois das tentativas.
            const headers = {
                'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
                'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                'Referer': 'https://www.whatsapp.com/'
            };
            let lastStatus = 0;
            for (let attempt = 0; attempt < 3; attempt++) {
                if (attempt > 0) await new Promise(r => setTimeout(r, 300 * attempt));
                try {
                    const ac = new AbortController();
                    const timer = setTimeout(() => ac.abort(), 6000);
                    const r = await fetch(url, { signal: ac.signal, headers });
                    clearTimeout(timer);
                    lastStatus = r.status;
                    if (r.ok) {
                        buffer = Buffer.from(await r.arrayBuffer());
                        contentType = r.headers.get('content-type') || 'image/jpeg';
                        break;
                    }
                    // 404/410 = foto não existe mais: não adianta retentar.
                    if (r.status === 404 || r.status === 410) return false;
                } catch (_e) { /* rede/timeout: cai no retry */ }
            }
            if (!buffer) {
                console.log(`📸 Avatar download falhou p/ ${phone} após 3x (último status ${lastStatus})`);
                return false;
            }
        }

        if (!buffer || buffer.length < 100) return false;

        _evictOldestAvatar();
        _avatarCache.set(phone, { buffer, contentType, cachedAt: Date.now(), expiresAt: Date.now() + AVATAR_CACHE_TTL });
        // Persist to DB (non-blocking) — UPSERT garante que rows criados via
        // data URL (Rapid v2) também são gravados, já que `picture_url` é NOT NULL
        // mas para fotos inline binárias não existe URL pública para guardar.
        const b64 = buffer.toString('base64');
        const isDataUrl = typeof url === 'string' && url.startsWith('data:');
        const urlForRow = isDataUrl ? 'data:rapid-binary' : url;
        pool.query(
            `INSERT INTO profile_picture_cache (phone, picture_url, picture_data, content_type, fetched_at)
             VALUES ($1, $4, $2, $3, NOW())
             ON CONFLICT (phone) DO UPDATE
                 SET picture_data = EXCLUDED.picture_data,
                     content_type = EXCLUDED.content_type,
                     fetched_at = NOW()`,
            [phone, b64, contentType, urlForRow]
        ).catch(() => {});
        return true;
    } catch (e) {
        console.log(`📸 Avatar download failed for ${phone}: ${e.message}`);
        return false;
    }
}

async function _loadAvatarFromDb(phone) {
    try {
        const r = await pool.query(
            'SELECT picture_data, content_type FROM profile_picture_cache WHERE phone = $1 AND picture_data IS NOT NULL',
            [phone]
        );
        if (r.rows.length > 0 && r.rows[0].picture_data) {
            const buffer = Buffer.from(r.rows[0].picture_data, 'base64');
            const contentType = r.rows[0].content_type || 'image/jpeg';
            _evictOldestAvatar();
            _avatarCache.set(phone, { buffer, contentType, cachedAt: Date.now(), expiresAt: Date.now() + AVATAR_CACHE_TTL });
            return true;
        }
    } catch (e) {
        console.log(`📸 Avatar DB load failed for ${phone}: ${e.message}`);
    }
    return false;
}

function _getAvatarBaseUrl(req) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${proto}://${host}`;
}

/* AVATAR_BG_RESOLVE_V34: schedule a one-shot retry of Rapid+Scraper after a transient
 * failure so the frontend's silent late poll can pick the photo up if/when it lands. */
function _scheduleBackgroundResolve(phone) {
    if (!phone) return;
    const now = Date.now();
    const existing = _bgResolveInflight.get(phone);
    if (existing && now < existing) return;
    if (_bgResolveInflight.size > BG_RESOLVE_MAX_INFLIGHT) {
        for (const [k, exp] of _bgResolveInflight) {
            if (now >= exp) _bgResolveInflight.delete(k);
        }
        if (_bgResolveInflight.size > BG_RESOLVE_MAX_INFLIGHT) return;
    }
    _bgResolveInflight.set(phone, now + BG_RESOLVE_DEBOUNCE_MS);
    setTimeout(async () => {
        try {
            // Skip if cache already has it (some other request might have populated it)
            const cached = _avatarCache.get(phone);
            if (cached && Date.now() < cached.expiresAt) return;
            const dbHit = await _loadAvatarFromDb(phone);
            if (dbHit) return;

            const hasRapidKey = hasRapidKeyForWhatsAppCheck();
            const ac = new AbortController();
            const data10 = isData10Enabled() ? await fetchProfileFromData10(phone) : null;
            let pic = (data10 && data10.pictureUrl) || null;
            if (!pic && isProfileDataEnabled()) {
                const pd = await fetchPhotoFromProfileData(phone);
                pic = (pd && pd.pictureUrl) || null;
            }
            if (!pic) {
            const settled = await Promise.allSettled([
                zapiProfilePicture(phone),
                hasRapidKey ? enrichWhatsappProfileFromRapid(phone) : Promise.resolve({ fallbackImage: null }),
                hasRapidKey ? fetchProfileFromScraper(phone, { signal: ac.signal }) : Promise.resolve(null)
            ]);
            const zapiPic = settled[0].status === 'fulfilled' ? settled[0].value : null;
            const rapidVal = settled[1].status === 'fulfilled' ? settled[1].value : null;
            const scraperVal = settled[2].status === 'fulfilled' ? settled[2].value : null;
            pic = (rapidVal && rapidVal.fallbackImage) || (scraperVal && scraperVal.pictureUrl) || zapiPic || null;
            }
            if (!pic && hasRapidKey) {
                try { pic = await fetchProfilePicFromScraper(phone); } catch (_) {}
            }
            if (pic) {
                const ok = await _downloadAndCacheAvatar(phone, pic);
                if (ok) {
                    console.log(`📸 Background resolve OK for ${phone} — photo cached, late poll can now serve it`);
                    pool.query(
                        `INSERT INTO profile_picture_cache (phone, picture_url, fetched_at) VALUES ($1, $2, NOW())
                         ON CONFLICT (phone) DO UPDATE SET picture_url = EXCLUDED.picture_url, fetched_at = NOW()`,
                        [phone, pic]
                    ).catch(() => {});
                }
            } else {
                console.log(`📸 Background resolve found nothing for ${phone}`);
            }
        } catch (e) {
            console.log(`📸 Background resolve error for ${phone}: ${e.message}`);
        }
    }, BG_RESOLVE_DELAY_MS);
}

function _truncateUrl(str, max) {
    if (str == null || typeof str !== 'string') return str;
    return str.length <= max ? str : `${str.slice(0, max - 1)}…`;
}

/**
 * Log legível no terminal: resumo + JSON indentado igual ao enviado ao cliente.
 */
function logWhatsAppCheckReport({
    phone,
    hasRapidKey,
    settled,
    pictureZapi,
    picture,
    name,
    rapidResult,
    responsePayload
}) {
    const sep = '─'.repeat(WHATSAPP_CHECK_LOG_WIDTH);
    const pad = '  ';
    const rdiag = rapidResult?.diag?.rapid;
    const lines = [
        '',
        sep,
        `│ WhatsAppCheck  phone=${phone}  at=${new Date().toISOString()}`,
        sep,
        `${pad}■ Ambiente`,
        `${pad}  · RAPIDAPI_KEY:  ${hasRapidKey ? 'OK' : 'AUSENTE'}`,
        `${pad}  · aguarde até ~35s no cliente (Z-API + Rapid em paralelo)`,
        sep,
        `${pad}■ Z-API (foto de perfil)`,
        `${pad}  · estado:     ${settled[0].status === 'fulfilled' ? 'fulfilled' : 'rejected'}`,
        `${pad}  · url Z-API:  ${_truncateUrl(pictureZapi || '(null)', 100)}`
    ];
    if (settled[0].status === 'rejected') {
        lines.push(`${pad}  · erro:       ${settled[0].reason?.message || settled[0].reason}`);
    }
    lines.push(`${pad}■ RapidAPI (whatsapp-data1)`);
    lines.push(`${pad}  · estado:     ${settled[1].status === 'fulfilled' ? 'fulfilled' : 'rejected'}`);
    if (rdiag) {
        lines.push(`${pad}  · http:       ${rdiag.httpStatus ?? 'n/a'}  |  ${rdiag.durationMs ?? '?'} ms`);
        lines.push(`${pad}  · erro API:   ${rdiag.error || 'nenhum'}`);
        lines.push(
            `${pad}  · leakCheck:  presente=${rdiag.leakCheckProPresent}  success=${rdiag.leakSuccess}  found=${rdiag.leakFound}  rows=${rdiag.leakResultCount}`
        );
        lines.push(`${pad}  · nome ok:    ${rdiag.nameExtracted === true}`);
        if (rdiag.firstLeakRowKeys?.length) {
            lines.push(`${pad}  · chaves[0]:  ${rdiag.firstLeakRowKeys.join(', ')}`);
        }
        if (rdiag.topLevelKeys?.length) {
            lines.push(`${pad}  · keys JSON:  ${rdiag.topLevelKeys.join(', ')}`);
        }
    }
    if (settled[1].status === 'rejected') {
        lines.push(`${pad}  · enrich err: ${rapidResult?.diag?.rapid?.error || settled[1].reason}`);
    }
    lines.push(`${pad}■ Resposta agregada (foto final + nome)`);
    lines.push(`${pad}  · foto:       ${_truncateUrl(picture || '(nenhuma)', 100)}`);
    lines.push(`${pad}  · fonte:      ${picture && rapidResult?.fallbackImage ? 'Rapid (primary)' : picture && pictureZapi ? 'Z-API (fallback)' : '—'}`);
    lines.push(`${pad}  · nome:       ${name != null && String(name).trim() ? JSON.stringify(name) : '(vazio)'}`);
    lines.push(sep);
    lines.push(`${pad}■ JSON enviado ao cliente (idem res.json):`);
    const jsonBody = JSON.stringify(responsePayload, null, 2)
        .split('\n')
        .map((l) => `${pad}${l}`)
        .join('\n');
    lines.push(jsonBody);
    lines.push(sep);
    const debugFull =
        process.env.WHATSAPP_CHECK_DEBUG === '1' || process.env.WHATSAPP_CHECK_DEBUG === 'true';
    lines.push(
        `${pad}■ Diagnóstico interno (rapid.diag)${debugFull ? '' : ' — defina WHATSAPP_CHECK_DEBUG=1 para mais profundidade'}`
    );
    try {
        const inspected = util.inspect(rapidResult?.diag ?? {}, {
            colors: true,
            depth: debugFull ? 12 : 4,
            maxArrayLength: debugFull ? 24 : 6,
            maxStringLength: debugFull ? 800 : 200,
            breakLength: 72
        });
        lines.push(
            inspected
                .split('\n')
                .map((l) => `${pad}${l}`)
                .join('\n')
        );
    } catch (e) {
        lines.push(`${pad}(inspect falhou: ${e.message})`);
    }
    lines.push(sep, '');
    console.log(lines.join('\n'));
}

// ==================== PUBLIC API ROUTES ====================

// Health check
router.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        service: 'whatspy-backend',
        version: process.env.npm_package_version || '1.0.0',
        commit:
            process.env.RAILWAY_GIT_COMMIT_SHA ||
            process.env.RAILWAY_GIT_COMMIT ||
            process.env.VERCEL_GIT_COMMIT_SHA ||
            null,
        waCheckSlot: getWaCheckSlotState()
    });
});

// ── Blog CyberShield: contato + newsletter (envio REAL) ──
// Grava a mensagem/inscrição no banco (tabela criada sob demanda). Deixa o
// formulário de verdade — nada de sucesso "fake" no cliente. Também vira um
// canal de captação (dá pra puxar depois). Aberto (sem auth), com rate limit.
let _csContactTableReady = false;
async function ensureCsContactTable() {
    if (_csContactTableReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS cs_contacts (
            id SERIAL PRIMARY KEY,
            type TEXT NOT NULL DEFAULT 'contact',
            name TEXT,
            email TEXT,
            subject TEXT,
            message TEXT,
            host TEXT,
            lang TEXT,
            ip TEXT,
            user_agent TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `);
    _csContactTableReady = true;
}

router.post('/api/cs/contact', apiLimiter, async (req, res) => {
    try {
        const b = req.body || {};
        const type = String(b.type || 'contact').slice(0, 20);
        const email = String(b.email || '').trim().slice(0, 180);
        const name = String(b.name || '').trim().slice(0, 120);
        const subject = String(b.subject || '').trim().slice(0, 120);
        const message = String(b.message || '').trim().slice(0, 4000);
        if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            return res.status(400).json({ ok: false, error: 'invalid_email' });
        }
        if (type === 'contact' && !message) {
            return res.status(400).json({ ok: false, error: 'empty_message' });
        }
        await ensureCsContactTable();
        const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || null;
        await pool.query(
            `INSERT INTO cs_contacts (type, name, email, subject, message, host, lang, ip, user_agent)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [type, name, email, subject, message,
             String(req.headers.host || '').slice(0, 120),
             String(b.lang || '').slice(0, 5),
             ip, String(req.headers['user-agent'] || '').slice(0, 300)]
        );
        return res.json({ ok: true });
    } catch (e) {
        return res.status(500).json({ ok: false, error: 'server_error' });
    }
});

// Analytics proprio do blog (pageview). Leve, sem terceiros; da pra medir o
// trafego da white. GA4 oficial entra via env CS_GA4_ID (injetado no <head>).
let _csPvReady = false;
async function ensureCsPvTable() {
    if (_csPvReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS cs_pageviews (
            id BIGSERIAL PRIMARY KEY,
            host TEXT, path TEXT, lang TEXT, ref TEXT, ip TEXT, ua TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `);
    _csPvReady = true;
}
router.post('/api/cs/hit', async (req, res) => {
    // responde rapido; grava best-effort
    res.status(204).end();
    try {
        const b = req.body || {};
        await ensureCsPvTable();
        const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || null;
        await pool.query(
            `INSERT INTO cs_pageviews (host, path, lang, ref, ip, ua) VALUES ($1,$2,$3,$4,$5,$6)`,
            [String(req.headers.host || '').slice(0, 120), String(b.path || '').slice(0, 300),
             String(b.lang || '').slice(0, 5), String(b.ref || '').slice(0, 300),
             ip, String(req.headers['user-agent'] || '').slice(0, 300)]
        );
    } catch (_) { /* best-effort */ }
});

/**
 * GET /api/checkout/gateway?funil=&idioma=
 *
 * Qual processador o funil usa no idioma, e a URL dele quando cadastrada no
 * painel. Público: o checkout roda para visitante anônimo.
 *
 * Devolve `gateway: ""` quando o funil segue o próprio default — aí a página
 * mantém o comportamento que já tinha.
 */
router.get('/api/checkout/gateway', require('./checkout-gateway-publico').handler);

router.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        service: 'whatspy-backend',
        version: process.env.npm_package_version || '1.0.0',
        commit:
            process.env.RAILWAY_GIT_COMMIT_SHA ||
            process.env.RAILWAY_GIT_COMMIT ||
            process.env.VERCEL_GIT_COMMIT_SHA ||
            null,
        waCheckSlot: getWaCheckSlotState()
    });
});

router.get('/api/geo', apiLimiter, async (req, res) => {
    try {
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim()
            || req.headers['x-real-ip']
            || req.connection?.remoteAddress
            || req.ip;
        const lang = req.query.lang || 'en';

        let geo = await getDetailedGeoFromIP(ip);
        if (!geo || !geo.country_code) {
            geo = await getCountryFromIP(ip);
        }
        if (!geo || !geo.country_code) {
            return res.json({ success: false, message: 'Could not determine location' });
        }

        const locations = generateSuspiciousLocations(geo.city, geo.state, lang);
        const ua = req.headers['user-agent'] || '';
        let device = 'Unknown Device';
        if (/iPhone/.test(ua)) device = ua.match(/iPhone[^;)]*/)?.[0] || 'iPhone';
        else if (/iPad/.test(ua)) device = 'iPad';
        else if (/Android/.test(ua)) {
            const m = ua.match(/Android[^;]*;\s*([^)]+)\)/);
            device = m ? m[1].trim() : 'Android Device';
        } else if (/Mac OS X/.test(ua)) device = 'Mac';
        else if (/Windows/.test(ua)) device = 'Windows PC';
        else if (/Linux/.test(ua)) device = 'Linux PC';

        let browser = 'Unknown Browser';
        if (/CriOS|Chrome/.test(ua) && !/Edg/.test(ua)) browser = 'Chrome';
        else if (/Safari/.test(ua) && !/Chrome/.test(ua)) browser = 'Safari';
        else if (/Firefox|FxiOS/.test(ua)) browser = 'Firefox';
        else if (/Edg/.test(ua)) browser = 'Edge';
        else if (/OPR|Opera/.test(ua)) browser = 'Opera';

        res.json({
            success: true,
            city: geo.city,
            state: geo.state,
            country: geo.country,
            country_code: geo.country_code,
            latitude: geo.latitude,
            longitude: geo.longitude,
            device,
            browser,
            locations
        });
    } catch (error) {
        console.error('Geo endpoint error:', error.message);
        res.json({ success: false, message: 'Error fetching geolocation' });
    }
});

router.get('/api/avatar/:phone', async (req, res) => {
    const phone = req.params.phone.replace(/\D/g, '');
    if (!phone || phone.length < 8) return res.status(404).end();

    function sendAvatar(entry) {
        const etag = `"av-${phone}-${entry.cachedAt}"`;
        res.set('Cache-Control', 'public, max-age=7200, stale-while-revalidate=14400');
        res.set('ETag', etag);
        res.set('Last-Modified', new Date(entry.cachedAt).toUTCString());
        res.set('Content-Type', entry.contentType);
        res.set('Vary', 'Origin');
        if (req.headers['if-none-match'] === etag) return res.status(304).end();
        return res.send(entry.buffer);
    }

    const cached = _avatarCache.get(phone);
    if (cached && Date.now() < cached.expiresAt) {
        return sendAvatar(cached);
    }

    const fromDb = await _loadAvatarFromDb(phone);
    if (fromDb) {
        return sendAvatar(_avatarCache.get(phone));
    }

    try {
        const result = await pool.query(
            'SELECT picture_url FROM profile_picture_cache WHERE phone = $1',
            [phone]
        );
        const cachedUrl = result.rows[0]?.picture_url;
        if (cachedUrl) {
            const ok = await _downloadAndCacheAvatar(phone, cachedUrl);
            if (ok) return sendAvatar(_avatarCache.get(phone));
        }

        /* AVATAR_PROXY_RESOLVE_V35: CDN URL expired or no cached URL — try re-resolve from Z-API/Rapid/Scraper SYNCHRONOUSLY before giving up. Prevents the "API said photo found, frontend shows broken" bug. */
        const hasRapidKey = hasRapidKeyForWhatsAppCheck();
        const ac = new AbortController();
        const data10 = isData10Enabled() ? await fetchProfileFromData10(phone) : null;
        let freshUrl = (data10 && data10.pictureUrl) || null;
        if (!freshUrl && isProfileDataEnabled()) {
            const pd = await fetchPhotoFromProfileData(phone);
            freshUrl = (pd && pd.pictureUrl) || null;
        }
        if (!freshUrl) {
        const settled = await Promise.allSettled([
            zapiProfilePicture(phone),
            hasRapidKey ? enrichWhatsappProfileFromRapid(phone) : Promise.resolve({ fallbackImage: null }),
            hasRapidKey ? fetchProfileFromScraper(phone, { signal: ac.signal }) : Promise.resolve(null)
        ]);
        const zapiPic = settled[0].status === 'fulfilled' ? settled[0].value : null;
        const rapidVal = settled[1].status === 'fulfilled' ? settled[1].value : null;
        const scraperVal = settled[2].status === 'fulfilled' ? settled[2].value : null;
        freshUrl = (rapidVal && rapidVal.fallbackImage) || (scraperVal && scraperVal.pictureUrl) || zapiPic || null;
        }
        if (!freshUrl && hasRapidKey) {
            try { freshUrl = await fetchProfilePicFromScraper(phone); } catch (_) {}
        }
        if (freshUrl) {
            const ok2 = await _downloadAndCacheAvatar(phone, freshUrl);
            if (ok2) {
                _savePhotoToZapiCache(phone, freshUrl).catch(() => {});
                console.log(`📸 Avatar proxy: re-resolved fresh URL for ${phone} (was expired/missing)`);
                return sendAvatar(_avatarCache.get(phone));
            }
        }

        console.log(`📸 Avatar proxy 404 for ${phone}: no cached URL and re-resolve failed`);
        return res.status(404).end();
    } catch (e) {
        console.log(`📸 Avatar proxy error for ${phone}: ${e.message}`);
        return res.status(404).end();
    }
});

// Admin: clear negative cache (forces re-check with all 3 providers)
router.post('/api/admin/clear-negative-cache', authenticateToken, async (req, res) => {
    const beforeSize = _negativeCache.size;
    _negativeCache.clear();
    let dbCleared = 0;
    try {
        const r = await pool.query('DELETE FROM whatsapp_negative_cache');
        dbCleared = r.rowCount || 0;
    } catch (e) { /* table may not exist */ }
    console.log(`🗑️ Negative cache cleared: ${beforeSize} memory + ${dbCleared} DB entries`);
    res.json({ success: true, memoryCleared: beforeSize, dbCleared });
});

// Reabre o circuit breaker do RapidAPI (whatsapp-data1) — útil após deploy ou se abriu por engano.
router.post('/api/admin/reset-rapid-circuit', authenticateToken, async (req, res) => {
    resetRapidCircuitBreaker();
    res.json({ success: true, circuitBreaker: getCircuitBreakerState() });
});

router.post('/api/admin/reset-scraper-circuit', authenticateToken, async (req, res) => {
    resetScraperCircuitBreaker();
    res.json({ success: true, scraperCircuitBreaker: getScraperCBState() });
});

router.get('/api/whatsapp-check/:phone', apiLimiter, waCheckLimiter, async (req, res) => {
    await withWaCheckSlot(async () => {
    try {
        const phone = req.params.phone.replace(/\D/g, '');
        if (!phone || phone.length < 8) {
            return res.json({ registered: true, picture: null, name: null });
        }

        const hasRapidKey = hasRapidKeyForWhatsAppCheck();
        const skipRapidIfCached =
            process.env.WHATSAPP_SKIP_RAPID_IF_CACHED === '1' || process.env.WHATSAPP_SKIP_RAPID_IF_CACHED === 'true';

        // Negative cache: skip re-checking numbers with no photo for 4h
        // BUT: invalidate entries that were cached before the scraper was active
        const negCacheEntry = _negativeCache.get(phone);
        if (negCacheEntry && Date.now() < negCacheEntry.expiresAt) {
            if (_isBogusNegEntry(negCacheEntry.checkedAt)) {
                console.log(`📱 Negative cache BYPASS for ${phone} — entrada da janela "barricada exclusiva" (falsa), re-verificando`);
                _negativeCache.delete(phone);
                pool.query('DELETE FROM whatsapp_negative_cache WHERE phone = $1', [phone]).catch(() => {});
            } else if (negCacheEntry.scraperChecked) {
                console.log(`📱 Negative cache hit for ${phone} — skipping APIs (no photo found ${((Date.now() - negCacheEntry.checkedAt) / 60000).toFixed(0)}min ago)`);
                return res.json({ registered: true, picture: null, name: negCacheEntry.name || null,
                    about: negCacheEntry.about || null, isBusiness: negCacheEntry.isBusiness || false,
                    face: negCacheEntry.face || null, osint: negCacheEntry.osint || _emptyOsint() });
            } else {
                console.log(`📱 Negative cache BYPASS for ${phone} — entry lacks scraper check, re-verifying with 3 providers`);
                _negativeCache.delete(phone);
            }
        }

        // Positive cache: check DB for a previously found photo before calling APIs
        let positiveCacheHit = null;
        let positiveCacheName = null;
        try {
            const cached = await pool.query(
                `SELECT picture_url, cached_name, fetched_at FROM profile_picture_cache WHERE phone = $1`,
                [phone]
            );
            if (cached.rows.length > 0 && cached.rows[0].picture_url) {
                const age = Date.now() - new Date(cached.rows[0].fetched_at).getTime();
                if (age < 12 * 60 * 60 * 1000) { // 12h
                    positiveCacheHit = cached.rows[0].picture_url;
                    // Nome cacheado junto da foto — serve o nome em re-visitas mesmo
                    // com Rapid/Scraper pulados (que zerariam o nome).
                    // PRESERVA '' (marcador "checado, sem nome") vs null (nunca checado):
                    // NÃO usar `|| null` aqui senão '' colapsa p/ null e o Rapid re-roda à toa.
                    const cn = cached.rows[0].cached_name;
                    positiveCacheName = (cn === null || cn === undefined) ? null : cn;
                }
            }
        } catch (_) { /* silent */ }

        // Só pula o Rapid quando já temos foto E nome em cache (cached_name não
        // nulo — '' conta como "já checado, sem nome", evita re-rodar à toa). Se
        // a foto está em cache mas o nome ainda não, rodamos o Rapid só p/ nome
        // (skipPictureBinary — a foto vem do cache) e gravamos p/ próximas visitas.
        const haveCachedName = positiveCacheName !== null;
        const skipRapidForEnrichment = !!(positiveCacheHit && skipRapidIfCached && haveCachedName);
        const enrichOpts = positiveCacheHit ? { skipPictureBinary: true } : {};

        // AbortController: cancela scraper se Rapid/Z-API já encontrou foto
        const barricadeOn = isWhatsappBarricadeEnabled();
        const needBarricade = barricadeOn && !(positiveCacheHit && haveCachedName);
        const barricade = needBarricade ? await fetchWhatsappBarricade(phone) : null;
        if (barricade && barricade.attempted) {
            console.log(`📷 BARRICADA ${phone}: ${barricade.pictureUrl ? 'foto' : (barricade.error || 'sem foto')}${barricade.name ? ' +nome' : ''} (${barricade.durationMs}ms)`);
        }
        // BARRICADA_FALLBACK_V1: a barricada é a 1ª opção, mas NÃO é exclusiva. Só pula a cadeia
        // antiga (Data10/ProfileData/Rapid/WA33/Scraper/Z-API) quando ela trouxe foto — ou quando o
        // cache já tinha foto+nome. Em 24/10 ela respondia `no_picture` p/ ~96% dos números e,
        // como desligava tudo, o funil inteiro ficou sem foto do alvo.
        const barricadeOnly = barricadeOn && (!!(barricade && barricade.pictureUrl) || !needBarricade);
        if (barricadeOn && !barricadeOnly) {
            console.log(`📷 BARRICADA ${phone}: sem foto (${barricade?.error || '-'}) — caindo p/ cadeia antiga`);
        }
        const data10 = (!barricadeOnly && !positiveCacheHit && isData10Enabled())
            ? await fetchProfileFromData10(phone) : null;
        if (data10 && data10.attempted) {
            console.log(`📷 DATA10 ${phone}: ${data10.pictureUrl ? 'foto' : (data10.error || 'sem foto')}${data10.name ? ' +nome' : ''} (${data10.durationMs}ms)`);
        }
        const data10HasPhoto = !!(data10 && data10.pictureUrl);
        const profileData = (!barricadeOnly && !positiveCacheHit && !data10HasPhoto && isProfileDataEnabled())
            ? await fetchPhotoFromProfileData(phone) : null;
        if (profileData && profileData.attempted) {
            console.log(`📷 PROFILEDATA ${phone}: ${profileData.pictureUrl ? 'foto' : (profileData.error || 'sem foto')} (${profileData.durationMs}ms)`);
        }
        const haveFreshPhoto = data10HasPhoto || !!(profileData && profileData.pictureUrl);

        const scraperAc = new AbortController();
        const runScraper = !barricadeOnly && !positiveCacheHit && hasRapidKey && !haveFreshPhoto;
        const runWa33 = !barricadeOnly && !positiveCacheHit && isWa33Enabled() && !haveFreshPhoto;
        const runOldRapid = !barricadeOnly && !skipRapidForEnrichment && !haveFreshPhoto;

        const settled = await Promise.allSettled([
            barricadeOnly ? Promise.resolve(null) : zapiProfilePicture(phone),
            (async () => {
                const r = !runOldRapid
                    ? _rapidSkippedWhenPhotoCached()
                    : await enrichWhatsappProfileFromRapid(phone, enrichOpts);
                if (r.fallbackImage) scraperAc.abort();
                return r;
            })(),
            runScraper ? fetchProfileFromScraper(phone, { signal: scraperAc.signal }) : Promise.resolve(null),
            runWa33 ? fetchAvatarFromApi33(phone, { signal: scraperAc.signal }) : Promise.resolve(null)
        ]);
        const wa33Result = settled[3] && settled[3].status === 'fulfilled' ? settled[3].value : null;
        if (wa33Result && wa33Result.attempted) {
            console.log(`📷 WA33 ${phone}: ${wa33Result.pictureUrl ? 'foto' : (wa33Result.error || 'sem foto')} (${wa33Result.durationMs}ms)`);
        }

        const pictureZapi = settled[0].status === 'fulfilled' ? settled[0].value : null;

        const rapidResult =
            settled[1].status === 'fulfilled'
                ? settled[1].value
                : {
                      name: null,
                      fallbackImage: null,
                      about: null,
                      isBusiness: false,
                      face: null,
                      osint: _emptyOsint(),
                      diag: {
                          rapid: {
                              attempted: true,
                              skippedReason: 'enrich_rejected',
                              error: String(settled[1].reason?.message || settled[1].reason),
                              leakResultCount: 0,
                              nameExtracted: false
                          }
                      }
                  };

        let scraperResult = null;
        if (settled[2].status === 'fulfilled' && settled[2].value) {
            scraperResult = settled[2].value;
        } else if (settled[2].status === 'rejected') {
            scraperResult = { pictureUrl: null, name: null, about: null, attempted: true, error: String(settled[2].reason?.message || settled[2].reason), durationMs: 0 };
        }

        if (barricadeOnly && barricade?.error && rapidResult?.diag?.rapid) {
            rapidResult.diag.rapid.error = barricade.error;
            rapidResult.diag.rapid.attempted = true;
        }

        // Priority: barricada > WhatsApp Data 10 > Rapid photo > WA33 photo > Scraper photo > Z-API photo
        let pictureUrl = barricade?.pictureUrl || data10?.pictureUrl || profileData?.pictureUrl || rapidResult.fallbackImage || wa33Result?.pictureUrl || scraperResult?.pictureUrl || pictureZapi || (barricadeOn ? positiveCacheHit : null) || null;
        let name = barricade?.name || data10?.name || rapidResult.name || scraperResult?.name || positiveCacheName || null;
        let pictureSource = 'none';
        if (pictureUrl) {
            if (barricade?.pictureUrl) pictureSource = 'barricade';
            else if (barricadeOn && positiveCacheHit && pictureUrl === positiveCacheHit) pictureSource = 'cache';
            else if (data10?.pictureUrl) pictureSource = 'data10';
            else if (profileData?.pictureUrl) pictureSource = 'pd1';
            else if (rapidResult.fallbackImage) pictureSource = 'rapid';
            else if (wa33Result?.pictureUrl) pictureSource = 'wa33';
            else if (scraperResult?.pictureUrl) pictureSource = 'scraper';
            else pictureSource = 'zapi';
        }
        if (!rapidResult.about && scraperResult?.about) {
            rapidResult.about = scraperResult.about;
        }

        // Fallback: /profilePic endpoint (lightweight) when no photo found by any provider
        if (!pictureUrl && hasRapidKey) {
            try {
                const picFallback = await fetchProfilePicFromScraper(phone);
                if (picFallback) {
                    pictureUrl = picFallback;
                    pictureSource = 'scraper_pic';
                    console.log(`📷 Fallback /profilePic found photo for ${phone}`);
                }
            } catch (e) {
                console.log(`📷 Fallback /profilePic error for ${phone}: ${e.message}`);
            }
        }

        // Proxy: download image now and serve via /api/avatar/:phone
        /* AVATAR_PROXY_RESOLVE_V35: ALWAYS return proxy URL when there's a photo. If first download fails (transient), retry once. NEVER return raw CDN URL — those expire in ~5min and break the funnel (phone -> conversas -> cta). */
        let picture = null;
        let proxyOk = false;
        if (pictureUrl) {
            const avatarBaseUrl = _getAvatarBaseUrl(req);
            _savePhotoToZapiCache(phone, pictureUrl);
            let downloaded = await _downloadAndCacheAvatar(phone, pictureUrl);
            if (!downloaded) {
                await new Promise(r => setTimeout(r, 250));
                downloaded = await _downloadAndCacheAvatar(phone, pictureUrl);
            }
            if (downloaded) {
                picture = `${avatarBaseUrl}/api/avatar/${phone}`;
                proxyOk = true;
            } else {
                picture = `${avatarBaseUrl}/api/avatar/${phone}`;
                console.log(`📸 WA-check: proxy download failed for ${phone} (returning proxy URL anyway, /api/avatar will retry on demand)`);
            }
            // Persiste o NOME junto da foto cacheada (a linha já foi criada por
            // _savePhotoToZapiCache / _downloadAndCacheAvatar acima). Faz o nome
            // sobreviver às re-visitas em cache (Rapid/Scraper pulados).
            //  - achou nome  → grava o nome
            //  - rodou e não achou (positiveCacheName === null) → grava '' como
            //    marcador "já checado, sem nome" pra não re-rodar o Rapid à toa
            // Quando o Rapid foi PULADO, positiveCacheName não é null → não mexe.
            if (name) {
                pool.query(
                    `UPDATE profile_picture_cache SET cached_name = $2 WHERE phone = $1`,
                    [phone, name]
                ).catch(() => {});
            } else if (positiveCacheName === null) {
                pool.query(
                    `UPDATE profile_picture_cache SET cached_name = '' WHERE phone = $1`,
                    [phone]
                ).catch(() => {});
            }
        } else {
            const rapidHadServerError = barricadeOnly
                ? /timeout|http_5|http_429|cota|indisponivel/.test(barricade?.error || '')
                : !!(rapidResult?.diag?.rapid?.error && /503|timeout|circuit/i.test(rapidResult.diag.rapid.error));
            const scraperHadError = !!(scraperResult?.error && /timeout|circuit|5\d\d/i.test(scraperResult.error));
            const cacheTtl = negativeCacheTtlMs(
                rapidResult?.diag?.rapid?.error,
                scraperResult?.error,
                rapidHadServerError,
                scraperHadError
            );
            // `scraperChecked` nasceu para invalidar entradas gravadas ANTES de o
            // scraper existir: entrada incompleta não deve ser servida. Mas a
            // assinatura do scraper no RapidAPI caiu, e nesse estado o serviço
            // devolve `attempted: false` — então nenhuma entrada era considerada
            // completa e o cache negativo virou enfeite: todo número sem foto era
            // reverificado nos 3 provedores a CADA pedido. Foi o que permitiu um
            // bot checar o mesmo número 14x em 2min queimando cota paga.
            //
            // O que importa não é "o scraper rodou", é "já fizemos tudo o que dava".
            // Sem assinatura ou sem chave ele não tem nada a acrescentar, então a
            // entrada já está tão completa quanto vai ficar.
            const scraperNadaAAcrescentar = !scraperResult
                || scraperResult.error === 'no_subscription'
                || scraperResult.error === 'no_key';
            const negEntry = {
                checkedAt: Date.now(),
                expiresAt: Date.now() + cacheTtl,
                name, about: rapidResult.about, isBusiness: rapidResult.isBusiness,
                face: rapidResult.face, osint: rapidResult.osint,
                scraperChecked: !!(scraperResult && scraperResult.attempted) || scraperNadaAAcrescentar
            };
            if (cacheTtl < NEGATIVE_CACHE_TTL_MS) {
                console.log(`📱 Short negative cache (${cacheTtl / 60000}min) for ${phone} — API errors, will re-check sooner`);
            }
            _negativeCache.set(phone, negEntry);
            _pruneNegativeCache();
            _saveNegativeCacheToDb(phone, negEntry).catch(() => {});
        }

        const responsePayload = {
            registered: true, picture, name,
            about: rapidResult.about || null,
            isBusiness: rapidResult.isBusiness || false,
            face: rapidResult.face || null,
            osint: rapidResult.osint || _emptyOsint()
        };
        if (!picture) {
            const re = rapidResult?.diag?.rapid?.error || '';
            const se = scraperResult?.error || '';
            const serverFlake = !!(rapidResult?.diag?.rapid?.error && /503|timeout|circuit|tempo_esgotado|indisponivel|cota|http_5/i.test(re)) ||
                !!(scraperResult?.error && /timeout|circuit|5\d\d/i.test(se));
            if (serverFlake) {
                responsePayload.checkHint = 'try_later';
            } else if (/http_404|retry_http_404/.test(`${re} ${se}`)) {
                responsePayload.checkHint = 'not_found';
            } else {
                responsePayload.checkHint = 'unavailable';
            }
        }
        if (process.env.WHATSAPP_CHECK_DEBUG === '1' || process.env.WHATSAPP_CHECK_DEBUG === 'true' || req.query.debug === '1') {
            responsePayload._debug = {
                ...rapidResult.diag,
                scraper: scraperResult ? {
                    attempted: scraperResult.attempted,
                    foundPic: !!scraperResult.pictureUrl,
                    foundName: !!scraperResult.name,
                    error: scraperResult.error,
                    durationMs: scraperResult.durationMs
                } : { attempted: false, skippedReason: pictureUrl ? 'photo_already_found' : 'no_key' }
            };
            responsePayload._rapidFull = process.env.WHATSAPP_DATA_RAPID_FULL || 'not_set';
        }

        logWhatsAppCheckReport({
            phone,
            hasRapidKey,
            settled,
            pictureZapi,
            picture,
            name,
            rapidResult,
            responsePayload
        });

        const checkIp = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const rdiag = rapidResult?.diag?.rapid;
        const rapidAttempted = rdiag?.attempted || false;
        const rapidFoundImg = !!rapidResult?.fallbackImage;
        const rapidErr = rdiag?.error || null;
        const rapidDur = rdiag?.durationMs || null;
        const scraperErr = scraperResult?.error || null;
        const scraperDur = scraperResult?.durationMs || null;
        /* AVATAR_PROXY_RESOLVE_V35: has_picture now reflects actual proxy delivery (proxyOk), not just provider URL. Dashboard "% foto" now matches what users actually see. */
        pool.query(
            `INSERT INTO whatsapp_check_logs (phone, has_picture, picture_url, ip_address, picture_source, zapi_found, rapid_attempted, rapid_found, rapid_error, rapid_duration_ms, scraper_attempted, scraper_found, scraper_error, scraper_duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            // a foto em base64 (~23 KB) já fica no profile_picture_cache; no log era 1 GB de cópia
            [phone, !!proxyOk, pictureUrl ? (String(pictureUrl).startsWith('data:') ? 'data:(foto omitida do log)' : pictureUrl) : null, checkIp, pictureSource, !!pictureZapi, rapidAttempted, rapidFoundImg, rapidErr, rapidDur, scraperResult?.attempted || false, !!scraperResult?.pictureUrl, scraperErr, scraperDur]
        ).catch(() => {});

        /* AVATAR_BG_RESOLVE_V35: resolve em background QUALQUER null que não seja
           'not_found' definitivo (inclui 'unavailable'/transitório). Antes só
           'try_later' re-tentava, então um 'unavailable' no 1º acesso deixava a
           foto presa no placeholder (bug visto no gestor oakandtruth). */
        if (!picture && responsePayload.checkHint && responsePayload.checkHint !== 'not_found') {
            _scheduleBackgroundResolve(phone);
        }

        res.json(responsePayload);
    } catch (e) {
        console.log(`📱 WhatsApp check error:`, e.message);
        res.json({ registered: true, picture: null, name: null });
    }
    });
});

router.get('/api/capi/status', authenticateToken, async (req, res) => {
    try {
        // Get recent transaction counts
        const last24h = await pool.query(`
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) as refunded
            FROM transactions 
            WHERE created_at > NOW() - INTERVAL '24 hours'
        `);
        
        // Get recent postback logs count
        const postbackLogs = await pool.query(`
            SELECT COUNT(*) as count 
            FROM postback_logs 
            WHERE created_at > NOW() - INTERVAL '24 hours'
        `);
        
        // Get last 5 transactions (limited info)
        const recentTx = await pool.query(`
            SELECT 
                status, 
                funnel_language,
                created_at,
                CASE WHEN CAST(value AS NUMERIC) > 0 THEN 'has_value' ELSE 'no_value' END as value_status
            FROM transactions 
            ORDER BY created_at DESC 
            LIMIT 5
        `);
        
        res.json({
            status: 'ok',
            timestamp: new Date().toISOString(),
            last24h: {
                totalTransactions: parseInt(last24h.rows[0]?.total || 0),
                approved: parseInt(last24h.rows[0]?.approved || 0),
                pending: parseInt(last24h.rows[0]?.pending || 0),
                refunded: parseInt(last24h.rows[0]?.refunded || 0)
            },
            postbacksReceived24h: parseInt(postbackLogs.rows[0]?.count || 0),
            recentTransactions: recentTx.rows,
            capiEndpoint: '/api/capi/event',
            postbackEndpoint: '/api/postback/monetizze',
            perfectpayWebhookEndpoint: '/api/postback/perfectpay'
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/api/health/db', authenticateToken, (req, res, next) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Access denied. Admin only.' });
    next();
}, async (req, res) => {
    try {
        const leadsCount = await pool.query('SELECT COUNT(*) FROM leads');
        const transactionsCount = await pool.query('SELECT COUNT(*) FROM transactions');
        const eventsCount = await pool.query('SELECT COUNT(*) FROM funnel_events');
        
        res.json({
            status: 'ok',
            database: 'connected',
            counts: {
                leads: parseInt(leadsCount.rows[0].count),
                transactions: parseInt(transactionsCount.rows[0].count),
                funnel_events: parseInt(eventsCount.rows[0].count)
            },
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            status: 'error',
            database: 'disconnected',
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

// Root route - serves HTML with Facebook domain verification meta tag
router.get('/', (req, res) => {
    res.send(`<!DOCTYPE html>
<html><head>
<meta name="facebook-domain-verification" content="88bg7nb3af9s66oo1b7oekmo287t2i" />
<meta name="facebook-domain-verification" content="mmgxqvywkcn38obhqg1g5j1cj3g7d8" />
<title>Whats Spy</title>
</head><body>
<h1>Whats Spy API</h1>
<p>Status: running</p>
<p><a href="/admin.html">Admin Panel</a></p>
</body></html>`);
});

// Safety-net backfill for the target's WhatsApp/gender onto an existing lead.
// The funnel captures the target FIRST (phone.html) and the lead email later
// (account.html/login.html), which now forward targetPhone/targetGender directly.
// This endpoint stays as an order-agnostic fallback: whenever both the lead email
// and the target are known on the client, it updates ONLY the two target fields
// (keyed by email, fallback whatsapp) and leaves source/language/utm untouched.
router.post('/api/leads/target', leadLimiter, async (req, res) => {
    try {
        const { email, whatsapp, targetPhone, targetGender } = req.body || {};
        if ((!email && !whatsapp) || (!targetPhone && !targetGender)) {
            return res.status(400).json({ error: 'email/whatsapp and target data are required' });
        }
        const matchByEmail = !!email;
        const result = await pool.queryRetry(
            `UPDATE leads
                SET target_phone = COALESCE(NULLIF($1, ''), target_phone),
                    target_gender = COALESCE(NULLIF($2, ''), target_gender),
                    updated_at = NOW()
              WHERE ${matchByEmail ? 'LOWER(email) = LOWER($3)' : 'whatsapp = $3'}
              RETURNING id`,
            [targetPhone || '', targetGender || '', matchByEmail ? email : whatsapp]
        );
        return res.json({ success: true, updated: result.rowCount });
    } catch (error) {
        console.error('Error backfilling lead target:', error);
        return res.status(500).json({ error: 'Failed to update target' });
    }
});

// Validação de e-mail inline da CAPTURA (o e-mail original do funil é o que importa).
// Cache-first + MillionVerifier/ZeroBounce via o orquestrador; grava no cache, então
// a régua de ativação e os blasts já se beneficiam. FAIL-OPEN: qualquer erro, timeout
// ou incerteza responde sendable=true — nunca trava nem perde lead. A sugestão de
// digitação ("você quis dizer gmail.com?") é feita no cliente (instantânea); aqui vai
// só o veredito do validador. leadLimiter protege contra abuso de crédito por IP.
router.get('/api/validate-email', leadLimiter, async (req, res) => {
    const email = String(req.query.email || req.query.e || '').trim().toLowerCase();
    if (!email || email.indexOf('@') < 1 || email.indexOf('.') < 0) {
        return res.json({ ok: true, sendable: true, status: 'incomplete' });
    }
    try {
        const r = await require('../services/email-verifier').validateOne(email);
        return res.json({ ok: true, email, sendable: r.sendable !== false, status: r.status || 'unknown' });
    } catch (_) {
        return res.json({ ok: true, sendable: true, status: 'error' }); // fail-open
    }
});

router.post('/api/leads', leadLimiter, async (req, res) => {
    try {
        const {
            name,
            email,
            whatsapp,
            targetPhone,
            targetGender,
            city: frontendCity,              // City from frontend geo detection
            country_code: frontendCountryCode, // Country code from frontend
            state: frontendState,            // State/province from frontend geo detection
            pageUrl,                         // Actual page URL for eventSourceUrl
            referrer,
            userAgent,
            fbc,  // Facebook click ID (from URL param or cookie)
            fbp,  // Facebook browser ID (from cookie)
            funnelLanguage,  // 'en' or 'es' - funnel language for pixel selection
            visitorId,  // Funnel visitor ID for journey tracking
            visitorIdCanon,  // `zap_visitor_id`: identidade dos eventos canonicos do funil
            funnelSource,  // 'main' or 'affiliate' - source of the lead
            gclid,  // Google Ads click ID for conversion attribution
            // UTM parameters for campaign tracking
            utm_source,
            utm_medium,
            utm_campaign,
            utm_content,
            utm_term,
            // A/B test tracking
            ab_test_id,
            ab_variant,
            // Dedicated ad token (kept out of the utm_* fields so UTMify is untouched)
            adToken,
            // URL de entrada no funil (primeira página com todos os parâmetros)
            landingUrl
        } = req.body;
        
        // Validation
        if (!email) {
            return res.status(400).json({ error: 'Email is required' });
        }

        // Look-alike determinístico enviado ao checkout do processador. Gravamos aqui
        // (server-side) p/ garantir que o mapeamento look-alike->real exista quando o
        // postback chegar. O `email` (real) nunca é alterado.
        const emailCheckout = emailLookalike(email);

        // Resolve the ad token: explicit field first, else parse `atk` from the
        // page URL (TrackingUtils propagates it across funnel pages).
        const _atkFromUrl = (u) => { try { return new URL(u).searchParams.get('atk'); } catch (e) { return null; } };
        const adTokenVal = ((adToken || _atkFromUrl(pageUrl) || '').toString().trim().slice(0, 120)) || null;

        // Landing URL: a primeira URL completa que o visitante acessou no funil.
        // O frontend pode enviar direto (landingUrl); caso contrário, buscamos
        // o primeiro page_view/page_visit registrado em funnel_events.
        let resolvedLandingUrl = (landingUrl || '').toString().trim().slice(0, 2048) || null;
        if (!resolvedLandingUrl && visitorId) {
            try {
                const lRes = await pool.query(
                    `SELECT page_url FROM funnel_events
                     WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url <> ''
                     ORDER BY created_at ASC LIMIT 1`,
                    [visitorId]
                );
                if (lRes.rows[0]) resolvedLandingUrl = lRes.rows[0].page_url;
            } catch (_) { /* fail-open */ }
        }

        // Get IP address
        const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const ua = userAgent || req.headers['user-agent'];
        
        // Determine language (default to 'en' for backward compatibility)
        const language = funnelLanguage || 'en';
        
        // Determine source (default to 'main' for backward compatibility)
        const source = funnelSource || 'main';
        
        // Get country from IP (non-blocking), but prefer frontend-provided values
        const ipGeoData = await getCountryFromIP(ipAddress);
        const geoData = {
            country: ipGeoData.country,
            country_code: frontendCountryCode || ipGeoData.country_code,
            city: frontendCity || ipGeoData.city,
            state: frontendState || ipGeoData.state
        };
        
        // Check if lead already exists (by email or whatsapp)
        const existingLead = await pool.queryRetry(
            `SELECT id, email, whatsapp, visit_count FROM leads WHERE LOWER(email) = LOWER($1)${whatsapp ? ' OR whatsapp = $2' : ''} LIMIT 1`,
            whatsapp ? [email, whatsapp] : [email]
        );
        
        let result;
        let isNewLead = false;
        
        if (existingLead.rows.length > 0) {
            // Update existing lead with new visit info
            const currentVisitCount = existingLead.rows[0].visit_count || 1;
            result = await pool.queryRetry(
                `UPDATE leads SET 
                    name = COALESCE($1, name),
                    whatsapp = COALESCE(NULLIF($25, ''), whatsapp),
                    target_phone = COALESCE($2, target_phone),
                    target_gender = COALESCE($3, target_gender),
                    ip_address = $4,
                    referrer = $5,
                    user_agent = $6,
                    visit_count = $7,
                    country = COALESCE($8, country),
                    country_code = COALESCE($9, country_code),
                    city = COALESCE($10, city),
                    visitor_id = COALESCE($11, visitor_id),
                    visitor_id_canon = COALESCE($28, visitor_id_canon),
                    funnel_source = COALESCE($12, funnel_source),
                    utm_source = COALESCE($14, utm_source),
                    utm_medium = COALESCE($15, utm_medium),
                    utm_campaign = COALESCE($16, utm_campaign),
                    utm_content = COALESCE($17, utm_content),
                    utm_term = COALESCE($18, utm_term),
                    fbc = COALESCE($19, fbc),
                    fbp = COALESCE($20, fbp),
                    state = COALESCE($21, state),
                    ab_test_id = COALESCE($22, ab_test_id),
                    ab_variant = COALESCE($23, ab_variant),
                    gclid = COALESCE($24, gclid),
                    ad_token = COALESCE($26, ad_token),
                    email_checkout = COALESCE(email_checkout, $27),
                    landing_url = COALESCE(landing_url, $29),
                    last_visit_at = NOW(),
                    updated_at = NOW()
                WHERE id = $13
                RETURNING id, created_at`,
                [name || null, targetPhone || null, targetGender || null, ipAddress, referrer || null, ua || null, currentVisitCount + 1, geoData.country, geoData.country_code, geoData.city, visitorId || null, source, existingLead.rows[0].id, utm_source || null, utm_medium || null, utm_campaign || null, utm_content || null, utm_term || null, fbc || null, fbp || null, geoData.state || null, ab_test_id || null, ab_variant || null, gclid || null, whatsapp || '', adTokenVal, emailCheckout || null, visitorIdCanon || null, resolvedLandingUrl]
            );
            console.log(`Returning lead [${language.toUpperCase()}/${source}]: ${name || 'No name'} - ${email} - ${geoData.country || 'Unknown'} (visit #${currentVisitCount + 1})`);
        } else {
            // Insert new lead
            result = await pool.queryRetry(
                `INSERT INTO leads (name, email, whatsapp, target_phone, target_gender, ip_address, referrer, user_agent, funnel_language, funnel_source, visit_count, country, country_code, city, state, visitor_id, visitor_id_canon, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbc, fbp, ab_test_id, ab_variant, gclid, ad_token, email_checkout, landing_url, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, $12, $13, $14, $15, $28, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $29, NOW())
                 RETURNING id, created_at`,
                [name || null, email, whatsapp, targetPhone || null, targetGender || null, ipAddress, referrer || null, ua || null, language, source, geoData.country, geoData.country_code, geoData.city, geoData.state || null, visitorId || null, utm_source || null, utm_medium || null, utm_campaign || null, utm_content || null, utm_term || null, fbc || null, fbp || null, ab_test_id || null, ab_variant || null, gclid || null, adTokenVal, emailCheckout || null, visitorIdCanon || null, resolvedLandingUrl]
            );
            isNewLead = true;
            console.log(`New lead captured [${language.toUpperCase()}/${source}]: ${name || 'No name'} - ${email} - ${whatsapp} - ${geoData.country || 'Unknown'}${utm_source ? ` [UTM: ${utm_source}]` : ''}`);
        }
        
        // NOTE: Lead CAPI event is already sent by the frontend (FacebookCAPI.trackEvent('Lead'))
        // with proper eventID for deduplication. Sending another here with null eventID would cause duplicates.
        // The /api/leads endpoint only stores the lead data now.
        console.log(`📊 Lead stored. CAPI Lead event handled by frontend with deduplication.`);

        // Valida o e-mail ORIGINAL do funil (o que importa) em background. Popula
        // email_validation na hora → régua de ativação e blasts já pulam inválido.
        // Cache-first (não re-gasta crédito) e fail-open total (nunca afeta a captura).
        setImmediate(() => {
            try { require('../services/email-verifier').validateOne(email).catch(() => {}); } catch (_) {}
        });
        
        // Invalidate relevant caches
        invalidateCache('trends');
        invalidateCache('traffic-sources');
        
        // Auto-verify removed to protect WhatsApp from bans (too many Z-API calls)
        
        // ==================== ACTIVECAMPAIGN: Lead Captured ====================
        // Send lead to ActiveCampaign (async, non-blocking)
        if (isNewLead) {
            setImmediate(async () => {
                try {
                    await activeCampaign.processEvent('lead_captured', language, {
                        email,
                        name: name || '',
                        phone: whatsapp || '',
                        targetPhone: targetPhone || '',
                        whatsapp: whatsapp || ''
                    });
                } catch (acError) {
                    console.error('ActiveCampaign lead_captured error (non-blocking):', acError.message);
                }
            });
        }

        // Pixel por BM (escopado): grava o ad_pixel do cookie cloak_px no lead,
        // pra o webhook da compra ler de volta (postback não tem cookie). Isolado
        // e fire-and-forget — nunca afeta a captura do lead.
        try {
            const _pxc = require('../services/cloak-pixel-pool').resolve((req.cookies || {}).cloak_px);
            if (_pxc && _pxc.id && visitorId) {
                pool.query(`UPDATE leads SET ad_pixel = $1 WHERE visitor_id = $2 AND (ad_pixel IS NULL OR ad_pixel = '')`, [_pxc.id, visitorId]).catch(() => {});
            }
        } catch (_) {}

        res.status(201).json({
            success: true,
            message: 'Lead captured successfully',
            id: result.rows[0].id,
            language: language
        });
        
    } catch (error) {
        console.error('Error capturing lead:', error);
        res.status(500).json({ error: 'Failed to capture lead' });
    }
});

// ==================== FACEBOOK CAPI ENDPOINT ====================

// Test CAPI events - use this endpoint to verify events in Facebook Events Manager
// Test codes: EN = TEST23104, ES = TEST96875
router.post('/api/capi/test', async (req, res) => {
    try {
        const { language, eventName } = req.body;
        
        // Test event codes from Facebook Events Manager
        const testCodes = {
            'en': 'TEST23104',
            'es': 'TEST96875'
        };
        
        const lang = language || 'en';
        const testCode = testCodes[lang];
        const event = eventName || 'PageView';
        
        if (!testCode) {
            return res.status(400).json({ error: 'Invalid language. Use "en" or "es"' });
        }
        
        // Get IP and User Agent from request
        const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const userAgent = req.headers['user-agent'];
        
        // Build test user data
        const userData = {
            email: 'test@example.com',
            phone: '+5511999999999',
            firstName: 'Test User',
            ip: ipAddress,
            userAgent,
            externalId: 'test_visitor_' + Date.now()
        };
        
        // Build test custom data
        const customData = {
            value: lang === 'es' ? 27.00 : 37.00,
            currency: 'USD',
            content_name: 'Test Event',
            content_category: 'test'
        };
        
        // Send with test_event_code
        const results = await sendToFacebookCAPI(
            event, 
            userData, 
            customData, 
            `https://${lang === 'es' ? 'espanhol' : 'ingles'}.zappdetect.com/landing.html`,
            `test_${Date.now()}`,
            { 
                language: lang,
                testEventCode: testCode  // This enables test mode
            }
        );
        
        res.json({ 
            success: true, 
            message: `Test event ${event} sent to ${lang.toUpperCase()} pixel`,
            testCode: testCode,
            language: lang,
            results,
            instructions: 'Check Facebook Events Manager > "Eventos de teste" tab to see this event'
        });
        
    } catch (error) {
        console.error('CAPI test error:', error);
        res.status(500).json({ error: 'Failed to send test event', details: error.message });
    }
});

// Send event to Facebook CAPI (from frontend)
// Also available at /api/t/e to bypass ad blockers
const capiHandler = async (req, res) => {
    try {
        const {
            eventName,
            eventId,           // For deduplication with browser pixel
            externalId,        // Visitor ID for cross-device tracking (string or array)
            email,
            phone,
            firstName,
            lastName,
            country,           // Country code (2-letter ISO) for better match quality
            city,              // City name for better match quality
            state,             // State/province for better match quality
            gender,            // Gender (m/f) for better match quality
            dateOfBirth,       // YYYY-MM-DD or YYYYMMDD - for db (date of birth) hash
            value,
            currency,
            contentName,
            contentIds,
            contentType,
            contentCategory,
            numItems,
            fbc,
            fbp,
            eventSourceUrl,
            // Language and custom pixel support for multi-language funnels
            funnelLanguage,    // 'en' or 'es'
            pixelIds,          // Array of custom pixel IDs (from frontend)
            accessToken,       // Custom access token (from frontend)
            funnel,            // 'instagram' -> usa o pixel GRAM SPY do idioma (server-side)
            test_event_code    // opcional: rota o evento p/ a aba "Eventos de teste" (não conta como real)
        } = req.body;

        if (!eventName) {
            return res.status(400).json({ error: 'eventName is required' });
        }

        // Eventos de engajamento não ajudam Purchase e incham o Diagnóstico
        // (IP compartilhado em 69% dos PageView/ScrollDepth). Só pixel no browser.
        const skipCapi = new Set(['ScrollDepth', 'TimeOnPage', 'ExitIntent', 'FormStart', 'ButtonClick', 'BackOffer']);
        if (skipCapi.has(eventName)) {
            return res.json({ success: true, skipped: true, reason: 'noisy_engagement_event' });
        }

        // Get IP and User Agent from request
        const serverIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
            || req.headers['cf-connecting-ip']
            || req.ip;
        // O domínio no Render só tem IPv4; o navegador descobre o IPv6 do aparelho
        // (o mesmo que o Pixel vê) e manda em clientIp. Só aceita IPv6 válido.
        const clientIp = String(req.body.clientIp || '').trim();
        const ipAddress = net.isIPv6(clientIp) ? clientIp : serverIp;
        const userAgent = req.headers['user-agent'];

        // ISO-2 válido ou nada (o front já mandou DDI tipo "+1" aqui).
        const resolvedCountry = /^[a-z]{2}$/i.test(String(country || '').trim()) ? String(country).trim() : null;

        // External ID: build array (visitor_id is the primary)
        // For Purchase events, also include transaction_id (from contentIds) for cross-device dedup
        const externalIds = [];
        if (externalId) {
            if (Array.isArray(externalId)) externalIds.push(...externalId.filter(Boolean));
            else externalIds.push(externalId);
        }
        if (eventName === 'Purchase' && contentIds) {
            const ids = Array.isArray(contentIds) ? contentIds : [contentIds];
            ids.forEach(id => { if (id && !externalIds.includes(id)) externalIds.push(id); });
        }

        // Build user data (including geo data for better match quality)
        let userData = {
            email,
            phone,
            firstName,
            lastName,
            country: resolvedCountry,
            city,
            state,
            zip: req.body.zip || req.body.zipcode || req.body.postalCode || null,
            // `gender` do front é o do ALVO (quiz), não do visitante: não vai pro Meta.
            dateOfBirth,       // For db (date of birth) matching
            externalId: externalIds.length > 0 ? externalIds : null,
            ip: ipAddress,
            userAgent,
            fbc,
            fbp
        };

        // CAPI MATCH QUALITY V1: auto-enrich missing fields from leads/funnel_events
        // Boosts EMQ for non-Purchase events (Lead, ViewContent, InitiateCheckout, etc.)
        try { userData = await enrichUserDataFromLead(userData); } catch (_) {}

        // Sem lead ainda: país/estado/cidade pelo IP (offline). Idioma só em último caso.
        if (!userData.country || !userData.city || !userData.state) {
            const g = getGeoLocal(userData.ip);
            if (g) {
                if (!userData.country && g.country_code) userData.country = g.country_code;
                if (!userData.city && g.city) userData.city = g.city;
                if (!userData.state && g.state) userData.state = g.state;
            }
        }
        // CEP no checkout e na compra. PageView não chama a API paga.
        if (!userData.zip && /^(InitiateCheckout|AddToCart|Purchase|Lead|CompleteRegistration)$/.test(String(eventName || ''))) {
            try { userData = await fillGeoFromIP(userData); } catch (_) {}
        }
        if (!userData.country) {
            const langToCountry = { 'es': 'mx', 'pt': 'br', 'en': 'us', 'fr': 'fr', 'it': 'it', 'de': 'de' };
            userData.country = langToCountry[funnelLanguage] || null;
        }
        
        // Build custom data
        const customData = {};
        if (value !== undefined) customData.value = parseFloat(value);
        if (currency) customData.currency = currency;
        if (contentName) customData.content_name = contentName;
        if (contentIds) customData.content_ids = Array.isArray(contentIds) ? contentIds : [contentIds];
        if (contentType) customData.content_type = contentType;
        if (contentCategory) customData.content_category = contentCategory;
        if (numItems) customData.num_items = parseInt(numItems);
        
        // Options for pixel selection
        const options = {
            language: funnelLanguage || 'en',
            pixelIds: pixelIds,
            accessToken: accessToken,
            testEventCode: test_event_code || null
        };

        // Funil de Instagram (upsells/thankyou): reportar no pixel dedicado GRAM SPY
        // do idioma (INSTA_PIXEL_ID_<LANG> + TOKEN), resolvido no servidor p/ não expor
        // o token no browser. Sem isso, o fc.js inglês caía no pixel do WhatsApp EN.
        // Só sobrescreve quando a página não mandou pixelIds explícitos.
        if (String(funnel || '').toLowerCase() === 'instagram' && !(pixelIds && pixelIds.length)) {
            const LANG = String(funnelLanguage || 'en').toUpperCase();
            const lang = LANG.toLowerCase();
            const instaId = process.env['INSTA_PIXEL_ID_' + LANG]
                || (INSTA_PIXELS[lang] && INSTA_PIXELS[lang].id)
                || (INSTA_PIXELS.en && INSTA_PIXELS.en.id);
            const instaToken = process.env['INSTA_PIXEL_TOKEN_' + LANG]
                || (INSTA_PIXELS[lang] && INSTA_PIXELS[lang].token)
                || (INSTA_PIXELS.en && INSTA_PIXELS.en.token);
            if (instaId && instaToken) {
                options.pixelIds = [instaId];
                options.accessToken = instaToken;
            }
        }

        if (String(funnel || '').toLowerCase() === 'tinder' && !(pixelIds && pixelIds.length)) {
            const tinderId = (TINDER_PIXELS.en && TINDER_PIXELS.en.id) || '';
            const tinderToken = (TINDER_PIXELS.en && TINDER_PIXELS.en.token) || '';
            if (tinderId && tinderToken) {
                options.pixelIds = [tinderId];
                options.accessToken = tinderToken;
            }
        }

        // Pixel próprio do DOMÍNIO (gestor com pixel): força pixel+token do host,
        // server-side — vale pro Zap e pro Insta, e sobrepõe o que a página mandou
        // (mantém o token fora do browser e garante a atribuição ao pixel novo).
        try {
            const gd = require('../services/gestor-domains');
            const fn = String(funnel || '').toLowerCase();
            const lang = String(funnelLanguage || 'en').toLowerCase();
            const rota = (fn === 'instagram') ? `/instagram/${lang}` : `/whatsapp/${lang}`;
            let host = req.hostname;
            try { if (eventSourceUrl) host = new URL(eventSourceUrl).hostname; } catch (_e) {}
            const px = gd.pixelForRequest(host, rota);
            if (px && px.id && px.token) { options.pixelIds = [px.id]; options.accessToken = px.token; }
            options.extraPixels = gd.extraPixelsForRequest(host, rota);
            require('../services/afiliado-dominio').aplicarNoCapi(options, host);
            // Pixel por BM (escopado): cookie cloak_px (do ?px do anúncio) VENCE,
            // se o host está na allowlist e o px é válido no pool.
            const pool = require('../services/cloak-pixel-pool');
            if (pool.isPxHost(host)) {
                const pxp = pool.resolve((req.cookies || {}).cloak_px, fn === 'instagram' ? 'instagram' : 'whatsapp');
                if (pxp && pxp.id && pxp.token) { options.pixelIds = [pxp.id]; options.accessToken = pxp.token; }
            }
        } catch (_e) { /* fail-open: mantém o pixel resolvido acima */ }

        // Funil Vireon (/dfc): o pixel e o token ficam no servidor. Vence o
        // pixel de domínio, porque o anúncio desse funil otimiza neste dataset.
        const srcUrl = String(eventSourceUrl || '');
        if (String(funnel || '').toLowerCase() === 'vireon' || /\/dfc(\/|$)/i.test(srcUrl) || /vireon/i.test(srcUrl)) {
            if (VIREON_PIXEL && VIREON_PIXEL.id && VIREON_PIXEL.token) {
                options.pixelIds = [VIREON_PIXEL.id];
                options.accessToken = VIREON_PIXEL.token;
                options.extraPixels = [];
            }
        }
        
        // Send to Facebook CAPI with eventId for deduplication
        const results = await sendToFacebookCAPI(eventName, userData, customData, eventSourceUrl, eventId, options);
        
        // Log to capi_event_logs (fire-and-forget)
        const fbSuccess = results && results.length > 0 && results.some(r => r.success);
        const fbReceived = results ? results.reduce((sum, r) => sum + (r.events_received || 0), 0) : 0;
        pool.query(
            `INSERT INTO capi_event_logs (event_name, event_id, content_name, funnel_language, ip_address, user_agent, fb_success, fb_events_received, fbc, fbp, visitor_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [eventName, eventId || null, contentName || null, funnelLanguage || 'en', ipAddress, (userAgent || '').substring(0, 500), fbSuccess, fbReceived, fbc || null, fbp || null, externalId || null]
        ).catch(() => {});

        res.json({ 
            success: true, 
            message: `Event ${eventName} sent to CAPI`,
            eventId: eventId || results[0]?.eventId,
            language: options.language,
            results 
        });
        
    } catch (error) {
        console.error('CAPI endpoint error:', error);
        res.status(500).json({ error: 'Failed to send event' });
    }
};

router.post('/api/capi/event', capiHandler);
router.post('/api/t/e', capiHandler);

// ==================== FUNNEL TRACKING API ====================

// Track funnel event (public - no auth required)
router.post('/api/track', async (req, res) => {
    try {
        const {
            visitorId,
            event,
            page,
            targetPhone,
            targetGender,
            funnelLanguage,  // 'en' or 'es'
            funnelSource,    // 'main' or 'affiliate'
            fbc,             // Facebook Click ID (for CAPI attribution)
            fbp,             // Facebook Browser ID (for CAPI attribution)
            ab_test_id,      // A/B test ID (from URL splitter)
            ab_variant,      // A/B variant (A or B)
            metadata
        } = req.body;
        
        if (!visitorId || !event) {
            return res.status(400).json({ error: 'visitorId and event are required' });
        }
        
        const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const userAgent = req.headers['user-agent'] || null;
        const language = funnelLanguage || 'en';
        const source = funnelSource || 'main';

        // Capture host (perfect.zappdetect.com vs go.zappdetect.com vs localhost...)
        // Try Origin header first (mais confiavel), fallback to Referer
        let host = null;
        try {
            const originHdr = req.headers['origin'];
            const refererHdr = req.headers['referer'];
            if (originHdr) host = new URL(originHdr).host;
            else if (refererHdr) host = new URL(refererHdr).host;
        } catch (_) {}

        // Add language, source and host to metadata
        const enrichedMetadata = {
            ...(metadata || {}),
            funnelLanguage: language,
            funnelSource: source,
            ...(host ? { host } : {})
        };
        
        // Preenche `page_url` e `funnel`, que este INSERT deixava nulos. A URL
        // ficava só dentro do `metadata`, então o painel era obrigado a rodar
        // ILIKE sobre `metadata->>'url'` (289 MB de JSONB pra descomprimir) e a
        // query do card principal estourava o teto de 20s. Ver keyFromUrl().
        const pageUrl = (metadata && metadata.url) || req.headers['referer'] || null;
        const funnelKey = funnelRegistry.keyFromUrl(pageUrl, language);

        await pool.queryRetry(
            `INSERT INTO funnel_events (visitor_id, event, page, page_url, funnel, target_phone, target_gender, ip_address, user_agent, fbc, fbp, ab_test_id, ab_variant, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())`,
            [visitorId, event, page || null, pageUrl, funnelKey, targetPhone || null, targetGender || null, ipAddress, userAgent, fbc || null, fbp || null, ab_test_id || null, ab_variant || null, JSON.stringify(enrichedMetadata)]
        );
        
        res.json({ success: true, language });
        
    } catch (error) {
        console.error('Error tracking event:', error);
        res.status(500).json({ error: 'Failed to track event' });
    }
});

router.post('/api/admin/capi-catchup', authenticateToken, requireAdmin, async (req, res) => {
    try {
        console.log('🔄 Manual CAPI + Google Ads catch-up triggered by admin...');
        await sendMissingCAPIPurchases();
        await sendMissingGoogleAdsPurchases();
        res.json({ success: true, message: 'CAPI + Google Ads catch-up executado. Verifique os logs de Purchase.' });
    } catch (error) {
        console.error('CAPI catch-up error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/enrich-purchase', async (req, res) => {
    try {
        const { email, fbc, fbp, gclid, visitorId, ip, userAgent } = req.body;
        
        if (!email) {
            return res.status(400).json({ success: false, error: 'email required' });
        }
        
        if (!fbc && !fbp && !gclid && !visitorId) {
            return res.status(200).json({ success: true, message: 'no enrichment data' });
        }
        
        console.log(`📊 ENRICH-PURCHASE: ${email} - fbc=${fbc ? 'Yes' : 'No'}, fbp=${fbp ? 'Yes' : 'No'}, gclid=${gclid ? 'Yes' : 'No'}, vid=${visitorId || 'none'}`);
        
        // Update ALL recent transactions for this email that are missing fbc/fbp/gclid
        const result = await pool.query(`
            UPDATE transactions SET
                fbc = COALESCE(transactions.fbc, $2),
                fbp = COALESCE(transactions.fbp, $3),
                visitor_id = COALESCE(transactions.visitor_id, $4),
                gclid = COALESCE(transactions.gclid, $5),
                updated_at = NOW()
            WHERE LOWER(email) = LOWER($1)
              AND created_at >= NOW() - INTERVAL '24 hours'
              AND (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL OR gclid IS NULL)
        `, [email, fbc || null, fbp || null, visitorId || null, gclid || null]);
        
        const updated = result.rowCount || 0;
        console.log(`📊 ENRICH-PURCHASE: Updated ${updated} transactions for ${email}`);
        
        // Also update the lead record with fbc/fbp/gclid if missing
        if (fbc || fbp || gclid) {
            try {
                await pool.query(`
                    UPDATE leads SET
                        fbc = COALESCE(leads.fbc, $2),
                        fbp = COALESCE(leads.fbp, $3),
                        visitor_id = COALESCE(leads.visitor_id, $4),
                        ip_address = COALESCE(leads.ip_address, $5),
                        user_agent = COALESCE(leads.user_agent, $6),
                        gclid = COALESCE(leads.gclid, $7),
                        updated_at = NOW()
                    WHERE LOWER(email) = LOWER($1)
                      AND (fbc IS NULL OR fbp IS NULL OR gclid IS NULL)
                `, [email, fbc || null, fbp || null, visitorId || null, ip || null, userAgent || null, gclid || null]);
            } catch (leadErr) { /* non-blocking */ }
        }
        
        // TRIGGER CAPI: Check for transactions that need CAPI Purchase events
        if (fbc || fbp) {
            let triggerCatchup = false;
            
            // Case 1: Approved transactions without ANY capi_purchase_logs
            // (Postback used delayed send, and we arrived before it fired - this is the common/happy path)
            const missingCapi = await pool.query(`
                SELECT t.transaction_id FROM transactions t
                LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
                WHERE LOWER(t.email) = LOWER($1) AND t.status = 'approved' AND c.transaction_id IS NULL
                  AND t.created_at >= NOW() - INTERVAL '7 days'
            `, [email]);
            
            if (missingCapi.rows.length > 0) {
                console.log(`🔥 ENRICH-PURCHASE: Found ${missingCapi.rows.length} approved transactions for ${email} missing CAPI - triggering immediate catch-up...`);
                triggerCatchup = true;
            }
            
            // Case 2: CAPI was already sent but WITHOUT fbc
            // Previously we deleted logs and re-sent, but this causes DUPLICATE events in Facebook Ads Manager
            // Now we just log it - the event was already sent and Facebook has it
            if (fbc) {
                try {
                    const staleCapiLogs = await pool.query(`
                        SELECT c.id, c.transaction_id FROM capi_purchase_logs c
                        JOIN transactions t ON c.transaction_id = t.transaction_id
                        WHERE LOWER(t.email) = LOWER($1) AND c.has_fbc = false
                          AND t.created_at >= NOW() - INTERVAL '7 days'
                    `, [email]);
                    
                    if (staleCapiLogs.rows.length > 0) {
                        // Just update the logs with the new fbc/fbp data, DO NOT delete and re-send
                        for (const staleLog of staleCapiLogs.rows) {
                            await pool.query(`UPDATE capi_purchase_logs SET has_fbc = true, has_fbp = true WHERE id = $1`, [staleLog.id]);
                        }
                        console.log(`📝 ENRICH-PURCHASE: Updated ${staleCapiLogs.rows.length} CAPI logs with fbc/fbp for ${email} (no re-send to avoid duplication)`);
                        // DO NOT trigger catch-up - event already sent
                    }
                } catch (staleErr) {
                    console.error('ENRICH-PURCHASE stale logs error:', staleErr.message);
                }
            }
            
            if (triggerCatchup) {
                sendMissingCAPIPurchases().catch(err => console.error('CAPI catch-up error:', err.message));
                sendMissingGoogleAdsPurchases().catch(err => console.error('Google Ads catch-up error:', err.message));
            }
        }
        
        res.json({ success: true, updated, message: `${updated} transactions enriched` });
    } catch (error) {
        console.error('ENRICH-PURCHASE error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Clear failed CAPI logs so they can be resent
router.post('/api/admin/capi-clear-resend', authenticateToken, requireAdmin, async (req, res) => {
    try {
        console.log('🗑️ Admin requested: clear failed CAPI logs for resend...');
        
        // Delete ALL failed logs (capi_success = false) so catch-up can resend them
        const failedResult = await pool.query(
            `DELETE FROM capi_purchase_logs WHERE capi_success = false`
        );
        const deletedFailed = failedResult.rowCount || 0;
        
        // Also delete logs without fbc (legacy behavior)
        const noFbcResult = await pool.query(
            `DELETE FROM capi_purchase_logs WHERE has_fbc = false`
        );
        const deletedNoFbc = noFbcResult.rowCount || 0;
        
        const totalDeleted = deletedFailed + deletedNoFbc;
        console.log(`🗑️ Deleted ${deletedFailed} failed + ${deletedNoFbc} without FBC CAPI logs. Running backfill + catch-up...`);
        
        // First backfill fbc/fbp from raw_data into transactions columns
        await backfillTransactionFbcFbp();

        // Then run catch-up to resend them with correct fbc/fbp
        await sendMissingCAPIPurchases();
        await sendMissingGoogleAdsPurchases();
        
        res.json({ success: true, message: `${totalDeleted} eventos limpos e reenviados.`, deleted: totalDeleted, deletedFailed, deletedNoFbc });
    } catch (error) {
        console.error('CAPI clear-resend error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== REFUND REQUESTS API ====================

// Submit refund request (public)
router.post('/api/refund', async (req, res) => {
    try {
        const {
            fullName,
            email,
            phone,
            countryCode,
            purchaseDate,
            product,
            reason,
            details,
            protocol,
            language,
            visitorId
        } = req.body;

        // Validation
        if (!email || !fullName || !reason) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        // Generate protocol if not provided
        const refundProtocol = protocol || `REF-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

        const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const userAgent = req.headers['user-agent'] || null;

        // ==================== CROSS-REFERENCE DATA ====================
        // Try to find this person in our leads and transactions to enrich the refund data
        // Language priority: 1. explicit from form, 2. cross-reference
        let detectedLanguage = (language === 'en' || language === 'es' || language === 'pt') ? language : null;
        let detectedValue = null;
        let matchedTransactionId = null;
        
        try {
            // 1. FIRST: Try to find by visitorId (most reliable method)
            if (visitorId) {
                console.log(`🔗 Refund cross-ref: Searching by visitorId: ${visitorId}`);
                
                // Check transactions by visitorId
                const txByVisitorResult = await pool.query(`
                    SELECT transaction_id, value, funnel_language, product, status, email
                    FROM transactions 
                    WHERE visitor_id = $1 AND status = 'approved'
                    ORDER BY created_at DESC 
                    LIMIT 1
                `, [visitorId]);
                
                if (txByVisitorResult.rows.length > 0) {
                    const tx = txByVisitorResult.rows[0];
                    if (!detectedLanguage) detectedLanguage = tx.funnel_language || null;
                    detectedValue = tx.value || null;
                    matchedTransactionId = tx.transaction_id || null;
                    console.log(`🔗 Refund cross-ref: Found transaction by visitorId! -> lang: ${detectedLanguage}, value: R$${detectedValue}, txId: ${matchedTransactionId}`);
                }
                
                // Also check leads by visitorId if no transaction found
                if (!detectedLanguage) {
                    const leadByVisitorResult = await pool.query(`
                        SELECT funnel_language
                        FROM leads 
                        WHERE visitor_id = $1
                        ORDER BY created_at DESC 
                        LIMIT 1
                    `, [visitorId]);
                    
                    if (leadByVisitorResult.rows.length > 0) {
                        detectedLanguage = leadByVisitorResult.rows[0].funnel_language || null;
                        console.log(`🔗 Refund cross-ref: Found lead by visitorId -> lang: ${detectedLanguage}`);
                    }
                }
                
                // Check funnel_events by visitorId
                if (!detectedLanguage || !detectedValue) {
                    const eventByVisitorResult = await pool.query(`
                        SELECT metadata->>'funnelLanguage' as funnel_language
                        FROM funnel_events 
                        WHERE visitor_id = $1
                        AND metadata->>'funnelLanguage' IS NOT NULL
                        ORDER BY created_at DESC 
                        LIMIT 1
                    `, [visitorId]);
                    
                    if (eventByVisitorResult.rows.length > 0 && !detectedLanguage) {
                        detectedLanguage = eventByVisitorResult.rows[0].funnel_language || null;
                        console.log(`🔗 Refund cross-ref: Found funnel event by visitorId -> lang: ${detectedLanguage}`);
                    }
                }
            }
            
            // 2. FALLBACK: If not found by visitorId, try by email
            if (!matchedTransactionId) {
                console.log(`🔗 Refund cross-ref: Fallback to email search: ${email}`);
                
                const txResult = await pool.query(`
                    SELECT transaction_id, value, funnel_language, product, status 
                    FROM transactions 
                    WHERE LOWER(email) = LOWER($1) AND status = 'approved'
                    ORDER BY created_at DESC 
                    LIMIT 1
                `, [email]);
                
                if (txResult.rows.length > 0) {
                    const tx = txResult.rows[0];
                    detectedLanguage = detectedLanguage || tx.funnel_language || null;
                    detectedValue = detectedValue || tx.value || null;
                    matchedTransactionId = matchedTransactionId || tx.transaction_id || null;
                    console.log(`🔗 Refund cross-ref: Found transaction by email -> lang: ${detectedLanguage}, value: R$${detectedValue}, txId: ${matchedTransactionId}`);
                }
            }
            
            // 3. If still no language, check leads by email
            if (!detectedLanguage) {
                const leadResult = await pool.query(`
                    SELECT l.id, l.funnel_language
                    FROM leads l
                    WHERE LOWER(l.email) = LOWER($1)
                    ORDER BY l.created_at DESC 
                    LIMIT 1
                `, [email]);
                
                if (leadResult.rows.length > 0) {
                    detectedLanguage = leadResult.rows[0].funnel_language || null;
                    console.log(`🔗 Refund cross-ref: Found lead by email -> lang: ${detectedLanguage}`);
                }
            }
            
            // 4. If still no language, check funnel_events by email
            if (!detectedLanguage) {
                const eventResult = await pool.query(`
                    SELECT metadata->>'funnelLanguage' as funnel_language
                    FROM funnel_events 
                    WHERE LOWER(metadata->>'email') = LOWER($1)
                    AND metadata->>'funnelLanguage' IS NOT NULL
                    ORDER BY created_at DESC 
                    LIMIT 1
                `, [email]);
                
                if (eventResult.rows.length > 0) {
                    detectedLanguage = eventResult.rows[0].funnel_language || null;
                    console.log(`🔗 Refund cross-ref: Found funnel event by email -> lang: ${detectedLanguage}`);
                }
            }
            
            console.log(`🔗 Refund cross-ref final: visitorId=${visitorId || 'none'}, email=${email}, lang=${detectedLanguage || 'unknown'}, value=${detectedValue || 'unknown'}, txId=${matchedTransactionId || 'none'}`);
            
        } catch (crossRefError) {
            console.error('⚠️ Cross-reference error (non-blocking):', crossRefError.message);
        }

        // Check for existing refund request from same email (prevent duplicates)
        const existingRefund = await pool.query(`
            SELECT id, protocol, status, created_at FROM refund_requests 
            WHERE LOWER(email) = LOWER($1) 
              AND (source IS NULL OR source = 'form')
            ORDER BY created_at DESC LIMIT 1
        `, [email]);
        
        if (existingRefund.rows.length > 0) {
            const existing = existingRefund.rows[0];
            console.log(`⚠️ Duplicate refund request blocked: ${email} already has ${existing.protocol} (status: ${existing.status})`);
            
            // Return the existing protocol instead of creating a duplicate
            return res.status(200).json({
                success: true,
                message: 'Refund request already exists',
                protocol: existing.protocol,
                existing: true
            });
        }

        // Store refund request with enriched data
        await pool.query(`
            INSERT INTO refund_requests (
                protocol, full_name, email, phone, country_code,
                purchase_date, product, reason, details,
                ip_address, user_agent, status, source, refund_type,
                funnel_language, value, transaction_id, visitor_id, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'pending', 'form', 'refund',
                $12, $13, $14, $15, NOW())
        `, [
            refundProtocol,
            fullName,
            email,
            phone,
            countryCode,
            purchaseDate,
            product,
            reason,
            details,
            ipAddress,
            userAgent,
            detectedLanguage,
            detectedValue,
            matchedTransactionId,
            visitorId || null
        ]);

        console.log(`📥 Refund request received: ${refundProtocol} - ${email} - ${product} (lang: ${detectedLanguage || 'unknown'})`);

        // CRM unificado: o pedido vira ticket (categoria refund) nas mesmas
        // tabelas do console + D0 de confirmação via Resend (papel que era do
        // funil do ActiveCampaign). Fire-and-forget — nunca quebra a página.
        try {
            const { createRefundTicketFromPage } = require('./support-crm');
            createRefundTicketFromPage({
                protocol: refundProtocol,
                email,
                name: fullName,
                phone,
                product,
                reason,
                details,
                language: detectedLanguage || language || 'en',
            });
        } catch (crmErr) {
            console.error('CRM ticket intake (non-blocking):', crmErr.message);
        }

        // ==================== ACTIVECAMPAIGN: Refund List ====================
        (async () => {
            try {
                const lang = detectedLanguage || language || 'en';
                const listName = activeCampaign.LIST_MAP['sale_refunded']?.[lang]
                    || activeCampaign.LIST_MAP['sale_refunded']?.['en'];

                if (!listName) return;

                const contactId = await activeCampaign.syncContact(email, fullName, phone);
                if (!contactId) return;

                const listId = await activeCampaign.getOrCreateList(listName);
                if (listId) {
                    await activeCampaign.subscribeToList(contactId, listId);
                    console.log(`📧 AC Refund: ${email} added to list "${listName}"`);
                }

                const tagName = activeCampaign.TAG_MAP['sale_refunded']?.[lang === 'fr' || lang === 'pt' ? 'en' : lang];
                if (tagName) {
                    const tagId = await activeCampaign.getOrCreateTag(tagName);
                    if (tagId) await activeCampaign.addTagToContact(contactId, tagId);
                }
            } catch (acErr) {
                console.error('AC Refund error (non-blocking):', acErr.message);
            }
        })();

        res.status(201).json({
            success: true,
            message: 'Refund request submitted successfully',
            protocol: refundProtocol
        });

    } catch (error) {
        console.error('Error submitting refund:', error);
        res.status(500).json({ error: 'Failed to submit refund request' });
    }
});

// ==================== SOCIAL SCAN (OSINT Trace - Social Media Scanner) ====================

router.post('/api/social-scan', apiLimiter, async (req, res) => {
    try {
        const { phone } = req.body;
        if (!phone) {
            return res.status(400).json({ error: 'Phone number required' });
        }

        const cleanPhone = phone.replace(/\D/g, '');
        if (cleanPhone.length < 10) {
            return res.status(400).json({ error: 'Invalid phone number' });
        }

        const RAPIDAPI_KEY = process.env.RAPIDAPI_KEY || '';
        
        if (!RAPIDAPI_KEY) {
            console.log('Social scan: RAPIDAPI_KEY not configured');
            return res.status(200).json({ success: false, fallback: true });
        }

        const phoneE164 = '+' + cleanPhone;
        console.log('Social scan: checking', phoneE164);

        const response = await fetch('https://social-media-scanner1.p.rapidapi.com/check', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-RapidAPI-Key': RAPIDAPI_KEY,
                'X-RapidAPI-Host': 'social-media-scanner1.p.rapidapi.com'
            },
            body: JSON.stringify({
                input: phoneE164,
                programs: ['facebook', 'instagram']
            })
        });

        console.log('Social scan response:', response.status, response.statusText);

        if (response.status !== 200) {
            const text = await response.text();
            console.log('Social scan error response:', text.substring(0, 300));
            return res.status(200).json({ success: false, fallback: true });
        }

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
            const text = await response.text();
            console.log('Social scan: non-JSON response:', text.substring(0, 300));
            return res.status(200).json({ success: false, fallback: true });
        }

        const data = await response.json();
        console.log('Social scan raw response:', JSON.stringify(data));

        if (data.detail || data.error) {
            console.log('Social scan API error:', data.detail || data.error);
            return res.status(200).json({ success: false, fallback: true });
        }

        const platformMap = { x: 'twitter' };
        const foundPlatforms = [];
        const allPlatforms = {};

        for (const [platform, info] of Object.entries(data)) {
            if (typeof info === 'object' && info !== null && 'live' in info) {
                const name = platformMap[platform] || platform;
                allPlatforms[name] = { found: info.live === true };
                if (info.live === true) {
                    foundPlatforms.push(name);
                }
            }
        }

        console.log('Social scan OK:', foundPlatforms.length, 'platforms found:', foundPlatforms.join(', '));

        res.json({
            success: true,
            platforms: allPlatforms,
            found: foundPlatforms,
            foundCount: foundPlatforms.length,
            carrier: null,
            location: null,
            os: null
        });

    } catch (error) {
        console.error('Social scan error:', error.message);
        res.status(200).json({ success: false, fallback: true });
    }
});

// ==================== A/B TESTING PUBLIC API ====================

// Get variant for a visitor (called by frontend ab-testing.js)
router.get('/api/ab/variant', async (req, res) => {
    try {
        const { funnel, visitor_id } = req.query;
        
        if (!funnel || !visitor_id) {
            return res.json({ variant: null, test_id: null, config: null });
        }
        
        const activeTest = await pool.query(
            `SELECT id, name, funnel, variant_a_name, variant_a_param, variant_b_name, variant_b_param,
                    traffic_split, test_type, config_a, config_b, url_a, url_b
             FROM ab_tests 
             WHERE funnel = $1 AND status = 'running' 
             ORDER BY created_at DESC LIMIT 1`,
            [funnel]
        );
        
        if (activeTest.rows.length === 0) {
            return res.json({ variant: null, test_id: null, config: null });
        }
        
        const test = activeTest.rows[0];
        const testId = test.id;
        
        const existingVisitor = await pool.query(
            `SELECT variant FROM ab_test_visitors WHERE test_id = $1 AND visitor_id = $2`,
            [testId, visitor_id]
        );
        
        let variant;
        if (existingVisitor.rows.length > 0) {
            variant = existingVisitor.rows[0].variant;
        } else {
            const random = Math.random() * 100;
            variant = random < Number(test.traffic_split) ? 'A' : 'B';
            
            const ipAddress = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
            const userAgent = req.headers['user-agent'] || '';
            
            pool.query(
                `INSERT INTO ab_test_visitors (test_id, visitor_id, variant, ip_address, user_agent)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (test_id, visitor_id) DO NOTHING`,
                [testId, visitor_id, variant, ipAddress, userAgent]
            ).catch(err => console.error('AB visitor insert error:', err.message));
        }
        
        const config = variant === 'A' ? (test.config_a || {}) : (test.config_b || {});
        const param = variant === 'A' ? test.variant_a_param : test.variant_b_param;
        
        res.json({
            variant,
            test_id: testId,
            param,
            test_type: test.test_type || 'page',
            config,
            test_name: test.name
        });
        
    } catch (error) {
        console.error('AB variant error:', error);
        res.json({ variant: null, test_id: null, config: null });
    }
});

// Track A/B test conversion (called by frontend ab-testing.js)
router.post('/api/ab/convert', async (req, res) => {
    try {
        const { test_id, visitor_id, event_type, value, metadata } = req.body;
        
        if (!test_id || !visitor_id || !event_type) {
            return res.status(400).json({ error: 'test_id, visitor_id and event_type are required' });
        }
        
        const visitorResult = await pool.query(
            `SELECT variant FROM ab_test_visitors WHERE test_id = $1 AND visitor_id = $2`,
            [test_id, visitor_id]
        );
        
        const variant = visitorResult.rows.length > 0
            ? visitorResult.rows[0].variant
            : (req.body.variant || 'A');
        
        await pool.query(
            `INSERT INTO ab_test_conversions (test_id, visitor_id, variant, event_type, value, metadata)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [test_id, visitor_id, variant, event_type, value || 0, JSON.stringify(metadata || {})]
        );
        
        res.json({ success: true, variant, event_type });
        
    } catch (error) {
        console.error('AB conversion error:', error);
        res.status(500).json({ error: 'Failed to track conversion' });
    }
});

// Public endpoint: Get active Google Ads Conversion IDs for a language (supports multiple accounts)
router.get('/api/gads-config/:language', async (req, res) => {
    try {
        const lang = req.params.language;
        if (!['en', 'es', 'pt', 'fr', 'it', 'de'].includes(lang)) {
            return res.json({ active: false, configs: [] });
        }
        const result = await pool.query(
            `SELECT conversion_id, conversion_label FROM gads_config WHERE language = $1 AND is_active = true ORDER BY id`,
            [lang]
        );
        if (result.rows.length === 0) {
            return res.json({ active: false, configs: [] });
        }
        res.json({
            active: true,
            configs: result.rows,
            conversion_id: result.rows[0].conversion_id,
            conversion_label: result.rows[0].conversion_label
        });
    } catch (err) {
        console.error('Error fetching gads config:', err.message);
        res.json({ active: false, configs: [] });
    }
});

module.exports = router;
