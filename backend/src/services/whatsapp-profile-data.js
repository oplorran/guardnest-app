/**
 * WhatsApp Profile Data (RapidAPI `whatsapp-profile-data1.p.rapidapi.com`, finestoreuk).
 * Reserva de foto: POST /WhatsappProfilePhotoWithToken.
 * Chave: RAPIDAPI_KEY_PROFILEDATA. Cai para a chave da conta nova
 * (RAPIDAPI_KEY_WADATA10 / RAPIDAPI_KEY_WA33). Desliga com PROFILEDATA_OFF=1.
 */
const { consumeRapid } = require('../lib/rapid-budget');

const TIMEOUT_MS = parseInt(process.env.PROFILEDATA_TIMEOUT_MS || '12000', 10);

function getProfileDataHost() {
    return (process.env.RAPIDAPI_HOST_PROFILEDATA || 'whatsapp-profile-data1.p.rapidapi.com').trim();
}

function getProfileDataKey() {
    return (process.env.RAPIDAPI_KEY_PROFILEDATA || process.env.RAPIDAPI_KEY_WADATA10 || process.env.RAPIDAPI_KEY_WA33 || '').trim();
}

function isProfileDataEnabled() {
    return !!getProfileDataKey() && process.env.PROFILEDATA_OFF !== '1';
}

function parseProfilePhoto(body) {
    if (!body || body.status !== 'success') return null;
    const url = body.url || body.pictureUrl || null;
    return (typeof url === 'string' && url.startsWith('http')) ? url : null;
}

async function fetchPhotoFromProfileData(phoneDigits) {
    const phone = String(phoneDigits || '').replace(/\D/g, '');
    const out = { pictureUrl: null, attempted: false, error: null, durationMs: 0 };
    if (!isProfileDataEnabled()) { out.error = 'disabled'; return out; }
    if (phone.length < 8) { out.error = 'invalid_phone'; return out; }
    if (!consumeRapid('wa')) { out.error = 'budget'; return out; }

    out.attempted = true;
    const host = getProfileDataHost();
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
        const r = await fetch(`https://${host}/WhatsappProfilePhotoWithToken`, {
            method: 'POST',
            headers: {
                'x-rapidapi-key': getProfileDataKey(),
                'x-rapidapi-host': host,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ phone_number: phone }),
            signal: ac.signal
        });
        out.durationMs = Date.now() - t0;
        if (!r.ok) { out.error = 'http_' + r.status; return out; }
        out.pictureUrl = parseProfilePhoto(await r.json());
        if (!out.pictureUrl) out.error = 'no_picture';
        return out;
    } catch (e) {
        out.durationMs = Date.now() - t0;
        out.error = e && e.name === 'AbortError' ? 'timeout' : String(e && e.message || e);
        return out;
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { fetchPhotoFromProfileData, isProfileDataEnabled, parseProfilePhoto };
