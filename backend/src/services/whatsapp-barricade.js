/**
 * Foto e nome de WhatsApp via a barricada de produção (WhatsApp Data +
 * WhatsApp Profile Data, resposta { pictureUrl, name }).
 *
 * O token fica em BARRICADA_BARRICADA_WPP_FOTO_1_TOKEN. Sem ele, o
 * /api/whatsapp-check segue nos provedores antigos.
 */

const DEFAULT_BASE = 'https://barricadacupula.online';
const TIMEOUT_MS = 20000;

function barricadeToken() {
    return (process.env.BARRICADA_BARRICADA_WPP_FOTO_1_TOKEN || '').trim();
}

function isWhatsappBarricadeEnabled() {
    return !!barricadeToken() && process.env.WHATSAPP_BARRICADE_OFF !== '1';
}

async function fetchWhatsappBarricade(phoneDigits) {
    const phone = String(phoneDigits || '').replace(/\D/g, '');
    const out = { pictureUrl: null, name: null, attempted: false, error: null, durationMs: 0 };
    if (!isWhatsappBarricadeEnabled()) {
        out.error = 'disabled';
        return out;
    }
    if (phone.length < 8) {
        out.error = 'invalid_phone';
        return out;
    }

    const base = (process.env.BARRICADA_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
    const endpoint = (process.env.BARRICADA_WPP_URL || `${base}/api/barricada/barricada-wpp-foto-1`).replace(/\/$/, '');
    const origin = (process.env.BARRICADA_WPP_ORIGIN || 'http://localhost:3001').trim();
    const url = `${endpoint}?phoneNumber=${encodeURIComponent(phone)}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    out.attempted = true;
    const t0 = Date.now();
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${barricadeToken()}`,
                Origin: origin,
                Accept: 'application/json'
            },
            signal: ac.signal
        });
        const json = await response.json().catch(() => null);
        out.durationMs = Date.now() - t0;
        if (!response.ok) {
            out.error = (json && json.erro) || ('http_' + response.status);
            return out;
        }
        const picture = json && typeof json.pictureUrl === 'string' ? json.pictureUrl.trim() : '';
        const name = json && typeof json.name === 'string' ? json.name.trim() : '';
        out.pictureUrl = picture.startsWith('http') ? picture : null;
        out.name = name || null;
        if (!out.pictureUrl) out.error = 'no_picture';
        return out;
    } catch (e) {
        out.durationMs = Date.now() - t0;
        out.error = e && e.name === 'AbortError' ? 'timeout' : 'timeout';
        return out;
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { fetchWhatsappBarricade, isWhatsappBarricadeEnabled };
