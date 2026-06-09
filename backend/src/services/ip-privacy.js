/**
 * IP Privacy / VPN detection via IPinfo offline database (.mmdb).
 *
 * Why offline: the cloaking decision runs on every funnel request and must be
 * sub-millisecond. A local mmdb lookup is instant and has no per-request cost or
 * rate limit (unlike ip-api free, whose `proxy` flag also wrongly tags mobile
 * carriers). IPinfo's Privacy Detection DB is accurate and does NOT flag legit
 * mobile/CGNAT as VPN.
 *
 * The database file is obtained one of two ways:
 *   1) IPINFO_MMDB_PATH points to a file you provide (committed/volume-mounted).
 *   2) IPINFO_TOKEN is set → we download it to ./data/ipinfo-privacy.mmdb on
 *      startup (non-blocking) and refresh once a day.
 *
 * If neither is available, lookupPrivacy() returns null and the VPN/datacenter
 * cloaking filters simply have no data (they are OFF by default, so fail-safe).
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const maxmind = require('maxmind');

const DEFAULT_PATH = path.resolve(__dirname, '../../data/ipinfo-privacy.mmdb');
const MMDB_PATH = (process.env.IPINFO_MMDB_PATH || DEFAULT_PATH).trim();
const TOKEN = (process.env.IPINFO_TOKEN || '').trim();
const REFRESH_MS = 24 * 60 * 60 * 1000; // daily
const STALE_MS = 7 * 24 * 60 * 60 * 1000; // re-download if file older than 7d

let reader = null;       // maxmind Reader instance
let loading = false;
let initialized = false;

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
        // Download if we have a token and the file is missing/stale.
        if (TOKEN && fileIsStale()) {
            await downloadDb();
        }
        await openReader();
    } finally {
        loading = false;
    }
}

// Kick off load in the background; refresh daily. Never blocks startup.
function init() {
    if (initialized) return;
    initialized = true;
    if (!TOKEN && !fs.existsSync(MMDB_PATH)) {
        // Nothing configured — silently no-op.
        return;
    }
    ensureLoaded();
    const t = setInterval(ensureLoaded, REFRESH_MS);
    t.unref?.();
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

function isReady() {
    return Boolean(reader);
}

module.exports = { init, lookupPrivacy, isReady };
