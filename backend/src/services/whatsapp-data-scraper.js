/**
 * WhatsApp Data Scraper (RapidAPI) — terceiro provedor de foto de perfil.
 * Host: whatsapp-data-scraper.p.rapidapi.com
 * Chave: RAPIDAPI_KEY_SCRAPER ou RAPIDAPI_KEY (fallback).
 *
 * Endpoints utilizados:
 *   POST /profilePic   { number: "5511999999999" }  → imagem de perfil
 *   POST /profile       { number: "5511999999999" }  → dados do perfil (nome, about, foto)
 */

const { getRapidApiKeyScraper } = require('../lib/rapid-keys');
const { consumeRapid } = require('../lib/rapid-budget');

const SCRAPER_HOST = 'whatsapp-data-scraper.p.rapidapi.com';
const SCRAPER_TIMEOUT_MS = 8000;

// Quando a assinatura da API é cancelada no RapidAPI, TODA chamada volta 403
// "You are not subscribed to this API" — insistir só queima latência e log. Ao
// detectar, pausa o provedor e reprova de hora em hora (volta sozinho se a
// assinatura for reativada). WA_SCRAPER_OFF=1 desliga de vez.
const NO_SUB_RETRY_MS = 60 * 60 * 1000;
let _noSubUntil = 0;

function _isScraperDisabled() {
    if (process.env.WA_SCRAPER_OFF === '1') return true;
    return Date.now() < _noSubUntil;
}

function _flagNoSubscription(snippet) {
    const first = _noSubUntil === 0;
    _noSubUntil = Date.now() + NO_SUB_RETRY_MS;
    if (first) {
        console.log(`🔕 Scraper pausado ${NO_SUB_RETRY_MS / 60000}min — assinatura inativa no RapidAPI: ${String(snippet).slice(0, 120)}`);
    }
}

function _brAlternateFormat(phone) {
    if (phone.startsWith('55') && phone.length === 13) {
        return phone.slice(0, 4) + phone.slice(5); // remove 9th digit
    }
    if (phone.startsWith('55') && phone.length === 12) {
        return phone.slice(0, 4) + '9' + phone.slice(4); // add 9th digit
    }
    return null;
}

const _scraperCB = {
    failures: 0,
    state: 'closed',
    openUntil: 0,
    THRESHOLD: 15,
    COOLDOWN_MS: 60 * 1000,
    probeInFlight: false
};

function _sCbSuccess() {
    _scraperCB.failures = 0;
    _scraperCB.state = 'closed';
    _scraperCB.probeInFlight = false;
}

function _sCbFailure() {
    _scraperCB.failures++;
    _scraperCB.probeInFlight = false;
    if (_scraperCB.failures >= _scraperCB.THRESHOLD) {
        _scraperCB.state = 'open';
        _scraperCB.openUntil = Date.now() + _scraperCB.COOLDOWN_MS;
        console.log(`🔴 Scraper Circuit Breaker OPEN — ${_scraperCB.failures} falhas consecutivas (checks). Pausando ${_scraperCB.COOLDOWN_MS / 1000}s`);
    }
}

function _sCbCanRequest() {
    if (_scraperCB.state === 'closed') return true;
    if (_scraperCB.state === 'open' && Date.now() >= _scraperCB.openUntil) {
        _scraperCB.state = 'half-open';
        _scraperCB.probeInFlight = true;
        console.log(`🟡 Scraper Circuit Breaker HALF-OPEN — probe`);
        return true;
    }
    if (_scraperCB.state === 'half-open' && !_scraperCB.probeInFlight) {
        _scraperCB.probeInFlight = true;
        return true;
    }
    return false;
}

function getScraperCBState() {
    return {
        ..._scraperCB,
        openRemainingMs: Math.max(0, _scraperCB.openUntil - Date.now()),
        subscriptionInactive: Date.now() < _noSubUntil,
        subscriptionRetryInMs: Math.max(0, _noSubUntil - Date.now()),
        killSwitch: process.env.WA_SCRAPER_OFF === '1'
    };
}

function resetScraperCircuitBreaker() {
    _scraperCB.failures = 0;
    _scraperCB.state = 'closed';
    _scraperCB.openUntil = 0;
    _scraperCB.probeInFlight = false;
    console.log('🟢 Scraper Circuit Breaker reset manual — estado closed');
}

function _isScraperRetryable(result) {
    if (!result || result.ok) return false;
    if (result.error === 'timeout') return true;
    if (result.status === 429) return true;
    if (result.status >= 500) return true;
    return false;
}

async function _scraperRequest(endpoint, body, externalSignal) {
    const key = getRapidApiKeyScraper();
    if (!key) return { ok: false, data: null, error: 'no_key', durationMs: 0 };
    if (_isScraperDisabled()) {
        return { ok: false, data: null, error: 'no_subscription', status: null, durationMs: 0 };
    }
    if (!consumeRapid('wa')) {
        return { ok: false, data: null, error: 'budget', status: null, durationMs: 0 };
    }

    if (externalSignal?.aborted) {
        return { ok: false, data: null, error: 'aborted_early', status: null, durationMs: 0 };
    }

    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), SCRAPER_TIMEOUT_MS);
    const onExternalAbort = externalSignal
        ? () => ac.abort()
        : null;
    if (onExternalAbort) externalSignal.addEventListener('abort', onExternalAbort, { once: true });

    try {
        const r = await fetch(`https://${SCRAPER_HOST}${endpoint}`, {
            method: 'POST',
            headers: {
                'x-rapidapi-key': key,
                'x-rapidapi-host': SCRAPER_HOST,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
            signal: ac.signal
        });
        const durationMs = Date.now() - t0;
        if (!r.ok) {
            const snippet = await r.text().catch(() => '');
            if ((r.status === 403 || r.status === 401) && /not subscribed/i.test(snippet)) {
                _flagNoSubscription(snippet);
                return { ok: false, data: null, error: 'no_subscription', status: r.status, durationMs };
            }
            console.log(`📷 Scraper HTTP ${r.status} (${JSON.stringify(body)}) ${String(snippet).slice(0, 200)}`);
            return { ok: false, data: null, error: `http_${r.status}`, status: r.status, durationMs };
        }
        const data = await r.json();
        return { ok: true, data, error: null, status: r.status, durationMs };
    } catch (e) {
        const durationMs = Date.now() - t0;
        if (externalSignal?.aborted) {
            console.log(`📷 Scraper aborted (photo already found) — ${endpoint} (${JSON.stringify(body)})`);
            return { ok: false, data: null, error: 'aborted_photo_found', status: null, durationMs };
        }
        const err = e.name === 'AbortError' ? 'timeout' : e.message;
        console.log(`📷 Scraper error: ${err} (${JSON.stringify(body)})`);
        return { ok: false, data: null, error: err, status: null, durationMs };
    } finally {
        clearTimeout(timer);
        if (onExternalAbort) externalSignal.removeEventListener('abort', onExternalAbort);
    }
}

/**
 * Busca foto de perfil via WhatsApp Data Scraper.
 * @param {string} phoneDigits - Número sem formatação (ex: "5511999999999")
 * @returns {Promise<{ pictureUrl: string|null, name: string|null, about: string|null, durationMs: number, error: string|null }>}
 */
async function fetchProfileFromScraper(phoneDigits, opts) {
    const empty = { pictureUrl: null, name: null, about: null, durationMs: 0, error: null, attempted: false };
    const signal = opts?.signal || null;

    if (!getRapidApiKeyScraper()) {
        return { ...empty, error: 'no_key' };
    }

    if (_isScraperDisabled()) {
        return { ...empty, error: 'no_subscription' };
    }

    let phone = phoneDigits.replace(/\D/g, '');
    if (phone.length < 10 || phone.length > 15) {
        return { ...empty, error: 'invalid_phone' };
    }

    if (signal?.aborted) {
        return { ...empty, error: 'aborted_early', attempted: false };
    }

    if (!_sCbCanRequest()) {
        const remaining = Math.ceil((_scraperCB.openUntil - Date.now()) / 1000);
        console.log(`🔴 Scraper ${phone}: CB OPEN — skip (${remaining}s)`);
        return { ...empty, error: 'circuit_breaker_open' };
    }

    const result = await _scraperRequest('/profile', { number: phone }, signal);

    if (result.ok && result.data) {
        _sCbSuccess();
        const parsed = _parseScraperResponse(result.data);
        console.log(`📷 Scraper OK ${phone} ${result.durationMs}ms — exists=${parsed.exists} pic=${parsed.pictureUrl ? 'sim' : 'não'} name=${parsed.name || '—'}`);

        if (!parsed.pictureUrl && phone.startsWith('55') && !signal?.aborted) {
            const altPhone = _brAlternateFormat(phone);
            if (altPhone && _sCbCanRequest()) {
                console.log(`📷 Scraper BR format retry: ${phone} → ${altPhone}`);
                const altResult = await _scraperRequest('/profile', { number: altPhone }, signal);
                if (altResult.ok && altResult.data) {
                    _sCbSuccess();
                    const altParsed = _parseScraperResponse(altResult.data);
                    if (altParsed.pictureUrl) {
                        console.log(`📷 Scraper BR format fix found photo: ${altPhone}`);
                        return { ...altParsed, durationMs: result.durationMs + altResult.durationMs, error: null, attempted: true };
                    }
                }
            }
        }

        return { ...parsed, durationMs: result.durationMs, error: null, attempted: true };
    }

    if (result.error === 'aborted_photo_found' || result.error === 'aborted_early') {
        return { pictureUrl: null, name: null, about: null, durationMs: result.durationMs, error: result.error, attempted: false };
    }

    // 4xx client errors (except 429) mean the API IS responding — treat as CB success
    if (result.status >= 400 && result.status < 500 && result.status !== 429) {
        _sCbSuccess();
        return { pictureUrl: null, name: null, about: null, durationMs: result.durationMs, error: result.error || 'unknown', attempted: true };
    }

    if (!_isScraperRetryable(result)) {
        return { pictureUrl: null, name: null, about: null, durationMs: result.durationMs, error: result.error || 'unknown', attempted: true };
    }

    if (signal?.aborted) {
        return { pictureUrl: null, name: null, about: null, durationMs: result.durationMs, error: 'aborted_photo_found', attempted: false };
    }

    if (!_sCbCanRequest()) {
        _sCbFailure();
        return {
            pictureUrl: null,
            name: null,
            about: null,
            durationMs: result.durationMs,
            error: (result.error || 'unknown') + '+circuit_open',
            attempted: true
        };
    }

    const delay = 1500 + Math.floor(Math.random() * 1500) + (result.status === 429 ? 2000 : 0);
    console.log(`📷 Scraper retry for ${phone} (${result.error}) — wait ${delay}ms`);
    await new Promise((r) => setTimeout(r, delay));

    if (signal?.aborted) {
        return { pictureUrl: null, name: null, about: null, durationMs: result.durationMs, error: 'aborted_photo_found', attempted: false };
    }

    const retry = await _scraperRequest('/profile', { number: phone }, signal);
    retry.durationMs += result.durationMs;

    if (retry.ok && retry.data) {
        _sCbSuccess();
        const parsed = _parseScraperResponse(retry.data);
        console.log(`📷 Scraper retry OK ${phone} ${retry.durationMs}ms — pic=${parsed.pictureUrl ? 'sim' : 'não'}`);
        if (!parsed.pictureUrl && phone.startsWith('55') && !signal?.aborted) {
            const altPhone = _brAlternateFormat(phone);
            if (altPhone && _sCbCanRequest()) {
                const altResult = await _scraperRequest('/profile', { number: altPhone }, signal);
                if (altResult.ok && altResult.data) {
                    _sCbSuccess();
                    const altParsed = _parseScraperResponse(altResult.data);
                    if (altParsed.pictureUrl) {
                        return { ...altParsed, durationMs: retry.durationMs + altResult.durationMs, error: null, attempted: true };
                    }
                }
            }
        }
        return { ...parsed, durationMs: retry.durationMs, error: null, attempted: true };
    }

    _sCbFailure();
    return {
        pictureUrl: null,
        name: null,
        about: null,
        durationMs: retry.durationMs,
        error: retry.error || result.error || 'unknown',
        attempted: true
    };
}

/**
 * DEPRECATED — kept as a no-op for backwards compatibility.
 *
 * The whatsapp-data-scraper provider removed the dedicated `/profilePic`
 * endpoint (it now returns HTTP 404 "Endpoint does not exist"). Every call to
 * the old route would burn through the request timeout (~16s) and pollute the
 * Rapid quota / circuit breaker without any chance of success.
 *
 * `/profile` already returns the picture URL (and base64) when available, so
 * `fetchProfileFromScraper` is the single source of truth. This function
 * remains exported and returns `null` synchronously so the existing call sites
 * in routes/public.js keep compiling — they treat `null` as "no fallback
 * photo", which is exactly the behaviour we want.
 *
 * If the provider ever ships a real picture-only endpoint again, restore the
 * original implementation from git history (commit 8dba92f and earlier).
 */
async function fetchProfilePicFromScraper(_phoneDigits) {
    return null;
}

function _parseScraperResponse(raw) {
    const empty = { pictureUrl: null, name: null, about: null, exists: false };
    if (!raw || typeof raw !== 'object') return empty;

    const inner = raw.data || raw;
    if (!inner || typeof inner !== 'object') return empty;
    if (inner.numberExists === false) return empty;

    const pictureUrl = _extractPicUrl(inner);
    const name = _extractName(inner);
    const about = _extractAbout(inner);
    return { pictureUrl, name, about, exists: inner.numberExists !== false };
}

function _extractPicUrl(data) {
    if (!data || typeof data !== 'object') return null;
    const candidates = [
        data.picture,
        data.profilePic,
        data.profilePicUrl,
        data.profile_pic,
        data.urlImage,
        data.imgUrl,
        data.pictureUrl,
        data.photo,
        data.avatar
    ];
    for (const u of candidates) {
        if (u && typeof u === 'string' && u.startsWith('http')) return u;
    }
    if (data.result && typeof data.result === 'object') {
        return _extractPicUrl(data.result);
    }
    if (data.data && typeof data.data === 'object') {
        return _extractPicUrl(data.data);
    }
    return null;
}

function _extractName(data) {
    if (!data || typeof data !== 'object') return null;
    const candidates = [
        data.name,
        data.pushName,
        data.push_name,
        data.verifiedName,
        data.verified_name,
        data.profileName,
        data.displayName
    ];
    for (const n of candidates) {
        if (n && typeof n === 'string' && n.trim()) return n.trim();
    }
    if (data.result && typeof data.result === 'object') {
        return _extractName(data.result);
    }
    if (data.data && typeof data.data === 'object') {
        return _extractName(data.data);
    }
    return null;
}

function _extractAbout(data) {
    if (!data || typeof data !== 'object') return null;
    if (data.about && typeof data.about === 'string' && data.about.trim()) return data.about.trim();
    if (data.status && typeof data.status === 'object' && data.status.status && typeof data.status.status === 'string' && data.status.status.trim()) {
        return data.status.status.trim();
    }
    return null;
}

async function testScraperEndpoints(phoneDigits) {
    const phone = phoneDigits.replace(/\D/g, '');
    const results = {};

    for (const endpoint of ['/profile', '/profilePic', '/perfil']) {
        const r = await _scraperRequest(endpoint, { number: phone });
        results[endpoint] = {
            ok: r.ok,
            status: r.status,
            error: r.error,
            durationMs: r.durationMs,
            rawData: r.data,
            parsedPic: r.data ? _extractPicUrl(r.data) : null,
            parsedName: r.data ? _extractName(r.data) : null,
            rawKeys: r.data && typeof r.data === 'object' ? Object.keys(r.data) : null
        };
    }

    return results;
}

module.exports = {
    fetchProfileFromScraper,
    fetchProfilePicFromScraper,
    getScraperCBState,
    resetScraperCircuitBreaker,
    testScraperEndpoints,
    isScraperRetryable: _isScraperRetryable
};
