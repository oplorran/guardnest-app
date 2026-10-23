/**
 * IP Geolocation service
 * - getCountryFromIP: lightweight lookup via ip-api.com (free, used for lead capture)
 * - getDetailedGeoFromIP: rich lookup via RapidAPI IP Geolocation36 (paid, used for CTA personalization)
 *   API: ip-geo-geolocation36.p.rapidapi.com  /lookup/{ip}
 */
const http = require('http');
const https = require('https');
const { logApiCall } = require('../lib/api-usage-log');
const { fetchGeoBarricade, fetchPrivacyBarricade } = require('./geo-barricade');
const { consumeRapid } = require('../lib/rapid-budget');

// Local offline GeoIP (MaxMind GeoLite shipped with geoip-lite). Sync, <1ms, no
// rate limits, no external call — used as the PRIMARY country source for cloaking
// so Brazilian IPs are never missed because ip-api.com rate-limited/timed out.
let geoipLite = null;
try { geoipLite = require('geoip-lite'); } catch (e) { geoipLite = null; }

// IPinfo offline privacy/VPN database (optional). Loaded lazily by ip-privacy.
let ipPrivacy = null;
try { ipPrivacy = require('./ip-privacy'); } catch (e) { ipPrivacy = null; }

const geoCache = new (require('../lib/bounded-map').BoundedMap)(5000);
const GEO_CACHE_TTL = 1800000; // 30 min

function cleanIPAddress(ip) {
    if (!ip) return null;
    if (ip.startsWith('::ffff:')) return ip.substring(7);
    return ip;
}

/**
 * Fast, offline country lookup (ISO 2-letter code, uppercase) via geoip-lite.
 * Returns null if the package is unavailable or the IP is private/unknown.
 */
function getCountryLocal(ip) {
    if (!geoipLite) return null;
    const cleanIP = cleanIPAddress(ip);
    if (isPrivateIP(cleanIP)) return null;
    try {
        const g = geoipLite.lookup(cleanIP);
        return g && g.country ? String(g.country).toUpperCase() : null;
    } catch (e) {
        return null;
    }
}

/** Offline country/region/city via geoip-lite (IPv4 e IPv6). Null se desconhecido. */
function getGeoLocal(ip) {
    if (!geoipLite) return null;
    const cleanIP = cleanIPAddress(ip);
    if (isPrivateIP(cleanIP)) return null;
    try {
        const g = geoipLite.lookup(cleanIP);
        if (!g || !g.country) return null;
        return { country_code: String(g.country).toUpperCase(), state: g.region || null, city: g.city || null };
    } catch (e) {
        return null;
    }
}

function isPrivateIP(ip) {
    return !ip || ip === '::1' || ip.startsWith('127.') || ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.16.');
}

async function getCountryFromIP(ip) {
    return new Promise((resolve) => {
        try {
            if (isPrivateIP(ip)) {
                return resolve({ country: null, country_code: null, city: null });
            }
            const cleanIP = cleanIPAddress(ip);
            const url = `http://ip-api.com/json/${cleanIP}?fields=status,country,countryCode,city,regionName`;
            
            http.get(url, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (json.status === 'success') {
                            resolve({
                                country: json.country || null,
                                country_code: json.countryCode || null,
                                city: json.city || null,
                                state: json.regionName || null
                            });
                        } else {
                            resolve({ country: null, country_code: null, city: null, state: null });
                        }
                    } catch (e) {
                        resolve({ country: null, country_code: null, city: null, state: null });
                    }
                });
            }).on('error', () => {
                resolve({ country: null, country_code: null, city: null, state: null });
            });
        } catch (e) {
            resolve({ country: null, country_code: null, city: null, state: null });
        }
    });
}

// Cache for VPN/Proxy detection (separate from geo cache to avoid repeated API calls)
const vpnCache = new Map();
const VPN_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

/**
 * Check if IP is VPN/Proxy/Datacenter
 * Uses ip-api.com (reliable, has proxy/hosting detection)
 * @returns { proxy: boolean, hosting: boolean, mobile: boolean, isp: string, org: string, source: string }
 */
async function checkVPNProxy(ip) {
    const cleanIP = cleanIPAddress(ip);
    if (isPrivateIP(cleanIP)) {
        return { proxy: false, hosting: false, mobile: false, isp: null, org: null, source: 'private' };
    }
    
    // Check cache first
    const cached = vpnCache.get(cleanIP);
    if (cached && Date.now() - cached.ts < VPN_CACHE_TTL) {
        return cached.data;
    }

    const barricadePrivacy = await fetchPrivacyBarricade(cleanIP);
    if (barricadePrivacy) {
        const result = {
            proxy: barricadePrivacy.proxy || barricadePrivacy.vpn || barricadePrivacy.tor,
            hosting: barricadePrivacy.hosting,
            mobile: barricadePrivacy.mobile,
            relay: barricadePrivacy.relay,
            isp: barricadePrivacy.service || null,
            org: barricadePrivacy.service || null,
            source: 'barricade'
        };
        vpnCache.set(cleanIP, { data: result, ts: Date.now() });
        cleanupVpnCache();
        return result;
    }

    // PRIMARY: IPinfo (offline DB if loaded, else API). Accurate, does not
    // mis-tag mobile carriers. `relay` (Apple Private Relay) is reported but is
    // NOT a proxy for blocking purposes — the caller decides.
    if (ipPrivacy && ipPrivacy.isConfigured()) {
        const p = await ipPrivacy.lookupPrivacyAsync(cleanIP);
        if (p) {
            const result = {
                proxy: p.proxy || p.vpn || p.tor, // VPN/proxy/tor are "anonymizing"
                hosting: p.hosting,
                mobile: false,
                relay: p.relay,
                isp: p.service || null,
                org: p.service || null,
                source: 'ipinfo'
            };
            vpnCache.set(cleanIP, { data: result, ts: Date.now() });
            cleanupVpnCache();
            return result;
        }
    }

    // FALLBACK: ip-api.com (reliable and has proxy/hosting detection)
    try {
        const result = await checkVPNProxyFree(cleanIP);
        result.source = 'ip-api';
        vpnCache.set(cleanIP, { data: result, ts: Date.now() });
        cleanupVpnCache();
        return result;
    } catch (e) {
        return { proxy: false, hosting: false, mobile: false, isp: null, org: null, source: 'error' };
    }
}

function cleanupVpnCache() {
    if (vpnCache.size > 2000) {
        const now = Date.now();
        for (const [k, v] of vpnCache) {
            if (now - v.ts > VPN_CACHE_TTL) vpnCache.delete(k);
        }
    }
}

/**
 * Check VPN/Proxy using ip-api.com
 */
function checkVPNProxyFree(ip) {
    return new Promise((resolve) => {
        const url = `http://ip-api.com/json/${ip}?fields=status,proxy,hosting,mobile,isp,org`;
        
        http.get(url, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (json.status === 'success') {
                        resolve({
                            proxy: json.proxy === true,
                            hosting: json.hosting === true,
                            mobile: json.mobile === true,
                            isp: json.isp || null,
                            org: json.org || null
                        });
                    } else {
                        resolve({ proxy: false, hosting: false, mobile: false, isp: null, org: null });
                    }
                } catch (e) {
                    resolve({ proxy: false, hosting: false, mobile: false, isp: null, org: null });
                }
            });
        }).on('error', () => {
            resolve({ proxy: false, hosting: false, mobile: false, isp: null, org: null });
        });
    });
}

// Detailed geo via IPinfo (api.ipinfo.io/lookup) — same source as VPN detection.
// Returns the rich shape used for CTA personalization, or null.
async function getDetailedViaIpinfo(cleanIP, token) {
    if (!token || typeof fetch !== 'function') return null;
    const t0 = Date.now();
    try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 2500);
        const r = await fetch(`https://api.ipinfo.io/lookup/${encodeURIComponent(cleanIP)}?token=${encodeURIComponent(token)}`, {
            signal: ctrl.signal,
            headers: { 'Accept': 'application/json' }
        });
        clearTimeout(t);
        if (!r.ok) {
            logApiCall({ provider: 'geo', operation: 'ipinfo', ok: false, statusCode: r.status, durationMs: Date.now() - t0, error: `http_${r.status}` });
            return null;
        }
        const j = await r.json();
        const g = j.geo || j;
        const countryCode = g.country_code || (g.country && String(g.country).length === 2 ? g.country : null);
        const city = g.city || null;
        if (!city && !countryCode) {
            logApiCall({ provider: 'geo', operation: 'ipinfo', ok: false, statusCode: 200, durationMs: Date.now() - t0, error: 'no_geo' });
            return null;
        }
        logApiCall({ provider: 'geo', operation: 'ipinfo', ok: true, statusCode: 200, durationMs: Date.now() - t0 });
        return {
            country: g.country || null,
            country_code: countryCode,
            city: city,
            state: g.region || g.region_code || null,
            zip: g.postal_code || g.postal || j.postal || j.postal_code || null,
            latitude: (g.latitude != null) ? g.latitude : null,
            longitude: (g.longitude != null) ? g.longitude : null,
            timezone: g.timezone || null,
            isp: (j.as && (j.as.name || j.as.domain)) || null
        };
    } catch (e) {
        logApiCall({ provider: 'geo', operation: 'ipinfo', ok: false, durationMs: Date.now() - t0, error: e && (e.name === 'AbortError' ? 'timeout' : e.message) });
        return null;
    }
}

async function getDetailedGeoFromIP(ip) {
    const cleanIP = cleanIPAddress(ip);
    if (isPrivateIP(cleanIP)) return null;

    const cacheKey = cleanIP;
    const cached = geoCache.get(cacheKey);
    if (cached && (Date.now() - cached.ts < GEO_CACHE_TTL)) return cached.data;

    const viaBarricade = await fetchGeoBarricade(cleanIP);
    if (viaBarricade) {
        geoCache.set(cacheKey, { data: viaBarricade, ts: Date.now() });
        return viaBarricade;
    }

    // PREFERRED: IPinfo (accurate city/region, single source we already pay for).
    // Replaces the dead "geolocation36" RapidAPI.
    const ipinfoToken = (process.env.IPINFO_TOKEN || '').trim();
    if (ipinfoToken) {
        const viaIpinfo = await getDetailedViaIpinfo(cleanIP, ipinfoToken);
        if (viaIpinfo) {
            geoCache.set(cacheKey, { data: viaIpinfo, ts: Date.now() });
            return viaIpinfo;
        }
    }

    // IPinfo falhou. Cidade/país offline, sem chamada paga. O CEP fica de fora.
    const local = getGeoLocal(cleanIP);
    if (local) return local;

    const rapidApiKey = process.env.RAPIDAPI_KEY;
    if (!rapidApiKey) {
        console.log('Geolocation: RAPIDAPI_KEY not set, falling back to ip-api');
        const basic = await getCountryFromIP(ip);
        return basic.city ? { ...basic, latitude: null, longitude: null } : null;
    }

    return new Promise((resolve) => {
        const t0 = Date.now();
        try {
            const options = {
                method: 'GET',
                hostname: 'ip-geo-geolocation36.p.rapidapi.com',
                port: null,
                path: `/lookup?ip=${cleanIP}`,
                headers: {
                    'x-rapidapi-key': rapidApiKey,
                    'x-rapidapi-host': 'ip-geo-geolocation36.p.rapidapi.com',
                    'content-type': 'application/json'
                }
            };

            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (json.error || json.message) {
                            console.log('Geolocation36 API error:', json.error || json.message);
                            logApiCall({ provider: 'geo', operation: 'geolocation36', ok: false, statusCode: res.statusCode, durationMs: Date.now() - t0, error: String(json.error || json.message).slice(0, 120) });
                            resolve(null);
                            return;
                        }
                        logApiCall({ provider: 'geo', operation: 'geolocation36', ok: true, statusCode: res.statusCode, durationMs: Date.now() - t0 });
                        const result = {
                            country: json.country || json.country_name || null,
                            country_code: json.country_code || json.countryCode || null,
                            city: json.city || null,
                            state: json.region || json.regionName || json.state || null,
                            latitude: json.latitude || json.lat || null,
                            longitude: json.longitude || json.lon || null,
                            timezone: json.timezone || json.time_zone || null,
                            isp: json.isp || json.org || null
                        };
                        geoCache.set(cacheKey, { data: result, ts: Date.now() });
                        resolve(result);
                    } catch (e) {
                        console.log('Geolocation36 parse error:', e.message);
                        logApiCall({ provider: 'geo', operation: 'geolocation36', ok: false, statusCode: res.statusCode, durationMs: Date.now() - t0, error: 'parse_error' });
                        resolve(null);
                    }
                });
            });

            req.on('error', (e) => {
                console.log('Geolocation36 request error:', e.message);
                logApiCall({ provider: 'geo', operation: 'geolocation36', ok: false, durationMs: Date.now() - t0, error: e && e.message });
                resolve(null);
            });

            req.setTimeout(5000, () => { req.destroy(); logApiCall({ provider: 'geo', operation: 'geolocation36', ok: false, durationMs: Date.now() - t0, error: 'timeout' }); resolve(null); });
            req.end();
        } catch (e) {
            console.log('Geolocation36 error:', e.message);
            resolve(null);
        }
    });
}

function generateSuspiciousLocations(city, state, lang) {
    if (!city) return [];

    const hotelPrefixes = {
        en: ['Grand', 'Royal', 'Sunset', 'Paradise', 'Golden', 'Silver', 'Blue', 'Crystal', 'Imperial', 'Crown'],
        es: ['Gran', 'Real', 'Sol', 'Paraíso', 'Dorado', 'Plaza', 'Jardín', 'Imperial', 'Corona', 'Vista'],
        pt: ['Grand', 'Real', 'Sol', 'Paraíso', 'Dourado', 'Plaza', 'Jardim', 'Imperial', 'Coroa', 'Vista'],
        fr: ['Grand', 'Royal', 'Soleil', 'Paradis', 'Doré', 'Plaza', 'Jardin', 'Impérial', 'Couronne', 'Vista'],
        it: ['Grand', 'Reale', 'Sole', 'Paradiso', 'Dorato', 'Plaza', 'Giardino', 'Imperiale', 'Corona', 'Vista'],
        de: ['Grand', 'Royal', 'Sonnen', 'Paradies', 'Gold', 'Plaza', 'Garten', 'Imperial', 'Krone', 'Vista']
    };
    const hotelSuffixes = {
        en: ['Hotel', 'Inn', 'Suites', 'Lodge', 'Resort', 'Plaza Hotel', 'Boutique Hotel'],
        es: ['Hotel', 'Posada', 'Suites', 'Hotel Boutique', 'Resort', 'Hospedaje'],
        pt: ['Hotel', 'Pousada', 'Suítes', 'Hotel Boutique', 'Resort', 'Hospedagem'],
        fr: ['Hôtel', 'Auberge', 'Suites', 'Hôtel Boutique', 'Resort', 'Hébergement'],
        it: ['Hotel', 'Albergo', 'Suites', 'Hotel Boutique', 'Resort', 'Locanda'],
        de: ['Hotel', 'Gasthof', 'Suites', 'Boutique-Hotel', 'Resort', 'Herberge']
    };
    const motelNames = {
        en: ['Motel', 'Motor Inn', 'Roadside Inn', 'Express Motel'],
        es: ['Motel', 'Auto Hotel', 'Hotel Express'],
        pt: ['Motel', 'Auto Hotel', 'Hotel Express'],
        fr: ['Motel', 'Motel Auto', 'Motel Express'],
        it: ['Motel', 'Auto Hotel', 'Hotel Express'],
        de: ['Motel', 'Autohotel', 'Express Motel']
    };
    const restaurantPrefixes = {
        en: ['The', 'Little', 'Old', 'Downtown', 'Harbor', 'River', 'Lake'],
        es: ['El', 'La', 'Don', 'Casa', 'Puerto', 'Río', 'Lago'],
        pt: ['O', 'A', 'Dom', 'Casa', 'Porto', 'Rio', 'Lago'],
        fr: ['Le', 'La', 'Chez', 'Vieux', 'Port', 'Rivière', 'Lac'],
        it: ['Il', 'La', 'Da', 'Vecchio', 'Porto', 'Fiume', 'Lago'],
        de: ['Zur', 'Zum', 'Alt', 'Zentrum', 'Hafen', 'Fluss', 'See']
    };
    const restaurantSuffixes = {
        en: ['Bistro', 'Grill', 'Kitchen', 'Tavern', 'Lounge', 'Bar & Grill'],
        es: ['Bistró', 'Parrilla', 'Cocina', 'Taberna', 'Lounge', 'Bar'],
        pt: ['Bistrô', 'Grill', 'Cozinha', 'Taberna', 'Lounge', 'Bar'],
        fr: ['Bistrot', 'Grill', 'Cuisine', 'Taverne', 'Lounge', 'Bar & Grill'],
        it: ['Bistrò', 'Grill', 'Cucina', 'Taverna', 'Lounge', 'Bar & Grill'],
        de: ['Bistro', 'Grill', 'Küche', 'Taverne', 'Lounge', 'Bar & Grill']
    };

    const l = lang || 'en';
    const hp = hotelPrefixes[l] || hotelPrefixes.en;
    const hs = hotelSuffixes[l] || hotelSuffixes.en;
    const mn = motelNames[l] || motelNames.en;
    const rp = restaurantPrefixes[l] || restaurantPrefixes.en;
    const rs = restaurantSuffixes[l] || restaurantSuffixes.en;

    const seed = city.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    const pick = (arr, offset) => arr[(seed + offset) % arr.length];

    const locations = [
        { type: 'hotel', name: `${pick(hp, 0)} ${city} ${pick(hs, 1)}`, visits: Math.floor((seed % 5) + 2), lastSeen: { en: 'Recurring activity', es: 'Actividad recurrente', pt: 'Atividade recorrente', fr: 'Activité récurrente', it: 'Attività ricorrente', de: 'Wiederkehrende Aktivität' }[l] },
        { type: 'motel', name: `${city} ${pick(mn, 2)}`, visits: Math.floor((seed % 3) + 1), lastSeen: { en: 'Seen this month', es: 'Visto este mes', pt: 'Visto este mês', fr: 'Vu ce mois-ci', it: 'Visto questo mese', de: 'Diesen Monat gesehen' }[l] },
        { type: 'hotel', name: `${pick(hp, 3)} ${pick(hs, 4)}`, visits: Math.floor((seed % 4) + 1), lastSeen: { en: 'Recurring pattern', es: 'Patrón recurrente', pt: 'Padrão recorrente', fr: 'Schéma récurrent', it: 'Schema ricorrente', de: 'Wiederkehrendes Muster' }[l] },
        { type: 'restaurant', name: `${pick(rp, 5)} ${pick(rs, 6)}`, visits: Math.floor((seed % 6) + 3), lastSeen: { en: 'Seen in recent weeks', es: 'Visto en las últimas semanas', pt: 'Visto nas últimas semanas', fr: 'Vu ces dernières semaines', it: 'Visto nelle ultime settimane', de: 'In den letzten Wochen gesehen' }[l] },
        { type: 'motel', name: `${pick(hp, 7)} ${pick(mn, 0)}`, visits: Math.floor((seed % 2) + 1), lastSeen: { en: 'Frequent visits', es: 'Visitas frecuentes', pt: 'Visitas frequentes', fr: 'Visites fréquentes', it: 'Visite frequenti', de: 'Häufige Besuche' }[l] },
        { type: 'restaurant', name: `${pick(rp, 1)} ${city} ${pick(rs, 2)}`, visits: Math.floor((seed % 7) + 2), lastSeen: { en: 'Seen recently', es: 'Visto recientemente', pt: 'Visto recentemente', fr: 'Vu récemment', it: 'Visto di recente', de: 'Kürzlich gesehen' }[l] },
    ];

    return locations;
}

module.exports = { getCountryFromIP, getCountryLocal, getGeoLocal, getDetailedGeoFromIP, generateSuspiciousLocations, checkVPNProxy };
