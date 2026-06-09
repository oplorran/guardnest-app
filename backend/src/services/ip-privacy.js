/**
 * IP Privacy / VPN detection via IPinfo.
 *
 * Two modes, auto-selected:
 *   - OFFLINE (.mmdb): instant local lookup, no per-request cost/limit. Requires
 *     IPINFO_MMDB_PATH (a file you provide) or the Enterprise download. PREFERRED
 *     when available.
 *   - API (IPINFO_TOKEN): the IPinfo Core/Plus/Max plans expose privacy detection
 *     via API only (no DB download). We call https://ipinfo.io/{ip} with a local
 *     cache. In cloaking the VPN check runs LAST (only over already-filtered
 *     traffic) and results are cached, so API call volume stays low.
 *
 * If neither is available, lookups return null and the VPN/datacenter cloaking
 * filters simply have no data (they are OFF by default, so fail-safe).
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const maxmind = require('maxmind');

const DEFAULT_PATH = path.resolve(__dirname, '../../data/ipinfo-privacy.mmdb');
const MMDB_PATH = (process.env.IPINFO_MMDB_PATH || DEFAULT_PATH).trim();
const TOKEN = (process.env.IPINFO_TOKEN || '').trim();
// Only attempt the programmatic .mmdb download when explicitly enabled (the
// consumer Core/Plus plans serve privacy via API, not this download URL — it
// returns 401). Set IPINFO_DOWNLOAD_DB=true only on an entitled/Enterprise token.
const DOWNLOAD_DB = (process.env.IPINFO_DOWNLOAD_DB || 'false').toLowerCase() === 'true';
const REFRESH_MS = 24 * 60 * 60 * 1000; // daily
const STALE_MS = 7 * 24 * 60 * 60 * 1000; // re-download if file older than 7d

let reader = null;       // maxmind Reader instance
let loading = false;
let initialized = false;

// ── API-mode response cache ──
const apiCache = new Map();
const API_CACHE_TTL = 24 * 60 * 60 * 1000; // 24h — privacy flags are stable; keeps
                                           // API usage to ~1 call per unique IP/day
const API_NEG_TTL = 30 * 60 * 1000;        // shorter TTL when the call failed

function asBool(v) {
    return v === true || v === 'true' || v === 1 || v === '1';
}

function cleanIP(ip) {
    if (!ip) return null;
    if (ip.startsWith('::ffff:')) return ip.substring(7);
    return ip;
}

async function openReader() {
    try {
        if (!fs.existsSync(MMDB_PATH)) return false;
        reader = await maxmind.open(MMDB_PATH);
        console.log('🛡️ IPinfo privacy DB loaded:', MMDB_PATH);
        return true;
    } catch (e) {
        console.warn('⚠️ IPinfo privacy DB open failed:', e.message);
        reader = null;
        return false;
    }
}

function downloadDb() {
    return new Promise((resolve) => {
        if (!TOKEN) return resolve(false);
        try {
            fs.mkdirSync(path.dirname(MMDB_PATH), { recursive: true });
        } catch {}
        const tmp = MMDB_PATH + '.tmp';
        const url = `https://ipinfo.io/data/privacy.mmdb?token=${encodeURIComponent(TOKEN)}`;
        const file = fs.createWriteStream(tmp);
        https.get(url, (res) => {
            if (res.statusCode !== 200) {
                console.warn('⚠️ IPinfo DB download HTTP', res.statusCode);
                res.resume();
                file.close(() => { try { fs.unlinkSync(tmp); } catch {} resolve(false); });
                return;
            }
            res.pipe(file);
            file.on('finish', () => file.close(() => {
                try {
                    fs.renameSync(tmp, MMDB_PATH);
                    console.log('🛡️ IPinfo privacy DB downloaded');
                    resolve(true);
                } catch (e) {
                    console.warn('⚠️ IPinfo DB rename failed:', e.message);
                    resolve(false);
                }
            }));
        }).on('error', (e) => {
            console.warn('⚠️ IPinfo DB download error:', e.message);
            file.close(() => { try { fs.unlinkSync(tmp); } catch {} resolve(false); });
        });
    });
}

function fileIsStale() {
    try {
        const st = fs.statSync(MMDB_PATH);
        return Date.now() - st.mtimeMs > STALE_MS;
    } catch {
        return true; // missing = stale
    }
}

async function ensureLoaded() {
    if (loading) return;
    loading = true;
    try {
        // Download only when explicitly enabled (entitled token).
        if (DOWNLOAD_DB && TOKEN && fileIsStale()) {
            await downloadDb();
        }
        await openReader();
    } finally {
        loading = false;
    }
}

// Kick off offline-DB load in the background; refresh daily. Never blocks
// startup. No-op for API-only mode (no local file, no download enabled).
function init() {
    if (initialized) return;
    initialized = true;
    const hasFile = fs.existsSync(MMDB_PATH);
    if (!hasFile && !DOWNLOAD_DB) return; // API-only (or nothing) — nothing to load
    ensureLoaded();
    if (DOWNLOAD_DB) {
        const t = setInterval(ensureLoaded, REFRESH_MS);
        t.unref?.();
    }
}

/**
 * @returns {{vpn:boolean, proxy:boolean, tor:boolean, relay:boolean, hosting:boolean, service:string}|null}
 */
function lookupPrivacy(ip) {
    if (!reader) return null;
    const ipc = cleanIP(ip);
    if (!ipc) return null;
    try {
        const rec = reader.get(ipc);
        if (!rec) return { vpn: false, proxy: false, tor: false, relay: false, hosting: false, service: '' };
        return {
            vpn: asBool(rec.vpn),
            proxy: asBool(rec.proxy),
            tor: asBool(rec.tor),
            relay: asBool(rec.relay),
            hosting: asBool(rec.hosting),
            service: rec.service || ''
        };
    } catch (e) {
        return null;
    }
}

// ── API mode (IPinfo Core/Plus/Max via api.ipinfo.io/lookup) ──
// Response schema: { anonymous:{is_vpn,is_proxy,is_tor,is_relay}, is_hosting,
//                    is_mobile, ... }
function normalizeApi(json) {
    const a = (json && json.anonymous) || {};
    return {
        vpn: asBool(a.is_vpn),
        proxy: asBool(a.is_proxy),
        tor: asBool(a.is_tor),
        relay: asBool(a.is_relay),
        hosting: asBool(json && json.is_hosting),
        mobile: asBool(json && json.is_mobile),
        service: ''
    };
}

async function lookupViaApi(ip) {
    if (!TOKEN || typeof fetch !== 'function') return null;
    const ipc = cleanIP(ip);
    if (!ipc) return null;

    const cached = apiCache.get(ipc);
    if (cached && Date.now() < cached.exp) return cached.data;

    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const r = await fetch(`https://api.ipinfo.io/lookup/${encodeURIComponent(ipc)}?token=${encodeURIComponent(TOKEN)}`, {
            signal: ctrl.signal,
            headers: { 'Accept': 'application/json' }
        });
        clearTimeout(t);
        if (!r.ok) {
            apiCache.set(ipc, { data: null, exp: Date.now() + API_NEG_TTL });
            return null;
        }
        const json = await r.json();
        const data = json && json.anonymous ? normalizeApi(json) : null;
        apiCache.set(ipc, { data, exp: Date.now() + (data ? API_CACHE_TTL : API_NEG_TTL) });
        if (apiCache.size > 5000) {
            const now = Date.now();
            for (const [k, v] of apiCache) { if (now >= v.exp) apiCache.delete(k); }
        }
        return data;
    } catch (e) {
        apiCache.set(ipc, { data: null, exp: Date.now() + API_NEG_TTL });
        return null;
    }
}

/**
 * Preferred entry point. Uses the offline DB when loaded, otherwise the API.
 * @returns {Promise<{vpn,proxy,tor,relay,hosting,service}|null>}
 */
async function lookupPrivacyAsync(ip) {
    const local = lookupPrivacy(ip);
    if (local) return local;
    return lookupViaApi(ip);
}

function isReady() {
    return Boolean(reader);
}

// True when ANY source (offline DB or API token) is available.
function isConfigured() {
    return Boolean(reader) || Boolean(TOKEN);
}

module.exports = { init, lookupPrivacy, lookupPrivacyAsync, isReady, isConfigured };
