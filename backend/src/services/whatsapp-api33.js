/**
 * WhatsApp API (RapidAPI `whatsapp-api33.p.rapidapi.com`, wangsicong007).
 * Fonte de foto de perfil via `GET /getAvatarByNumber?number=`.
 * Chave: RAPIDAPI_KEY_WA33 (conta nova). Desliga com WA33_OFF=1.
 *
 * A API devolve HTTP 200 mesmo quando falha (errCode 503 / 429 / rate_limited),
 * e a RapidAPI cobra resposta 200. Por isso não há retry aqui.
 */
const { consumeRapid } = require('../lib/rapid-budget');

const TIMEOUT_MS = parseInt(process.env.WA33_TIMEOUT_MS || '8000', 10);

function getWa33Host() {
    return (process.env.RAPIDAPI_HOST_WA33 || 'whatsapp-api33.p.rapidapi.com').trim();
}

function getWa33Key() {
    return (process.env.RAPIDAPI_KEY_WA33 || '').trim();
}

function isWa33Enabled() {
    return !!getWa33Key() && process.env.WA33_OFF !== '1';
}

function parseAvatar(body) {
    const d = body && body.data;
    if (!d || typeof d !== 'object') return { pictureUrl: null, error: 'bad_body' };
    if (d.hasAvatar === true && typeof d.url === 'string' && d.url.startsWith('http')) {
        return { pictureUrl: d.url, error: null };
    }
    if (d.hasAvatar === false) return { pictureUrl: null, error: d.errCode ? 'no_avatar_' + d.errCode : 'no_avatar' };
    return { pictureUrl: null, error: d.errCode ? 'err_' + d.errCode : 'unknown' };
}

async function fetchAvatarFromApi33(phoneDigits, opts) {
    const signal = opts && opts.signal;
    const out = { pictureUrl: null, attempted: false, error: null, durationMs: 0 };
    if (!isWa33Enabled()) { out.error = 'disabled'; return out; }
    const phone = String(phoneDigits || '').replace(/\D/g, '');
    if (phone.length < 8) { out.error = 'invalid_phone'; return out; }
    if (signal && signal.aborted) { out.error = 'aborted_early'; return out; }
    if (!consumeRapid('wa')) { out.error = 'budget'; return out; }

    out.attempted = true;
    const host = getWa33Host();
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    const onAbort = signal ? () => ac.abort() : null;
    if (onAbort) signal.addEventListener('abort', onAbort, { once: true });
    try {
        const r = await fetch(`https://${host}/getAvatarByNumber?number=${encodeURIComponent(phone)}`, {
            method: 'GET',
            headers: { 'x-rapidapi-key': getWa33Key(), 'x-rapidapi-host': host },
            signal: ac.signal
        });
        out.durationMs = Date.now() - t0;
        if (!r.ok) {
            out.error = 'http_' + r.status;
            return out;
        }
        const parsed = parseAvatar(await r.json());
        out.pictureUrl = parsed.pictureUrl;
        out.error = parsed.error;
        return out;
    } catch (e) {
        out.durationMs = Date.now() - t0;
        out.error = (signal && signal.aborted) ? 'aborted_photo_found'
            : (e && e.name === 'AbortError') ? 'timeout' : String(e && e.message || e);
        return out;
    } finally {
        clearTimeout(timer);
        if (onAbort) signal.removeEventListener('abort', onAbort);
    }
}

module.exports = { fetchAvatarFromApi33, isWa33Enabled, parseAvatar };
