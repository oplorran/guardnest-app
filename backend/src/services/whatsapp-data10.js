/**
 * WhatsApp Data (RapidAPI `whatsapp-data10.p.rapidapi.com`, ConvAPI).
 * Foto em GET /picture e nome em GET /name.
 * Chave da conta nova: RAPIDAPI_KEY_WADATA10. Cai para RAPIDAPI_KEY_WA33,
 * que é a mesma aplicação RapidAPI. Desliga com WADATA10_OFF=1.
 */
const { consumeRapid } = require('../lib/rapid-budget');

const TIMEOUT_MS = parseInt(process.env.WADATA10_TIMEOUT_MS || '12000', 10);

function getData10Host() {
    return (process.env.RAPIDAPI_HOST_WADATA10 || 'whatsapp-data10.p.rapidapi.com').trim();
}

function getData10Key() {
    return (process.env.RAPIDAPI_KEY_WADATA10 || process.env.RAPIDAPI_KEY_WA33 || '').trim();
}

function isData10Enabled() {
    return !!getData10Key() && process.env.WADATA10_OFF !== '1';
}

function parsePicture(body) {
    if (!body || body.success !== true) return null;
    const url = body.pictureUrl || body.url || null;
    return (typeof url === 'string' && url.startsWith('http')) ? url : null;
}

function parseName(body) {
    const name = body && typeof body.name === 'string' ? body.name.trim() : '';
    return name || null;
}

async function _get(pathAndQuery) {
    if (!consumeRapid('wa')) return { ok: false, status: null, json: null, error: 'budget' };
    const host = getData10Host();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
        const r = await fetch(`https://${host}${pathAndQuery}`, {
            method: 'GET',
            headers: { 'x-rapidapi-key': getData10Key(), 'x-rapidapi-host': host },
            signal: ac.signal
        });
        const json = await r.json().catch(() => null);
        return { ok: r.ok, status: r.status, json, error: r.ok ? null : 'http_' + r.status };
    } catch (e) {
        return { ok: false, status: null, json: null, error: e && e.name === 'AbortError' ? 'timeout' : String(e && e.message || e) };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Uma foto (e, se vier, o nome) por número. Sem retry: resposta vazia não
 * dispara outra chamada paga.
 */
async function fetchProfileFromData10(phoneDigits) {
    const phone = String(phoneDigits || '').replace(/\D/g, '');
    const out = { pictureUrl: null, name: null, attempted: false, error: null, durationMs: 0 };
    if (!isData10Enabled()) { out.error = 'disabled'; return out; }
    if (phone.length < 8) { out.error = 'invalid_phone'; return out; }

    out.attempted = true;
    const t0 = Date.now();
    const q = 'phoneNumber=' + encodeURIComponent(phone);
    const [pic, name] = await Promise.all([
        _get('/picture?' + q + '&return=url&cache=true'),
        _get('/name?' + q)
    ]);
    out.durationMs = Date.now() - t0;
    out.pictureUrl = parsePicture(pic.json);
    out.name = parseName(name.json);
    if (!out.pictureUrl) out.error = pic.error || 'no_picture';
    return out;
}

module.exports = { fetchProfileFromData10, isData10Enabled, parsePicture, parseName };
