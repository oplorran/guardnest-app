/**
 * Localização via barricadas de produção.
 *
 * A IPinfo é a chamada: cidade e VPN saem do mesmo JSON. Se ela não responder,
 * a cidade tenta a IP Geolocation. Sem token, ou se as duas falharem, o
 * chamador segue no método antigo.
 */

const { logApiCall } = require('../lib/api-usage-log');

const DEFAULT_BASE = 'https://barricadacupula.online';
const TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 10 * 60 * 1000;

const ipinfoCache = new Map();

function baseUrl() {
    return (process.env.BARRICADA_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
}

function tokenFor(slug) {
    const slugKey = slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    // O painel exporta BARRICADA_<SLUG>_TOKEN. O exemplo do repo usa
    // BARRICADA_TOKEN_<SLUG>. Os dois nomes ligam a mesma barricada.
    const keys = ['BARRICADA_TOKEN_' + slugKey, 'BARRICADA_' + slugKey + '_TOKEN'];
    for (const key of keys) {
        const value = (process.env[key] || '').trim();
        if (value) return value;
    }
    return '';
}

function originHeader() {
    return (process.env.BARRICADA_ORIGIN || process.env.BARRICADA_WPP_ORIGIN || 'http://localhost:3001').trim();
}

function asBool(value) {
    return value === true || value === 'true' || value === 1 || value === '1';
}

function hasGeo(json) {
    return !!(json && (json.city || json.country || json.country_code || json.country_name));
}

async function callBarricade(slug, ip) {
    const token = tokenFor(slug);
    if (!token || !ip) return null;
    const url = `${baseUrl()}/api/barricada/${slug}?ip=${encodeURIComponent(ip)}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    const started = Date.now();
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${token}`,
                Origin: originHeader(),
                Accept: 'application/json'
            },
            signal: ac.signal
        });
        const json = await response.json().catch(() => null);
        const durationMs = Date.now() - started;
        if (!response.ok || !json || typeof json !== 'object') {
            logApiCall({ provider: 'barricada', operation: slug, ok: false, statusCode: response.status, durationMs, error: 'http_' + response.status });
            return null;
        }
        logApiCall({ provider: 'barricada', operation: slug, ok: true, statusCode: 200, durationMs });
        return json;
    } catch (e) {
        logApiCall({ provider: 'barricada', operation: slug, ok: false, durationMs: Date.now() - started, error: e && e.name === 'AbortError' ? 'timeout' : 'conexao' });
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchIpinfoRaw(ip) {
    const cached = ipinfoCache.get(ip);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.json;
    const json = await callBarricade('ipinfo/lookup', ip);
    if (json) ipinfoCache.set(ip, { json, ts: Date.now() });
    return json;
}

function toDetailed(json) {
    if (!hasGeo(json)) return null;
    const countryCode = json.country_code || (json.country && String(json.country).length === 2 ? json.country : null);
    return {
        country: json.country || json.country_name || null,
        country_code: countryCode,
        city: json.city || null,
        state: json.region || json.region_code || null,
        zip: json.postal_code || null,
        latitude: json.latitude != null && json.latitude !== '' ? json.latitude : null,
        longitude: json.longitude != null && json.longitude !== '' ? json.longitude : null,
        timezone: json.timezone || null,
        isp: json.isp || json.as_name || json.as_domain || null
    };
}

function toPrivacy(json) {
    if (!json || typeof json !== 'object') return null;
    const flags = ['is_vpn', 'is_proxy', 'is_tor', 'is_relay', 'is_hosting', 'is_mobile'];
    if (!flags.some((key) => json[key] != null && json[key] !== '')) return null;
    return {
        vpn: asBool(json.is_vpn),
        proxy: asBool(json.is_proxy),
        tor: asBool(json.is_tor),
        relay: asBool(json.is_relay),
        hosting: asBool(json.is_hosting),
        mobile: asBool(json.is_mobile),
        service: json.as_name || json.isp || ''
    };
}

async function fetchGeoBarricade(ip) {
    const ipinfo = await fetchIpinfoRaw(ip);
    const detailed = toDetailed(ipinfo);
    if (detailed) return detailed;
    return toDetailed(await callBarricade('ip-geolocation/lookup', ip));
}

async function fetchPrivacyBarricade(ip) {
    return toPrivacy(await fetchIpinfoRaw(ip));
}

function isGeoBarricadeEnabled() {
    return !!(tokenFor('ipinfo/lookup') || tokenFor('ip-geolocation/lookup'));
}

module.exports = { fetchGeoBarricade, fetchPrivacyBarricade, isGeoBarricadeEnabled };
