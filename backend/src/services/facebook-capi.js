/**
 * Facebook Conversions API (CAPI) service
 * Handles sending events to Facebook, CAPI catch-up for missing purchases,
 * and backfilling fbc/fbp data from raw_data.
 */

const crypto = require('crypto');
const pool = require('../database');
const { FB_PIXELS_BY_LANGUAGE, FB_API_VERSION, INSTA_PIXELS, TINDER_PIXELS, VIREON_PIXEL } = require('../config');
const { isCreditProduct } = require('../lib/credit-product');
const { hasPaidMetaSignal, inheritMetaAttribution, markCapiSkipped } = require('../lib/meta-attribution');
const { alreadyBoughtThisUpsell } = require('../lib/repeat-upsell');
const { productTier } = require('../lib/product-tier');

// Produtos do funil de Instagram (PerfectPay). O Purchase deles deve ir para o
// pixel dedicado GRAM SPY - 2026, nao o pixel geral por idioma.
// IMPORTANTE: precisa cobrir TODOS os idiomas, senao o Purchase do funil vai
// para o pixel errado e some da campanha (ex.: PT "Gram Espião" indo para o
// pixel EN geral). Mesma regra de isInstaProduct em routes/postbacks.js.
//   "gram detect" (EN) · "gram espião/espia" (PT/ES) · "gram espion" (FR)
const INSTA_PRODUCT_CODES = ['PPPBF590', 'PPPBF591', 'PPPBF592', 'PPPBF593', 'PPPBF594', 'PPPBF595', 'PPPBF596', 'PPPBF597',
    // "Gram Detect | 2027" (tráfego direto, domínio de gestor)
    'PPPBFG54', 'PPPBFG55', 'PPPBFG56', 'PPPBFG57', 'PPPBFG58', 'PPPBFG59', 'PPPBFG5A', 'PPPBFG5B',
    // "Gram Espía | 2027" (ES, domínio de gestor)
    'PPPBFIAM', 'PPPBFIAN', 'PPPBFIAO', 'PPPBFIAP', 'PPPBFIAQ', 'PPPBFIAR', 'PPPBFIAS', 'PPPBFIAT',
    // "Gram Espião | 2027" (PT, instatrack.online)
    'PPPBFLMI', 'PPPBFLMJ', 'PPPBFLMK', 'PPPBFLML', 'PPPBFLMM', 'PPPBFLMN', 'PPPBFLMO', 'PPPBFLMP'];
function isInstaProduct(productName, productCode) {
    if (isCreditProduct(productName, productCode)) return false;
    const name = (productName || '').toLowerCase();
    const code = (productCode || '').toUpperCase();
    return name.includes('gram detect') || name.includes('gram esp') || INSTA_PRODUCT_CODES.includes(code);
}

const TINDER_PRODUCT_CODES = String(process.env.TINDER_PRODUCT_CODES || '')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const VIREON_PLAN_CODES = new Set([
    'PPU38CQHQEA', 'PPU38CQHQEG', 'PPU38CQHH9E',
    'PPU38CQHQE6', 'PPU38CQHQE4', 'PPU38CQHQEL',
]);

function vireonCodes(productCode, raw) {
    const codes = [];
    if (productCode) codes.push(String(productCode).toUpperCase());
    try {
        const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (data) {
            for (const code of [data.produto && data.produto.codigo, data.product && data.product.code, data.plan && data.plan.code, data.code]) {
                if (code) codes.push(String(code).toUpperCase());
            }
        }
    } catch (e) { /* raw inválido */ }
    const extra = String(process.env.VIREON_PRODUCT_CODES || '')
        .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    return { codes, extra };
}

function isVireonProduct(productName, productCode, raw) {
    const name = String(productName || '').toLowerCase();
    if (name.includes('vireon')) return true;
    const { codes, extra } = vireonCodes(productCode, raw);
    return codes.some((code) => VIREON_PLAN_CODES.has(code) || extra.includes(code));
}

/** Força o Purchase/Refund do Vireon no pixel do /dfc. Devolve true se aplicou. */
function applyVireonCapiPixel(capiOptions, productName, productCode, raw) {
    if (!isVireonProduct(productName, productCode, raw)) return false;
    if (!VIREON_PIXEL || !VIREON_PIXEL.id || !VIREON_PIXEL.token) return false;
    capiOptions.pixelIds = [VIREON_PIXEL.id];
    capiOptions.accessToken = VIREON_PIXEL.token;
    capiOptions.pixelName = VIREON_PIXEL.name;
    capiOptions.extraPixels = [];
    return true;
}

function isTinderProduct(productName, productCode) {
    if (isCreditProduct(productName, productCode)) return false;
    const name = (productName || '').toLowerCase();
    const code = String(productCode || '').toUpperCase();
    return name.includes('tinder') || TINDER_PRODUCT_CODES.includes(code);
}

// ==================== Core CAPI Functions ====================

function getPixelsForLanguage(language, customPixelIds = null, customAccessToken = null) {
    // If custom pixels are provided (from frontend), use them
    if (customPixelIds && customPixelIds.length > 0 && customAccessToken) {
        return customPixelIds.map(id => ({
            id: id,
            token: customAccessToken,
            name: `Custom Pixel ${id}`
        }));
    }
    
    // Otherwise use the configured pixels for the language
    return FB_PIXELS_BY_LANGUAGE[language] || FB_PIXELS_BY_LANGUAGE.en;
}

// Reverse lookup: pixel_id -> nome amigável (dos mapas de config). Garante que o
// LOG (capi_purchase_logs.pixel_name) registre o nome do pixel REALMENTE usado —
// antes caía num fallback fixo "[PABLO NOVO] - [SPY INGLES]" pra fr/it/pt/de.
// Só rótulo de log — NÃO afeta entrega (o pixel_id já era o correto).
let _pixelNameById = null;
function pixelNameForId(id) {
    if (!id) return null;
    if (!_pixelNameById) {
        _pixelNameById = {};
        try { Object.values(FB_PIXELS_BY_LANGUAGE).forEach(arr => (arr || []).forEach(px => { if (px && px.id) _pixelNameById[String(px.id)] = px.name || null; })); } catch (e) {}
        try { Object.values(INSTA_PIXELS).forEach(px => { if (px && px.id && px.name) _pixelNameById[String(px.id)] = px.name; }); } catch (e) {}
        try { Object.values(TINDER_PIXELS).forEach(px => { if (px && px.id && px.name) _pixelNameById[String(px.id)] = px.name; }); } catch (e) {}
        try { if (VIREON_PIXEL && VIREON_PIXEL.id && VIREON_PIXEL.name) _pixelNameById[String(VIREON_PIXEL.id)] = VIREON_PIXEL.name; } catch (e) {}
    }
    return _pixelNameById[String(id)] || null;
}

function sanitizeEventSourceUrl(url, language) {
    const defaults = {
        en: 'https://go.zappdetect.com/ingles/',
        es: 'https://go.zappdetect.com/espanhol/',
        pt: 'https://go.zappdetect.com/portugues/',
        fr: 'https://go.zappdetect.com/frances/',
        it: 'https://go.zappdetect.com/italiano/',
        de: 'https://go.zappdetect.com/alemao/',
    };
    const fallback = defaults[language] || defaults.en;
    if (!url || typeof url !== 'string') return fallback;
    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();

        // ── MEIO-TERMO POR DOMÍNIO (recupera atribuição no Ads Manager) ──
        // Hosts reais liberados a reportar o PRÓPRIO domínio, mas SEMPRE com
        // caminho NEUTRO (só funil+idioma, ex.: /whatsapp/en/) e SEM query. É
        // exatamente o destino do anúncio (que a Meta já vê como página branca),
        // então casa LPV + conversões por campanha SEM expor o caminho da oferta.
        // Default: zapstalker.com. Reversível via CAPI_REAL_SOURCE_HOSTS=''.
        const realHosts = (process.env.CAPI_REAL_SOURCE_HOSTS === undefined
            ? 'zapstalker.com'
            : process.env.CAPI_REAL_SOURCE_HOSTS)
            .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        // A env pode estar no TLD antigo (mora no painel, não no repo). O host
        // novo tem que cair na mesma regra, senão a atribuição some justamente
        // no domínio que os anúncios usam agora.
        if (realHosts.includes('tryfidelo.com')) realHosts.push('tryfidelo.pro');
        if (realHosts.includes('tryfidelo.pro')) realHosts.push('tryfidelo.com');
        const bareHost = host.replace(/^www\./, '');
        // Funil Vireon: o anúncio pousa em /dfc. O CAPI precisa do mesmo host
        // e de um caminho neutro, senão a compra cai no go.zappdetect.
        if (bareHost.includes('vireon') || /\/dfc(\/|$)/i.test(parsed.pathname)) {
            return 'https://' + bareHost + '/dfc/';
        }
        // NoVSL / LoveTrack: funil serve na raiz de subdomínios de
        // lovetrackinsta.com (ex.: novsl.lovetrackinsta.com). Caminho
        // neutro = raiz (/) — SEM query e SEM páginas internas.
        if (bareHost.endsWith('lovetrackinsta.com')) {
            return 'https://' + bareHost + '/';
        }
        if (realHosts.includes(bareHost)) {
            // Reduz a um caminho NEUTRO (só funil+idioma, SEM query nem páginas
            // internas) e só reporta o domínio real se for uma ENTRADA de funil
            // CONHECIDA (whatsapp/instagram + idioma de 2 letras) — que é exatamente
            // o destino do anúncio (página branca p/ a Meta). Qualquer outro caminho
            // (report/stalker/offer/upsell/etc.) cai no neutro go.zappdetect por
            // segurança anti-footprint. Dropar a query também evita vazar
            // utm_content=insta-stalker e afins.
            const segs = parsed.pathname.split('/').filter(Boolean).slice(0, 2);
            const neutralPath = segs.length ? '/' + segs.join('/') + '/' : '/';
            // Aceita: raiz (/), /whatsapp/<lang>/, /instagram/<lang>/, /upsell/
            // Raiz cobre domínios dedicados (kidshield, guardnest) que servem
            // o funil direto na raiz via DIRECT_FUNNEL_DOMAINS.
            if (neutralPath === '/' || /^\/(whatsapp|instagram)\/[a-z]{2}\/$/.test(neutralPath)) {
                return 'https://' + bareHost + neutralPath;
            }
            return fallback;
        }

        // Domínio próprio de afiliado (afiliado_dominio) → retorna https://{host}/
        // Mesmo tratamento dos realHosts: caminho neutro (raiz), sem query.
        // O pixel CAPI já foi direcionado pro afiliado; a event_source_url
        // precisa casar com o domínio que o navegador do comprador visitou.
        try {
            if (require('./afiliado-dominio').permiteHost(bareHost)) {
                return 'https://' + bareHost + '/';
            }
        } catch (_) { /* fail-open */ }

        const allowed = host.endsWith('zappdetect.com')
            || host.endsWith('centerpag.com')
            || host.endsWith('perfectpay.com.br');
        if (!allowed) return fallback;
        // Defense-in-depth: mesmo em domínio liberado, NUNCA reportar pro Meta
        // um caminho "black" do funil (insta/report/stalker). Esses paths são os
        // que o Meta bloqueia — devolvemos sempre a URL neutra de WhatsApp.
        // Testa path E query: um ?utm_content=insta-stalker também queima a URL.
        if (/(insta|report|stalker|spy|gram)/i.test(parsed.pathname + parsed.search)) return fallback;
        return url;
    } catch (e) {
        return fallback;
    }
}

// Strip diacritics (acentos) - critical for matching consistency with Facebook
// Ex: "São Paulo" -> "Sao Paulo", "María" -> "Maria"
function stripDiacritics(str) {
    if (!str) return str;
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Hash function for user data (required by Facebook)
// Always strips diacritics + lowercases + trims to maximize matching
function hashData(data) {
    if (!data) return null;
    const normalized = stripDiacritics(String(data)).toLowerCase().trim();
    if (!normalized) return null;
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

// Normalize text field for FB (city, state, name) - lowercase, strip diacritics, alpha-only
function normalizeAlpha(str) {
    if (!str) return null;
    const cleaned = stripDiacritics(String(str)).toLowerCase().replace(/[^a-z]/g, '');
    return cleaned || null;
}

// Country aliases (full name -> ISO-2). Backend should also accept ISO-2 directly.
const COUNTRY_ALIAS_TO_ISO2 = {
    'brasil': 'br', 'brazil': 'br',
    'estados unidos': 'us', 'united states': 'us', 'usa': 'us',
    'espana': 'es', 'spain': 'es',
    'mexico': 'mx',
    'argentina': 'ar', 'chile': 'cl', 'colombia': 'co', 'peru': 'pe',
    'venezuela': 've', 'ecuador': 'ec', 'bolivia': 'bo', 'paraguay': 'py',
    'uruguay': 'uy', 'guatemala': 'gt', 'honduras': 'hn', 'nicaragua': 'ni',
    'panama': 'pa', 'cuba': 'cu', 'dominicana': 'do', 'puerto rico': 'pr',
    'francia': 'fr', 'france': 'fr',
    'portugal': 'pt',
    'italia': 'it', 'italy': 'it',
    'alemania': 'de', 'germany': 'de',
    'reino unido': 'gb', 'united kingdom': 'gb',
    'canada': 'ca'
};

// Normalize country to ISO-2 alpha-2 (lowercase). Required by Facebook for matching.
function normalizeCountry(country) {
    if (!country) return null;
    const cleaned = stripDiacritics(String(country)).toLowerCase().trim();
    if (cleaned.length === 2 && /^[a-z]{2}$/.test(cleaned)) return cleaned;
    return COUNTRY_ALIAS_TO_ISO2[cleaned] || null;
}

// Country prefixes lookup for phone normalization (extended list)
const COUNTRY_PHONE_PREFIXES = {
    'us': '1', 'ca': '1',
    'br': '55',
    'es': '34', 'mx': '52',
    'ar': '54', 'cl': '56', 'co': '57', 'pe': '51', 've': '58',
    'ec': '593', 'bo': '591', 'py': '595', 'uy': '598',
    'gt': '502', 'sv': '503', 'hn': '504', 'ni': '505', 'cr': '506', 'pa': '507',
    'cu': '53', 'do': '1', 'pr': '1',
    'gb': '44', 'de': '49', 'fr': '33', 'it': '39', 'pt': '351',
    'be': '32', 'ch': '41', 'at': '43', 'nl': '31',
    'au': '61', 'nz': '64'
};

// Typical local-number lengths (without country prefix) per country
const COUNTRY_LOCAL_PHONE_LENGTH = {
    'us': 10, 'ca': 10,
    'br': 11,                         // 11 digits with the 9 (e.g. 11987654321)
    'es': 9, 'mx': 10, 'ar': 10, 'cl': 9, 'co': 10, 'pe': 9,
    've': 10, 'ec': 9, 'bo': 8, 'py': 9, 'uy': 8,
    'gt': 8, 'sv': 8, 'hn': 8, 'ni': 8, 'cr': 8, 'pa': 8,
    'cu': 8, 'pr': 10, 'do': 10,
    'gb': 10, 'de': 11, 'fr': 9, 'it': 10, 'pt': 9,
    'be': 9, 'ch': 9, 'at': 11, 'nl': 9,
    'au': 9, 'nz': 9
};

// Normalize phone number for Facebook (must include country code, E.164 minus '+')
// Prioritizes countryCode hint over heuristics: if number length matches local format
// for that country, prepend the country prefix unconditionally.
function normalizePhone(phone, countryCode = null) {
    if (!phone) return null;
    let normalized = String(phone).replace(/\D/g, '');
    if (!normalized) return null;

    // Strip international '00' prefix (some users type "00 34 612...")
    if (normalized.startsWith('00')) normalized = normalized.substring(2);

    const iso = countryCode ? (normalizeCountry(countryCode) || String(countryCode).toLowerCase()) : null;
    const expectedPrefix = iso ? COUNTRY_PHONE_PREFIXES[iso] : null;
    const expectedLocalLen = iso ? COUNTRY_LOCAL_PHONE_LENGTH[iso] : null;

    if (iso && expectedPrefix) {
        // Case A: number length matches the typical LOCAL format -> add prefix
        if (expectedLocalLen && normalized.length === expectedLocalLen) {
            normalized = expectedPrefix + normalized;
        }
        // Case B: number already has the expected prefix and total length is plausible -> keep it
        else if (normalized.startsWith(expectedPrefix) &&
                 normalized.length >= expectedPrefix.length + 7) {
            // already prefixed
        }
        // Case C: number length looks like another country's full E.164 -> keep as-is
        else if (normalized.length >= 11) {
            // already in full E.164 form (probably) - keep
        }
        // Case D: short/ambiguous - prepend country prefix as best guess
        else if (normalized.length >= 7) {
            normalized = expectedPrefix + normalized;
        }
        return normalized;
    }

    // No country hint at all - return as-is (better than wrong guess)
    return normalized;
}

// Normalize gender for Facebook (m or f, lowercase)
function normalizeGender(gender) {
    if (!gender) return null;
    const g = gender.toLowerCase().trim();
    if (g === 'male' || g === 'm' || g === 'masculino' || g === 'hombre') return 'm';
    if (g === 'female' || g === 'f' || g === 'feminino' || g === 'mujer') return 'f';
    return null;
}

// Gênero do COMPRADOR a partir do gênero do ALVO que ele informou no funil. Nos
// funis de infidelidade o comprador procura o parceiro do sexo oposto, então o
// alvo homem => comprador mulher e vice-versa. Heurística (não é 100%), mas sobe
// muito a cobertura do parâmetro no Meta — antes o gênero ia errado (o do alvo).
function genderFromTarget(targetGender) {
    const g = normalizeGender(targetGender);
    return g === 'm' ? 'f' : (g === 'f' ? 'm' : null);
}

// Dentre as fontes de nome (checkout, lead), escolhe a mais completa (mais
// palavras) p/ maximizar sobrenome. Muitos compradores digitam só o 1º nome —
// o sobrenome é limitado pelo que a pessoa escreve, então pega o melhor que há.
function fullerName() {
    let best = null, bestWords = 0;
    for (let i = 0; i < arguments.length; i++) {
        const v = (arguments[i] || '').trim();
        if (!v) continue;
        const w = v.split(/\s+/).length;
        if (w > bestWords) { best = v; bestWords = w; }
    }
    return best;
}

// Completa leadData com city/state/target_gender/ip/nome do funil de Instagram
// (insta_stalker_leads), que os matches por tabela `leads` não enxergam. Só
// preenche o que falta. Usado no Purchase (postback + catch-up).
async function enrichLeadFromInsta(leadData, opts) {
    opts = opts || {};
    const { email, visitorId } = opts;
    if (!email && !visitorId) return leadData;
    const ld = leadData || {};
    if (ld.city && ld.state && ld.target_gender && ld.ip_address && ld.country_code) return leadData;
    try {
        const cols = 'phone, ip_address, user_agent, fbc, fbp, country_code, city, state, target_gender, visitor_id, name';
        let ig = null;
        if (visitorId) ig = (await pool.query(`SELECT ${cols} FROM insta_stalker_leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`, [String(visitorId)])).rows[0];
        if (!ig && email) ig = (await pool.query(`SELECT ${cols} FROM insta_stalker_leads WHERE LOWER(email) = LOWER($1) OR LOWER(email_checkout) = LOWER($1) ORDER BY created_at DESC LIMIT 1`, [email])).rows[0];
        if (!ig) return leadData;
        const out = leadData || {};
        for (const k of ['ip_address', 'user_agent', 'fbc', 'fbp', 'country_code', 'city', 'state', 'target_gender', 'visitor_id', 'name']) {
            if (!out[k] && ig[k]) out[k] = ig[k];
        }
        if (!out.whatsapp && ig.phone) out.whatsapp = ig.phone;
        return out;
    } catch (e) {
        return leadData;
    }
}

// Completa city/state/country/zip pelo IP quando faltam (IPinfo pago; cai no
// geoip-lite offline). Só no Purchase (volume baixo) e só quando realmente falta.
async function fillGeoFromIP(userData) {
    if (!userData || !userData.ip) return userData;
    try {
        const geo = require('./geolocation');
        if (typeof geo.getGeoLocal === 'function') {
            const gl = geo.getGeoLocal(userData.ip);
            if (gl) {
                if (!userData.city && gl.city) userData.city = gl.city;
                if (!userData.state && gl.state) userData.state = gl.state;
                if (!userData.country && gl.country_code) userData.country = gl.country_code;
            }
        }
        // CEP só existe na consulta detalhada. Cidade já preenchida não pode pular isso.
        if (!userData.zip && typeof geo.getDetailedGeoFromIP === 'function') {
            const g = await geo.getDetailedGeoFromIP(userData.ip);
            if (g) {
                if (!userData.city && g.city) userData.city = g.city;
                if (!userData.state && g.state) userData.state = g.state;
                if (!userData.country && g.country_code) userData.country = g.country_code;
                if (g.zip) userData.zip = g.zip;
            }
        }
    } catch (e) { /* non-blocking */ }
    return userData;
}

// Send event to Facebook Conversions API
// eventId: if provided, use it for deduplication with browser pixel
// userData.externalId: visitor ID for cross-device tracking
// options.language: 'en' or 'es' to select correct pixels
// options.pixelIds: array of custom pixel IDs (from frontend)
// options.accessToken: custom access token (from frontend)
async function sendToFacebookCAPI(eventName, userData, customData = {}, eventSourceUrl = null, eventId = null, options = {}) {
    // Use provided event_time (actual purchase time) or fallback to current time
    let timestamp = options.eventTime ? Math.floor(new Date(options.eventTime).getTime() / 1000) : Math.floor(Date.now() / 1000);
    // A Meta rejeita o evento inteiro (code 100 / subcode 2804003) quando o
    // event_time tem mais de 7 dias: reenviar o histórico de renovação perderia
    // TODOS os eventos antigos. Recuamos o timestamp para o limite em vez de
    // perdê-los — a atribuição é a da venda, e a data exata não muda o resultado
    // no pixel. Só o catch-up se beneficia disso (o fluxo normal é sempre agora).
    const LIMITE_EVENTO_SEG = 6 * 24 * 60 * 60;
    if (timestamp < Math.floor(Date.now() / 1000) - LIMITE_EVENTO_SEG) {
        console.log(`🕰️ CAPI: event_time além do limite da Meta — ajustando para o máximo aceito`);
        timestamp = Math.floor(Date.now() / 1000) - LIMITE_EVENTO_SEG;
    }
    // Use provided eventId or generate one
    const finalEventId = eventId || `${eventName}_${timestamp}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Build user_data object
    const user_data = {};
    
    // Email (required, hashed)
    if (userData.email) {
        user_data.em = [hashData(userData.email)];
    }
    
    // Phone (hashed, with country code)
    if (userData.phone) {
        const normalizedPhone = normalizePhone(userData.phone, userData.country);
        if (normalizedPhone) {
            user_data.ph = [hashData(normalizedPhone)];
        }
    }
    
    // First Name and Last Name (hashed) - hashData strips diacritics, lowercases, trims
    if (userData.firstName) {
        const names = String(userData.firstName).trim().split(/\s+/).filter(Boolean);
        if (names.length > 0) {
            user_data.fn = [hashData(names[0])];
            if (names.length > 1) {
                user_data.ln = [hashData(names.slice(1).join(' '))];
            }
        }
    }
    if (userData.lastName) {
        user_data.ln = [hashData(userData.lastName)];
    }
    
    // Gender (hashed, m or f)
    if (userData.gender) {
        const normalizedGender = normalizeGender(userData.gender);
        if (normalizedGender) {
            user_data.ge = [hashData(normalizedGender)];
        }
    }
    
    // Client IP Address (NOT hashed - required for server events)
    if (userData.ip) {
        user_data.client_ip_address = userData.ip;
    }
    
    // Client User Agent (NOT hashed - required for server events)
    if (userData.userAgent) {
        user_data.client_user_agent = userData.userAgent;
    }
    
    // Facebook Click ID (NOT hashed)
    if (userData.fbc) {
        user_data.fbc = userData.fbc;
    }
    
    // Facebook Browser ID (NOT hashed)
    if (userData.fbp) {
        user_data.fbp = userData.fbp;
    }
    
    // Country code (2-letter ISO 3166-1 alpha-2, lowercase, hashed)
    // normalizeCountry accepts ISO-2 directly OR maps full names like "Brasil"->"br"
    const isoCountry = normalizeCountry(userData.country);
    if (isoCountry) {
        user_data.country = [hashData(isoCountry)];
    }

    // City (alpha-only, diacritics stripped, lowercase, hashed)
    // Ex: "São Paulo" -> "saopaulo" (matches FB's reference hash)
    const ctNormalized = normalizeAlpha(userData.city);
    if (ctNormalized) {
        user_data.ct = [hashData(ctNormalized)];
    }

    // State/Province (alpha-only, diacritics stripped, lowercase, hashed)
    const stNormalized = normalizeAlpha(userData.state);
    if (stNormalized) {
        user_data.st = [hashData(stNormalized)];
    }

    // Date of Birth (db) - format YYYYMMDD, hashed
    // Inferred from quiz age range (mid-point of range gives best avg matching)
    if (userData.dateOfBirth) {
        // Accept YYYY-MM-DD or YYYYMMDD or Date object
        let dobStr = userData.dateOfBirth;
        if (dobStr instanceof Date) {
            dobStr = dobStr.toISOString().slice(0, 10);
        }
        const dobDigits = String(dobStr).replace(/\D/g, '');
        if (dobDigits.length === 8) {
            user_data.db = [hashData(dobDigits)];
        }
    }

    // ZIP / Postal code (alphanumeric, lowercase, no spaces, hashed) — boosts match quality
    if (userData.zip) {
        const zpClean = String(userData.zip).toLowerCase().replace(/\s+/g, '');
        if (zpClean) {
            user_data.zp = [hashData(zpClean)];
        }
    }

    // External ID for cross-device tracking (hashed)
    // Supports array of multiple external_ids (visitor + email + tx_id) for max matching
    if (userData.externalId) {
        const ids = Array.isArray(userData.externalId) ? userData.externalId : [userData.externalId];
        const hashedIds = ids
            .filter(id => id !== null && id !== undefined && String(id).trim() !== '')
            .map(id => hashData(String(id)));
        if (hashedIds.length > 0) {
            user_data.external_id = hashedIds;
        }
    }
    
    // Build event payload
    const eventPayload = {
        event_name: eventName,
        event_time: timestamp,
        event_id: finalEventId,
        action_source: 'website',
        user_data: user_data
    };
    
    // Always include event_source_url. Domínios de cloaking/clone (não
    // verificados no BM) fazem o Meta BLOQUEAR o CAPI em vertical restrito —
    // troca por URL do funil quando o host não é nosso.
    eventPayload.event_source_url = sanitizeEventSourceUrl(eventSourceUrl, options.language);
    
    // Add referrer URL if available (helps with attribution). Sanitiza igual à
    // event_source_url: um referrer com caminho black (insta/report/gram) também
    // vazaria a URL real pro Meta.
    if (userData.referrer) {
        eventPayload.referrer_url = sanitizeEventSourceUrl(userData.referrer, options.language);
    }
    
    if (Object.keys(customData).length > 0) {
        eventPayload.custom_data = customData;
    }
    
    // Get pixels for the correct language (or use custom pixels from frontend)
    const pixels = getPixelsForLanguage(options.language, options.pixelIds, options.accessToken).slice();
    // Pixels adicionais do domínio (gestor_domains.extraPixels): mesmo evento,
    // mesmo event_id. Vêm depois do principal — results[0] segue sendo o principal.
    // Se nenhum extra veio nas options, resolve pelo pixel principal: qualquer
    // entrada de gestor que use esse pixel como principal também tem os extras.
    let extras = Array.isArray(options.extraPixels) && options.extraPixels.length ? options.extraPixels : [];
    if (!extras.length && pixels.length) {
        try {
            const gd = require('./gestor-domains');
            const pid = String(pixels[0].id);
            const ge = gd.list().find(e => e.pixel && String(e.pixel.id) === pid && Array.isArray(e.extraPixels) && e.extraPixels.length);
            if (ge) extras = ge.extraPixels;
        } catch (_) {}
    }
    for (const x of extras) {
        if (!x || !x.id || !x.token || pixels.some((p) => String(p.id) === String(x.id))) continue;
        pixels.push({ id: String(x.id), token: x.token, name: x.name || `Pixel ${x.id}` });
    }
    
    // Test event codes for Facebook Events Manager testing
    // EN: TEST23104, ES: TEST96875
    const testEventCodes = {
        'en': process.env.FB_TEST_CODE_EN || null,  // Set to 'TEST23104' to enable testing
        'es': process.env.FB_TEST_CODE_ES || null   // Set to 'TEST96875' to enable testing
    };
    
    // Send to all pixels (with retry for transient failures)
    const results = [];
    const maxRetries = 2;
    const retryDelayMs = 500;

    for (const pixel of pixels) {
        if (!pixel.token || pixel.token.length < 10) {
            console.error(`❌ CAPI [${pixel.name}] ${eventName}: TOKEN MISSING OR EMPTY! Set FB_PIXEL_TOKEN_${(options.language || 'en').toUpperCase()} in environment variables.`);
            results.push({ pixel: pixel.id, success: false, error: 'Access token is missing or empty. Configure FB_PIXEL_TOKEN in environment variables.' });
            continue;
        }
        
        const url = `https://graph.facebook.com/${FB_API_VERSION}/${pixel.id}/events?access_token=${pixel.token}`;
        const requestBody = {
            data: [eventPayload]
        };
        const testCode = options.testEventCode || testEventCodes[options.language];
        if (testCode) {
            requestBody.test_event_code = testCode;
            console.log(`🧪 TEST MODE: Using test_event_code ${testCode} for ${pixel.name}`);
        }

        let lastError = null;
        let lastResult = null;
        let success = false;

        for (let attempt = 0; attempt <= maxRetries && !success; attempt++) {
            try {
                if (attempt > 0) {
                    await new Promise(r => setTimeout(r, retryDelayMs));
                    console.log(`🔄 CAPI [${pixel.name}] ${eventName}: retry ${attempt}/${maxRetries}`);
                }
                const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(requestBody)
                });
                lastResult = await response.json();

                if (response.ok) {
                    console.log(`✅ CAPI [${pixel.name}] ${eventName}: success (id: ${finalEventId}, events_received: ${lastResult.events_received || 1})`);
                    results.push({ pixel: pixel.id, success: true, result: lastResult, eventId: finalEventId });
                    success = true;
                } else {
                    lastError = lastResult;
                    const fbError = lastResult?.error || {};
                    const errorMsg = fbError.message || JSON.stringify(lastResult).substring(0, 200);
                    const errorCode = fbError.code || response.status;
                    const errorSubcode = fbError.error_subcode || '';
                    console.error(`❌ CAPI [${pixel.name}] ${eventName}: HTTP ${response.status} - code=${errorCode} subcode=${errorSubcode} - ${errorMsg}`);
                    
                    if (errorCode === 190 || errorSubcode === 463 || errorSubcode === 467) {
                        console.error(`🔑 CAPI [${pixel.name}]: ACCESS TOKEN EXPIRED OR INVALID! Regenerate at: https://business.facebook.com/events_manager2/list/dataset/${pixel.id}/settings`);
                    }
                    
                    const isRetryable = response.status >= 500 || response.status === 429;
                    if (!isRetryable || attempt === maxRetries) {
                        results.push({ pixel: pixel.id, success: false, error: lastResult, httpStatus: response.status });
                        break;
                    }
                }
            } catch (error) {
                lastError = error.message;
                if (attempt === maxRetries) {
                    console.error(`❌ CAPI [${pixel.name}] ${eventName}: exception`, error.message);
                    results.push({ pixel: pixel.id, success: false, error: error.message });
                }
            }
        }
        if (!success && results.filter(r => r.pixel === pixel.id).length === 0) {
            results.push({ pixel: pixel.id, success: false, error: lastError || lastResult || 'Max retries exceeded' });
        }
    }

    return results;
}

// ==================== CAPI CATCH-UP: Send Purchase events for approved sales missing from capi_purchase_logs ====================
// This handles the case where background sync updates a transaction to 'approved' but doesn't trigger CAPI
// Lock to prevent concurrent execution of CAPI catch-up
let capiCatchupRunning = false;
let capiCatchupLastRun = 0;
// Produtos do LoveTrack (lovetrack-web, mesmo banco): o Purchase/Google deles sai de lá
// (pixel e regras próprias). Este catch-up não pode enviá-los. Env: LOVETRACK_SKIP_CODES.
const LOVETRACK_SKIP_CODES = (process.env.LOVETRACK_SKIP_CODES || 'PPPBFSK2,PPPBFSK3,PPPBFSK4,PPPBFSK5,PPPBFSJO,PPPBFSJP,PPPBFSJQ,PPPBFSPA,PPPBFSP8')
    .split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
const CAPI_CATCHUP_MIN_INTERVAL = 30000; // minimum 30 seconds between runs

async function sendMissingCAPIPurchases({ dias = 7 } = {}) {
    // Prevent concurrent execution (race condition protection)
    if (capiCatchupRunning) {
        console.log('⏳ CAPI CATCH-UP: Already running, skipping this call');
        return;
    }
    
    // Prevent too-frequent runs
    const now = Date.now();
    if (now - capiCatchupLastRun < CAPI_CATCHUP_MIN_INTERVAL) {
        console.log('⏳ CAPI CATCH-UP: Last run was less than 30s ago, skipping');
        return;
    }
    
    capiCatchupRunning = true;
    capiCatchupLastRun = now;
    
    try {
        console.log('🔍 CAPI CATCH-UP: Checking for approved transactions missing Purchase CAPI events...');
        
        // Find approved transactions from the last 7 days that DON'T have a capi_purchase_logs entry.
        // Os códigos de LOVETRACK_SKIP_CODES NÃO são mais filtrados no WHERE: a
        // decisão passou para depois do roteamento de pixel. Antes, venda de
        // afiliado com produto do LoveTrack era descartada aqui e nunca chegava na
        // lógica de pixel — mesmo quando o domínio tinha pixel próprio. Agora só
        // deixa de enviar (mais abaixo) se nenhum pixel de afiliado for resolvido.
        const missingResult = await pool.query(`
            SELECT t.transaction_id, t.email, t.phone, t.name, t.product, t.value, 
                   t.funnel_language, t.funnel_source, t.raw_data, t.created_at,
                   t.fbc AS tx_fbc, t.fbp AS tx_fbp, t.visitor_id AS tx_visitor_id,
                   upper(COALESCE(t.raw_data->'product'->>'code', '')) AS tx_pcode
            FROM transactions t
            LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
            WHERE t.status = 'approved' 
              AND c.transaction_id IS NULL
              AND t.created_at >= NOW() - ($1 || ' days')::interval
              AND t.email IS NOT NULL
            ORDER BY t.created_at DESC
        `, [String(Math.max(1, Number(dias) || 7))]);
        
        if (missingResult.rows.length === 0) {
            console.log('✅ CAPI CATCH-UP: No missing Purchase events found. All approved sales have CAPI logs.');
            return;
        }
        
        console.log(`📤 CAPI CATCH-UP: Found ${missingResult.rows.length} approved transactions without CAPI Purchase events. Sending now...`);
        
        const brlToUsdRate = parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18');
        let sent = 0;
        let failed = 0;
        
        for (const tx of missingResult.rows) {
            try {
                const email = tx.email;
                const transactionId = tx.transaction_id;
                const funnelLanguage = tx.funnel_language || 'en';
                const funnelSource = tx.funnel_source || 'main';
                const productName = tx.product || 'Unknown Product';
                
                // Try to extract product code from raw_data
                let productCode = null;
                let planName = null;
                try {
                    const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    if (rawData) {
                        productCode = rawData.produto?.codigo
                            || rawData['produto.codigo']
                            || rawData.product?.code
                            || rawData.code
                            || rawData.plan?.code
                            || null;
                        planName = rawData.plan?.name || null;
                    }
                } catch (e) { /* ignore parse errors */ }

                if (isCreditProduct(productName, productCode)) {
                    console.log(`🚫 CAPI CATCH-UP: Skipping credit recharge ${transactionId} (product="${productName}", code=${productCode || '?'})`);
                    try {
                        await pool.query(`
                            INSERT INTO capi_purchase_logs (
                                transaction_id, email, product, value, currency,
                                funnel_language, funnel_source, event_source_url, event_id,
                                pixel_id, pixel_name,
                                has_email, has_fbc, has_fbp, has_ip, has_user_agent,
                                has_external_id, has_country, has_phone, lead_found,
                                capi_success, capi_response, fb_events_received, match_method
                            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
                            ON CONFLICT (transaction_id) DO NOTHING
                        `, [
                            transactionId, email, productName,
                            0, 'USD',
                            funnelLanguage, funnelSource, null, `skipped_credit_${transactionId}`,
                            '', 'SKIPPED_CREDIT',
                            false, false, false, false, false,
                            false, false, false, false,
                            false, JSON.stringify({ skipped: true, reason: 'credit_recharge' }), 0, 'skipped_credit_recharge'
                        ]);
                    } catch (logErr) {
                        console.error(`CAPI CATCH-UP: Error saving skip log for ${transactionId}:`, logErr.message);
                    }
                    continue;
                }

                // Renovação: o produto é o mesmo que o assinante já comprou, então o
                // dedup de upsell barraria TODA cobrança recorrente. E o metadata dela
                // vem null — a atribuição é a da venda de origem, carimbada no
                // _origemRenovacao pelo webhook (lib/renovacao-origem.js).
                let rawMetaEarly = {};
                try {
                    const rp = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    rawMetaEarly = rp || {};
                } catch (e) { /* ignore */ }
                const ehRenovacao = !!(rawMetaEarly._origemRenovacao && rawMetaEarly._origemRenovacao.transactionId);

                if (!ehRenovacao && await alreadyBoughtThisUpsell(pool, {
                    email,
                    productName,
                    productCode,
                    currentTransactionId: transactionId,
                })) {
                    console.log(`🚫 CAPI CATCH-UP: Repeat upsell for ${email} (${productName}, code=${productCode || '?'}) — skipping Purchase`);
                    await markCapiSkipped(pool, {
                        transactionId, email, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_repeat_upsell',
                    });
                    continue;
                }

                let rawMeta = {};
                try {
                    const rawParsed = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    rawMeta = (rawParsed && (rawParsed.metadata || rawParsed.venda)) || {};
                } catch (e) { /* ignore */ }
                // Renovação aqui tem que herdar da ORIGEM (dias atrás), não das
                // "últimas 2h" do inheritMetaAttribution, que nunca alcança.
                const stamp = (rawMetaEarly._origemRenovacao) || null;
                const inheritedAttr = stamp
                    ? {
                        fbc: stamp.fbc || rawMeta._fbc || rawMeta.fbc || tx.tx_fbc || null,
                        fbp: stamp.fbp || rawMeta._fbp || rawMeta.fbp || tx.tx_fbp || null,
                        utmSource: stamp.utm_source || null,
                        fbclid: stamp.fbclid || null,
                        atk: stamp.atk || null,
                        inherited: true,
                    }
                    : await inheritMetaAttribution(pool, {
                        email,
                        fbc: tx.tx_fbc || rawMeta._fbc || rawMeta.fbc || null,
                        fbp: tx.tx_fbp || rawMeta._fbp || rawMeta.fbp || null,
                        utmSource: rawMeta.utm_source || null,
                        fbclid: rawMeta.fbclid || null,
                        atk: rawMeta.atk || null,
                    });
                // O gate de sinal pago (hasPaidMetaSignal) NÃO fica mais aqui: roda
                // depois do roteamento. Comprar num domínio de afiliado já prova que
                // o tráfego é daquele pixel, mesmo quando a venda chega só com _fbp
                // (sem _fbc/UTM, típico do funil de Hub AI).
                
                // ===== LEAD MATCHING (simplified version of postback handler) =====
                let leadData = null;
                let matchMethod = 'none';
                
                // Level 1: Match by email in leads table
                if (email) {
                    const leadResult = await pool.query(
                        `SELECT ip_address, user_agent, fbc, fbp, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, referrer
                         FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                        [email]
                    );
                    if (leadResult.rows.length > 0) {
                        leadData = leadResult.rows[0];
                        matchMethod = 'email';
                    }
                }
                
                // Level 2: Match by phone in leads table
                if (!leadData && tx.phone) {
                    const cleanPhone = tx.phone.replace(/\D/g, '');
                    if (cleanPhone.length >= 7) {
                        const phoneResult = await pool.query(
                            `SELECT ip_address, user_agent, fbc, fbp, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, referrer
                             FROM leads WHERE REPLACE(REPLACE(REPLACE(whatsapp, '+', ''), '-', ''), ' ', '') LIKE $1 
                             ORDER BY created_at DESC LIMIT 1`,
                            [`%${cleanPhone.slice(-7)}%`]
                        );
                        if (phoneResult.rows.length > 0) {
                            leadData = phoneResult.rows[0];
                            matchMethod = 'phone';
                        }
                    }
                }
                
                // Level 3: Try funnel_events for fbc/fbp by IP match
                if (!leadData) {
                    // Try to extract buyer IP from raw_data
                    let buyerIp = null;
                    try {
                        const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                        buyerIp = rawData?.comprador?.ip || rawData?.['comprador.ip'] || null;
                    } catch (e) { /* ignore */ }
                    
                    if (buyerIp) {
                        const eventResult = await pool.query(
                            `SELECT visitor_id, ip_address, user_agent, fbc, fbp 
                             FROM funnel_events WHERE ip_address = $1 
                             ORDER BY created_at DESC LIMIT 1`,
                            [buyerIp]
                        );
                        if (eventResult.rows.length > 0) {
                            const eventRow = eventResult.rows[0];
                            leadData = {
                                ip_address: eventRow.ip_address, user_agent: eventRow.user_agent,
                                fbc: eventRow.fbc, fbp: eventRow.fbp,
                                country_code: null, city: null, state: null, target_gender: null,
                                name: tx.name, whatsapp: tx.phone, visitor_id: eventRow.visitor_id,
                                funnel_language: funnelLanguage, referrer: null
                            };
                            matchMethod = 'ip_events';
                        }
                    }
                }
                
                // Level 4: Get fbc/fbp/vid - FIRST from transactions table columns (saved by postback), then fallback to raw_data parsing
                let rawFbc = tx.tx_fbc || null;
                let rawFbp = tx.tx_fbp || null;
                let rawVid = tx.tx_visitor_id || null;
                
                // If not in transactions columns, try raw_data JSON (postback body)
                if (!rawFbc || !rawFbp || !rawVid) {
                    try {
                        const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                        if (rawData) {
                            const venda = (rawData.venda && typeof rawData.venda === 'object') ? rawData.venda : {};
                            if (!rawFbc) rawFbc = rawData.zs_fbc || venda.zs_fbc || rawData['zs_fbc'] || null;
                            if (!rawFbp) rawFbp = rawData.zs_fbp || venda.zs_fbp || rawData['zs_fbp'] || null;
                            if (!rawVid) rawVid = rawData.vid || venda.vid || rawData['vid'] || null;
                            // Renovação: attribution e visitor_id vêm do pedido de origem
                            // (carimbo do webhook) — sem ele o Purchase não acha o domínio.
                            const st = rawData._origemRenovacao;
                            if (st) {
                                if (!rawFbc) rawFbc = st.fbc || null;
                                if (!rawFbp) rawFbp = st.fbp || null;
                                if (!rawVid) rawVid = st.vid || null;
                            }
                            
                            // Build fbc from fbclid if zs_fbc not available
                            if (!rawFbc) {
                                const fbclid = rawData.fbclid || venda.fbclid || null;
                                if (fbclid) {
                                    rawFbc = `fb.1.${Date.now()}.${fbclid}`;
                                }
                            }
                        }
                    } catch (e) { /* ignore parse errors */ }
                }
                
                // If no lead found but we have raw_data params, create minimal lead
                if (!leadData && (rawFbc || rawFbp)) {
                    leadData = {
                        ip_address: null, user_agent: null,
                        fbc: rawFbc, fbp: rawFbp,
                        country_code: null, city: null, state: null, target_gender: null,
                        name: tx.name, whatsapp: tx.phone, visitor_id: rawVid,
                        funnel_language: funnelLanguage, referrer: null
                    };
                    matchMethod = 'raw_data_params';
                }
                
                // ENRICHMENT: If lead found but missing fbc/fbp, try multiple sources
                if (leadData && (!leadData.fbc || !leadData.fbp)) {
                    // Try raw_data params first (most reliable for this transaction)
                    if (!leadData.fbc && rawFbc) leadData.fbc = rawFbc;
                    if (!leadData.fbp && rawFbp) leadData.fbp = rawFbp;
                    
                    // Try funnel_events by visitor_id
                    const visitorId = leadData.visitor_id || rawVid;
                    if ((!leadData.fbc || !leadData.fbp) && visitorId) {
                        try {
                            const enrichResult = await pool.query(
                                `SELECT fbc, fbp, ip_address, user_agent 
                                 FROM funnel_events WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                                 ORDER BY created_at DESC LIMIT 1`,
                                [visitorId]
                            );
                            if (enrichResult.rows.length > 0) {
                                const enrichRow = enrichResult.rows[0];
                                if (!leadData.fbc && enrichRow.fbc) leadData.fbc = enrichRow.fbc;
                                if (!leadData.fbp && enrichRow.fbp) leadData.fbp = enrichRow.fbp;
                                if (!leadData.ip_address && enrichRow.ip_address) leadData.ip_address = enrichRow.ip_address;
                                if (!leadData.user_agent && enrichRow.user_agent) leadData.user_agent = enrichRow.user_agent;
                            }
                        } catch (enrichErr) { /* non-blocking */ }
                    }
                }

                // Funil de Instagram grava telefone/IP/cookies em insta_stalker_leads (não
                // em leads), e o lead do WhatsApp pode estar só no visitor_id ou no e-mail
                // do checkout. Completa só o que ainda falta, sem sobrescrever.
                if (!leadData || !leadData.whatsapp || !leadData.ip_address || !leadData.fbc || !leadData.fbp) {
                    try {
                        const vidKey = rawVid || (leadData && leadData.visitor_id) || null;
                        const fill = (r) => {
                            if (!r) return;
                            if (!leadData) { leadData = { name: tx.name, funnel_language: funnelLanguage }; matchMethod = 'extra_lead'; }
                            if (!leadData.whatsapp && r.phone) leadData.whatsapp = r.phone;
                            if (!leadData.ip_address && r.ip_address) leadData.ip_address = r.ip_address;
                            if (!leadData.user_agent && r.user_agent) leadData.user_agent = r.user_agent;
                            if (!leadData.fbc && r.fbc) leadData.fbc = r.fbc;
                            if (!leadData.fbp && r.fbp) leadData.fbp = r.fbp;
                            if (!leadData.country_code && r.country_code) leadData.country_code = r.country_code;
                            if (!leadData.city && r.city) leadData.city = r.city;
                            if (!leadData.state && r.state) leadData.state = r.state;
                            if (!leadData.target_gender && r.target_gender) leadData.target_gender = r.target_gender;
                            if (!leadData.visitor_id && r.visitor_id) leadData.visitor_id = r.visitor_id;
                            if (!leadData.name && r.name) leadData.name = r.name;
                        };
                        const igCols = 'phone, ip_address, user_agent, fbc, fbp, country_code, city, state, target_gender, visitor_id, name';
                        let ig = null;
                        if (vidKey) ig = (await pool.query(`SELECT ${igCols} FROM insta_stalker_leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`, [vidKey])).rows[0];
                        if (!ig) ig = (await pool.query(`SELECT ${igCols} FROM insta_stalker_leads WHERE LOWER(email) = LOWER($1) OR LOWER(email_checkout) = LOWER($1) ORDER BY created_at DESC LIMIT 1`, [email])).rows[0];
                        fill(ig);

                        if (!leadData || !leadData.whatsapp) {
                            const waCols = 'whatsapp AS phone, ip_address, user_agent, fbc, fbp, country_code, visitor_id, name';
                            let wa = null;
                            if (vidKey) wa = (await pool.query(`SELECT ${waCols} FROM leads WHERE visitor_id = $1 AND whatsapp IS NOT NULL AND whatsapp <> '' ORDER BY created_at DESC LIMIT 1`, [vidKey])).rows[0];
                            if (!wa) wa = (await pool.query(`SELECT ${waCols} FROM leads WHERE LOWER(email_checkout) = LOWER($1) AND whatsapp IS NOT NULL AND whatsapp <> '' ORDER BY created_at DESC LIMIT 1`, [email])).rows[0];
                            fill(wa);
                        }

                        // Funil do Cash Club (/csc) grava em `mymoney_leads` — fora das
                        // duas tabelas acima. Sem esta consulta o Purchase de venda do
                        // Cash Club saía só com e-mail (IP/UA/fbc/fbp presentes no lead
                        // eram ignorados). Só completa o que falta, com o visitor_id do
                        // `sck` como chave forte.
                        if (!leadData || !leadData.ip_address || !leadData.user_agent || !leadData.fbc || !leadData.fbp) {
                            const mmCols = 'ip AS ip_address, user_agent, fbc, fbp, visitor_id, first_name AS name';
                            let mm = null;
                            if (vidKey) mm = await pool.query(`SELECT ${mmCols} FROM mymoney_leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`, [vidKey]).then((r) => r.rows[0]).catch(() => null);
                            if (!mm) mm = await pool.query(`SELECT ${mmCols} FROM mymoney_leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`, [email]).then((r) => r.rows[0]).catch(() => null);
                            fill(mm);
                        }
                    } catch (_eExtra) { /* non-blocking */ }
                }
                
                if (leadData) {
                    console.log(`📊 CAPI CATCH-UP: Lead matched [${matchMethod}] for ${email} (tx: ${transactionId}) - fbc=${leadData.fbc ? 'Yes' : 'No'}, fbp=${leadData.fbp ? 'Yes' : 'No'}, IP=${leadData.ip_address ? 'Yes' : 'No'}, txFbc=${tx.tx_fbc ? 'Yes' : 'No'}, txFbp=${tx.tx_fbp ? 'Yes' : 'No'}`);
                } else {
                    console.log(`📊 CAPI CATCH-UP: No lead found for ${email} (tx: ${transactionId}) - txFbc=${tx.tx_fbc ? 'Yes' : 'No'}, txFbp=${tx.tx_fbp ? 'Yes' : 'No'}, rawFbc=${rawFbc ? 'Yes' : 'No'}, rawFbp=${rawFbp ? 'Yes' : 'No'}`);
                }
                
                // Webhook PerfectPay traz IP, user agent e país do comprador no momento
                // da compra (100% das vendas). Comprador do funil de Instagram não está
                // na tabela leads, então sem isto o Purchase ia sem IP/UA.
                let ppCustomer = {};
                try {
                    const rd = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    ppCustomer = (rd && rd.customer) || {};
                } catch (e) { /* ignore */ }

                // FALLBACK: if leadData has no country_code but funnel_language is known,
                // use funnel_language as fallback (es->es, pt->br, en->us, fr->fr)
                let inferredCountry = leadData?.country_code || ppCustomer.country || null;
                if (!inferredCountry) {
                    const langToCountry = { 'es': 'mx', 'pt': 'br', 'en': 'us', 'fr': 'fr' };
                    inferredCountry = langToCountry[funnelLanguage] || null;
                }

                // Build Facebook user data
                // External ID: array with [visitor_id, transaction_id] for max cross-device matching
                const externalIds = [];
                if (leadData?.visitor_id) externalIds.push(leadData.visitor_id);
                if (transactionId) externalIds.push(transactionId);

                const fbUserData = {
                    email: email,
                    phone: leadData?.whatsapp || tx.phone,
                    firstName: fullerName(leadData?.name, tx.name),
                    ip: leadData?.ip_address || ppCustomer.ip || null,
                    userAgent: leadData?.user_agent || ppCustomer.user_agent || null,
                    fbc: inheritedAttr.fbc || leadData?.fbc || null,
                    fbp: inheritedAttr.fbp || leadData?.fbp || null,
                    country: inferredCountry,
                    city: leadData?.city || ppCustomer.city || null,
                    state: leadData?.state || ppCustomer.state || null,
                    // Gênero do comprador = oposto do alvo que ele informou no funil.
                    gender: genderFromTarget(leadData?.target_gender),
                    externalId: externalIds.length > 0 ? externalIds : null,
                    referrer: leadData?.referrer || null
                };
                // Completa cidade/estado pelo IP quando o lead não tinha (IP ~100%).
                await fillGeoFromIP(fbUserData);
                
                // Convert value to USD
                const rawValue = parseFloat(tx.value) || 0;
                let valueUSD;
                
                // Identifica PerfectPay pelo PREFIXO do transaction_id (PP_), não pelo
                // funnelSource — este é sobrescrito pelo utm_source (ex.: 'FB'/'ig'),
                // o que fazia a venda PerfectPay cair no ramo Monetizze (else) e ser
                // multiplicada por 0.18 (ex.: $67 -> $12.06). BUG de valor real.
                const isPerfectPayTx = funnelSource === 'perfectpay' || /^PP_/i.test(String(tx.transaction_id || ''));
                if (isPerfectPayTx) {
                    // Moeda do PerfectPay: só o funil PT cobra em BRL; os internacionais
                    // cobram USD. DEFAULT por idioma (não "sempre BRL"): quando o
                    // currency_enum não estava no raw_data gravado na hora do catch-up,
                    // uma venda USD de $47 virava $8,46 (×0.18). O currency_enum explícito
                    // (1 = BRL, 2+ = USD) sempre vence o default por idioma.
                    let isPerfectPayBRL = String(funnelLanguage || '').toLowerCase() === 'pt';
                    try {
                        const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                        if (rawData) {
                            const currencyEnum = rawData.currency_enum || rawData.sale_currency_enum;
                            if (currencyEnum) isPerfectPayBRL = (currencyEnum === 1 || currencyEnum === '1');
                        }
                    } catch (e) {}
                    
                    valueUSD = isPerfectPayBRL 
                        ? Math.round((rawValue * brlToUsdRate) * 100) / 100 
                        : rawValue;
                    console.log(`💱 CAPI CATCH-UP: PerfectPay value: ${rawValue} -> USD: ${valueUSD} (isBRL: ${isPerfectPayBRL}, lang: ${funnelLanguage})`);
                } else {
                    // Monetizze: Check if this is a MZ product (priced in USD) or regular BRL product
                    // MZ products: 353034-353038 (EN), 353040-353044 (ES)
                    const mzProductCodes = ['353034', '353035', '353037', '353038', '353040', '353042', '353043', '353044'];
                    let isMZProduct = false;
                    let rawMoeda = '';
                    
                    try {
                        const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                        if (rawData) {
                            const produtoCodigo = String(rawData.produto?.codigo || rawData['produto.codigo'] || '');
                            isMZProduct = mzProductCodes.includes(produtoCodigo);
                            rawMoeda = (rawData.venda?.moeda || rawData['venda.moeda'] || '').toUpperCase();
                        }
                    } catch (e) {}
                    
                    // MZ products are always USD; respeita venda.moeda se vier; e sem
                    // moeda usa o default por idioma (só PT é BRL) — senão venda USD
                    // internacional sem moeda no raw_data era convertida errado (×0.18).
                    const isUSD = isMZProduct || rawMoeda === 'USD' || (!rawMoeda && String(funnelLanguage || '').toLowerCase() !== 'pt');
                    valueUSD = isUSD 
                        ? Math.round(rawValue * 100) / 100 
                        : Math.round((rawValue * brlToUsdRate) * 100) / 100;
                    console.log(`💱 CAPI CATCH-UP: Monetizze value: ${rawValue} -> USD: ${valueUSD} (isUSD: ${isUSD}, isMZ: ${isMZProduct}, moeda: ${rawMoeda || 'N/A'})`);
                }
                
                // Skip $0 purchases (invalid/test transactions)
                if (valueUSD <= 0) {
                    console.log(`⏭️ CAPI CATCH-UP: Skipping ${transactionId} - value is $0 or negative`);
                    continue;
                }
                
                // Cliente existente = já tinha compra aprovada ANTES desta. Comparar
                // por created_at (não só transaction_id) mantém o front como "novo"
                // mesmo quando o upsell é processado antes dele no catch-up.
                let customerSegmentation = 'new_customer_to_business';
                try {
                    const prev = await pool.query(
                        `SELECT 1 FROM transactions
                          WHERE LOWER(email) = LOWER($1) AND status = 'approved'
                            AND transaction_id <> $2 AND created_at < $3
                          LIMIT 1`,
                        [email, transactionId, tx.created_at]
                    );
                    if (prev.rows.length > 0) customerSegmentation = 'existing_customer_to_business';
                } catch (segErr) { /* mantém new_customer em caso de erro */ }

                // Build Facebook custom data
                const fbCustomData = {
                    content_name: productName,
                    content_ids: [productCode || transactionId],
                    content_type: 'product',
                    content_category: productTier(productName),
                    value: valueUSD,
                    currency: 'USD',
                    order_id: transactionId,
                    num_items: 1,
                    customer_segmentation: customerSegmentation
                };
                
                // Build event source URL (MUST match the domain where the pixel fires)
                let eventSourceUrl;
                if (funnelSource === 'perfectpay') {
                    eventSourceUrl = funnelLanguage === 'es' 
                        ? 'https://go.zappdetect.com/espanhol/' 
                        : funnelLanguage === 'pt'
                        ? 'https://go.zappdetect.com/portugues/'
                        : 'https://go.zappdetect.com/ingles/';
                } else if (funnelSource === 'affiliate') {
                    eventSourceUrl = funnelLanguage === 'es' 
                        ? 'https://afiliado.whatstalker.com/espanhol/' 
                        : 'https://afiliado.whatstalker.com/ingles/';
                } else {
                    eventSourceUrl = funnelLanguage === 'es' 
                        ? 'https://espanhol.zappdetect.com/' 
                        : funnelLanguage === 'pt'
                        ? 'https://portugues.zappdetect.com/'
                        : 'https://ingles.zappdetect.com/';
                }
                
                // Event ID (status-agnostic for dedup) - use correct prefix per source
                const eventPrefix = funnelSource === 'perfectpay' ? 'perfectpay' : 'monetizze';
                const purchaseEventId = `${eventPrefix}_${transactionId}_purchase`;
                
                // CRITICAL: Double-check that this transaction hasn't been logged while we were processing
                // This prevents race conditions when multiple catch-ups overlap
                const doubleCheck = await pool.query(
                    'SELECT 1 FROM capi_purchase_logs WHERE transaction_id = $1 LIMIT 1',
                    [transactionId]
                );
                if (doubleCheck.rows.length > 0) {
                    console.log(`⏭️ CAPI CATCH-UP: Skipping ${transactionId} - already logged (race condition prevented)`);
                    continue;
                }
                
                // Use the actual sale date from the transaction
                const capiOptions = { language: funnelLanguage, eventTime: tx.created_at || null };

                // Produto do funil de Instagram -> Purchase vai para o pixel dedicado,
                // POR IDIOMA (INSTA_PIXEL_ID_<LANG> + TOKEN_<LANG>); senao cai no
                // GRAM SPY - 2026 (EN). Sem o por-idioma, compras PT/ES iriam parar no
                // pixel EN em vez do pixel dedicado do idioma.
                const instaProduct = isInstaProduct(productName, productCode);
                const tinderProduct = isTinderProduct(productName, productCode);
                const instaLang = String(funnelLanguage || 'en').toUpperCase();
                if (instaProduct) {
                    const instaPixelId = process.env['INSTA_PIXEL_ID_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.id);
                    const instaPixelToken = process.env['INSTA_PIXEL_TOKEN_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.token);
                    if (instaPixelId && instaPixelToken) {
                        capiOptions.pixelIds = [instaPixelId];
                        capiOptions.accessToken = instaPixelToken;
                        console.log(`📸 CAPI CATCH-UP: Insta product (${instaLang}) -> routing Purchase to pixel ${instaPixelId}`);
                    }
                } else if (tinderProduct && TINDER_PIXELS.en && TINDER_PIXELS.en.id && TINDER_PIXELS.en.token) {
                    capiOptions.pixelIds = [TINDER_PIXELS.en.id];
                    capiOptions.accessToken = TINDER_PIXELS.en.token;
                    eventSourceUrl = 'https://tryfidelo.pro/tinder-en/';
                    console.log(`🔥 CAPI CATCH-UP: Tinder product -> ${TINDER_PIXELS.en.name} ${TINDER_PIXELS.en.id}`);
                }

                // ── Código de AFILIADO da venda (não de produtor) ──────────
                // Só código de afiliado (affiliation_type_enum_key 'affiliate')
                // aponta para um domínio de afiliado. O `src`/`ref` do metadata
                // costuma trazer o código do PRODUTOR (ex.: PPA269AR), que não tem
                // linha em afiliado_dominio — por isso ele é o último recurso e só
                // vale se o dono tiver domínio com pixel.
                let affCode = null;
                try {
                    const rd = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    const commission = (rd && Array.isArray(rd.commission)) ? rd.commission : [];
                    // Renovação sem commission restou sem origem em versões antigas: o
                    // carimbo guarda o código dela, então também vale como fonte.
                    affCode = (commission.find(c => c && c.affiliation_type_enum_key === 'affiliate') || {}).affiliation_code
                        || (rd && rd._paggins && rd._paggins.data && rd._paggins.data.affiliateCode)
                        || (rd && rd._origemRenovacao && rd._origemRenovacao.affiliateCode)
                        // `src`/`ref` do metadata: a PerfectPay grava o código ali e há
                        // venda que chega sem o array commission. `PPA…` é o mesmo
                        // código, só com outro prefixo — afiliado_codigos aceita as duas.
                        || (rd && rd._paggins && rd._paggins.data && rd._paggins.data.metadata
                            && (rd._paggins.data.metadata.src || rd._paggins.data.metadata.ref))
                        || (rd && rd.metadata && (rd.metadata.src || rd.metadata.ref))
                        || null;
                } catch (_affErr) { /* fail-open */ }
                affCode = affCode ? String(affCode).trim().toUpperCase() : null;

                // `Host + pixel do AFILIADO` carimbado na venda (o checkout do funil
                // manda `aff_host` no metadata). É a fonte mais confiável e a única
                // que existe quando o visitante nunca gerou evento de funil.
                let domainPixelResolved = false;
                try {
                    const rd = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    const md = (rd && (rd.metadata || (rd._paggins && rd._paggins.data && rd._paggins.data.metadata))) || {};
                    const carimbo = String(md.aff_host || md.affHost || '').trim().toLowerCase();
                    if (carimbo) {
                        const domId = require('./afiliado-dominio').aplicarNoCapi(capiOptions, carimbo);
                        if (domId) {
                            eventSourceUrl = `https://${carimbo}/`;
                            domainPixelResolved = true;
                            console.log(`📸 CAPI CATCH-UP: aff_host carimbado ${carimbo} -> pixel ${domId}`);
                        }
                    }
                } catch (_carimbo) { /* fail-open */ }

                // Mapa produto → pixel declarado pelo afiliado. É o fallback
                // determinístico quando o checkout não carimbou aff_host e a venda
                // não tem visitante (caso Hub AI/Cash Club). O código do produto
                // chega sempre no corpo do webhook; o afiliado declara qual
                // produto roda em qual domínio. Só entra se o aff_host não resolveu
                // (host_vence, decidido com o usuário).
                let produtoMapaDeclarado = false;
                try {
                    if (!domainPixelResolved && affCode) {
                        const pcode = String(tx.tx_pcode || productCode || '').toUpperCase();
                        const pp = require('./afiliado-produto-pixel');
                        const dono = await pool.query(
                            `SELECT email FROM afiliado_codigos WHERE codigo = $1 LIMIT 1`, [affCode]
                        ).catch(() => ({ rows: [] }));
                        const emailAf = dono.rows[0] ? String(dono.rows[0].email || '') : '';
                        if (emailAf && (pcode || productName)) {
                            const mapeado = await pp.pixelDoProduto(emailAf, pcode, productName, planName);
                            if (mapeado) {
                                capiOptions.pixelIds = [mapeado.pixel_id];
                                capiOptions.accessToken = mapeado.pixel_token;
                                capiOptions.pixelName = 'pixel do produto';
                                eventSourceUrl = `https://${mapeado.host}/`;
                                domainPixelResolved = true;
                                produtoMapaDeclarado = true;
                                console.log(`📸 CAPI CATCH-UP: produto ${pcode} -> mapa do afiliado ${emailAf} -> ${mapeado.host} -> pixel ${mapeado.pixel_id}`);
                            }
                        }
                    }
                } catch (_mapaP) { /* fail-open */ }

                // Pixel próprio do DOMÍNIO de origem (gestor com pixel, ex.: zapstalker).
                // Resolve o host via visitor_id -> funnel_events.page_url. PRIMEIRO
                // caminho: o host que o visitante realmente usou vence o código.
                // `rawVid` pode vir vazio na venda (checkout não manda sck), mas o
                // lead do mesmo e-mail guarda o visitor_id — usa ele como reserva,
                // senão venda de afiliado sem sck nunca acha o domínio.
                try {
                    if (!domainPixelResolved) {
                        let buscavVid = rawVid;
                        if (!buscavVid && email) {
                            const lv = await pool.query(
                                `SELECT visitor_id FROM leads WHERE LOWER(email) = LOWER($1) AND visitor_id IS NOT NULL
                                 ORDER BY created_at DESC LIMIT 1`, [email]).catch(() => ({ rows: [] }));
                            if (lv.rows.length) buscavVid = lv.rows[0].visitor_id;
                        }
                        if (buscavVid) {
                        const gd = require('./gestor-domains');
                        // ASC (mais antigo primeiro): a página onde o anúncio POUSOU
                        // decide o pixel, não a última (que pode ser upsell/checkout).
                        const evd = await pool.query(
                            `SELECT page_url FROM funnel_events
                              WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url LIKE 'http%' AND page_url NOT ILIKE '%/upsell/%'
                              ORDER BY created_at ASC LIMIT 10`, [buscavVid]).catch(() => ({ rows: [] }));
                        const lng = String(funnelLanguage || 'en').toLowerCase();
                        for (const row of evd.rows) {
                            let u; try { u = new URL(row.page_url); } catch (_) { continue; }
                            // Página de UPSELL (pós-compra) não decide o pixel: o Purchase é do
                            // pixel do domínio do FRONT. Upsells em domínio com pixel próprio
                            // (ex.: oakandtruth) desviavam o Purchase do CATCH-UP pro pixel errado.
                            if (/\/upsell\//i.test(u.pathname)) continue;
                            // NoVSL (novsl.lovetrackinsta.com): não é gestor nem
                            // afiliado, mas event_source_url precisa do domínio real.
                            // O pixel já foi resolvido por isInstaProduct() acima.
                            if (u.hostname.endsWith('lovetrackinsta.com')) {
                                eventSourceUrl = row.page_url;
                                domainPixelResolved = true;
                                console.log(`📸 CAPI CATCH-UP: NoVSL domínio ${u.hostname} -> event_source_url atualizado`);
                                break;
                            }
                            try {
                                const domId = require('./afiliado-dominio').aplicarNoCapi(capiOptions, u.hostname);
                                if (domId) {
                                    eventSourceUrl = row.page_url;
                                    domainPixelResolved = true;
                                    console.log(`📸 CAPI CATCH-UP: Domínio do afiliado ${u.hostname} -> pixel ${domId}`);
                                    break;
                                }
                            } catch (_dom) { /* fail-open */ }
                            const rota = u.pathname.includes('/instagram/') ? `/instagram/${lng}` : `/whatsapp/${lng}`;
                            const ge = gd.gestorForRequest(u.hostname, rota);
                            if (!ge) continue; // host não é de gestor -> ignora (afiliado/tryfidelo)
                            if (ge.pixel && ge.pixel.id && ge.pixel.token) {
                                // Gestor apontando pro MESMO pixel já resolvido pela
                                // env: o token da env (deploy-controlled, mais novo)
                                // vence o gravado no painel.
                                const sameAsEnv = capiOptions.accessToken
                                    && (capiOptions.pixelIds || []).some((id) => String(id) === String(ge.pixel.id));
                                capiOptions.pixelIds = [ge.pixel.id];
                                capiOptions.accessToken = sameAsEnv ? capiOptions.accessToken : ge.pixel.token;
                                capiOptions.pixelName = ge.pixel.name || null;
                                capiOptions.extraPixels = ge.extraPixels || [];
                                console.log(`📸 CAPI CATCH-UP: Domínio ${u.hostname} -> pixel próprio ${ge.pixel.id}${ge.pixel.name ? ' (' + ge.pixel.name + ')' : ''}${sameAsEnv ? ' [token env]' : ''}`);
                            } else {
                                // Domínio de gestor SEM pixel próprio (ex.: xstalkerapp
                                // testando os pixels ANTIGOS) -> mantém o pixel padrão por
                                // idioma/insta (= o MESMO do navegador) e NÃO cai no
                                // fallback "| 2027" que mandaria pro pixel de OUTRO gestor
                                // (ex.: 1419 do zapstalker), vazando a venda.
                                console.log(`📸 CAPI CATCH-UP: Domínio ${u.hostname} (gestor sem pixel próprio) -> mantém pixel padrão por idioma`);
                            }
                            // page_url REAL -> sanitizeEventSourceUrl neutraliza (domínio
                            // real + caminho neutro). Atribuição do Purchase ao domínio.
                            eventSourceUrl = row.page_url;
                            domainPixelResolved = true;
                            break;
                        }
                        }
                    }
                } catch (_e) { /* fail-open: mantém o pixel resolvido acima */ }

                // ── ÚLTIMO recurso: código de afiliado → domínio ──────────
                // Só entra quando o visitor_id não resolveu host nenhum (o caso do
                // afiliado que manda link direto pro checkout, sem passar pelo funil).
                // O código vira DESEMPATE, não prioridade: se o afiliado tem vários
                // domínios, cruza com funnel_events; sem match, prefere o domínio de
                // onde ele tem histórico. Antes, com vários domínios, escolhia o
                // primeiro sem critério (cashlot.pro para venda de infidelit.com).
                try {
                    if (!domainPixelResolved && affCode) {
                        const affRows = await pool.query(
                            `SELECT ad.host, ad.pixel_id, ad.pixel_token
                               FROM afiliado_codigos ac
                               JOIN afiliado_dominio ad ON ad.email = REPLACE(ac.grupo, 'e:', '')
                              WHERE ac.codigo = $1
                                AND ad.pixel_id IS NOT NULL AND ad.pixel_id <> ''
                                AND ad.pixel_token IS NOT NULL AND ad.pixel_token <> ''`,
                            [affCode]
                        ).catch(() => ({ rows: [] }));
                        if (affRows.rows.length) {
                            let aff = null;
                            // Sem host resolvido e com vários domínios: se a venda é
                            // de afiliado mas o visitante é desconhecido, o domínio
                            // não é adivinhado — escolhe o que o afiliado realmente
                            // usa (o com mais eventos de funil), não o primeiro.
                            let vidBusca = rawVid;
                            if (!vidBusca && email && affRows.rows.length > 1) {
                                const lv = await pool.query(
                                    `SELECT visitor_id FROM leads WHERE LOWER(email) = LOWER($1) AND visitor_id IS NOT NULL
                                     ORDER BY created_at DESC LIMIT 1`, [email]).catch(() => ({ rows: [] }));
                                if (lv.rows.length) vidBusca = lv.rows[0].visitor_id;
                            }
                            if (vidBusca) {
                                try {
                                    const hosts = affRows.rows.map(r => r.host);
                                    const likeClauses = hosts.map((_, i) => `page_url ILIKE $${i + 2}`);
                                    const feMatch = await pool.query(
                                        `SELECT page_url FROM funnel_events
                                          WHERE visitor_id = $1 AND (${likeClauses.join(' OR ')})
                                            AND page_url NOT ILIKE '%/upsell/%'
                                          ORDER BY created_at ASC LIMIT 1`,
                                        [vidBusca, ...hosts.map(h => `%${h}%`)]
                                    ).catch(() => ({ rows: [] }));
                                    if (feMatch.rows.length) {
                                        const matchedUrl = feMatch.rows[0].page_url;
                                        aff = affRows.rows.find(r => matchedUrl.includes(r.host)) || null;
                                    }
                                } catch (_m) { /* fail-open */ }
                            }
                            // Ainda sem match: usa o domínio de MAIOR USO do afiliado
                            // (mais eventos de funil), em vez do primeiro da query sem ORDER BY.
                            if (!aff && affRows.rows.length > 1) {
                                const contagem = await Promise.all(affRows.rows.map(async (r) => {
                                    const q = await pool.query(
                                        `SELECT COUNT(*) n FROM funnel_events WHERE page_url ILIKE $1
                                          AND page_url NOT ILIKE '%/upsell/%'`, [`%${r.host}%`]
                                    ).catch(() => ({ rows: [{ n: 0 }] }));
                                    return { host: r.host, n: Number((q.rows[0] || {}).n || 0) };
                                }));
                                contagem.sort((a, b) => b.n - a.n);
                                if (contagem.length && contagem[0].n > 0) {
                                    aff = affRows.rows.find(r => r.host === contagem[0].host) || null;
                                    console.log(`📸 CAPI CATCH-UP: sem visitante; domínio por maior uso = ${contagem[0].host} (${contagem[0].n} eventos)`);
                                }
                            }
                            if (!aff && affRows.rows.length === 1) aff = affRows.rows[0];
                            if (aff) {
                                capiOptions.pixelIds = [aff.pixel_id];
                                capiOptions.accessToken = aff.pixel_token;
                                capiOptions.pixelName = 'pixel do afiliado';
                                eventSourceUrl = `https://${aff.host}/`;
                                domainPixelResolved = true;
                                console.log(`📸 CAPI CATCH-UP: Afiliado ${affCode} -> ${aff.host} -> pixel ${aff.pixel_id} (sem page_url)`);
                            }
                        }
                    }
                } catch (_affErr2) { /* fail-open */ }

                // Sem page_url: o plan.code do checkout identifica o gestor (cada
                // domínio de gestor tem códigos próprios) e, com ele, o pixel.
                try {
                    if (!domainPixelResolved) {
                        const rd = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                        const ge = require('./gestor-domains').gestorForPlanCode(rd && rd.plan && rd.plan.code);
                        if (ge && ge.pixel && ge.pixel.id && ge.pixel.token) {
                            capiOptions.pixelIds = [ge.pixel.id];
                            capiOptions.accessToken = ge.pixel.token;
                            capiOptions.pixelName = ge.pixel.name || null;
                            capiOptions.extraPixels = ge.extraPixels || [];
                            eventSourceUrl = `https://${ge.hosts[0]}/`;
                            domainPixelResolved = true;
                            console.log(`📸 CAPI CATCH-UP: plan.code ${rd.plan.code} -> gestor ${ge.gestor} pixel ${ge.pixel.id}`);
                        }
                    }
                } catch (_ep) { /* fail-open */ }

                // Produto "| 2027" só é vendido em domínio de gestor. Sem page_url pra
                // descobrir o host, ia pro pixel global antigo (GRAM SPY / SPY INGLES).
                try {
                    if (!domainPixelResolved && /\|\s*2027\s*$/.test(productName || '')) {
                        const gd = require('./gestor-domains');
                        const funil = instaProduct ? 'instagram' : 'whatsapp';
                        const mirrorIds = new Set(require('./capi-mirror').list().map(m => m.id));
                        const ge = gd.pixelEntryForFunnel(funil, mirrorIds);
                        if (ge) {
                            capiOptions.pixelIds = [ge.pixel.id];
                            capiOptions.accessToken = ge.pixel.token;
                            capiOptions.pixelName = ge.pixel.name || null;
                            eventSourceUrl = `https://${ge.hosts[0]}/${funil}/${String(funnelLanguage || 'en').toLowerCase()}/`;
                            console.log(`📸 CAPI CATCH-UP: Produto 2027 sem domínio -> pixel do gestor ${ge.pixel.id}`);
                        }
                    }
                } catch (_e2) { /* fail-open */ }

                // Pixel por BM (escopado): lead.ad_pixel (do ?px) vence, se válido no pool.
                try {
                    if (rawVid) {
                        const pxPool = require('./cloak-pixel-pool');
                        const lr = await pool.query(`SELECT ad_pixel FROM (SELECT ad_pixel, created_at FROM leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '' UNION ALL SELECT ad_pixel, created_at FROM insta_stalker_leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '') x ORDER BY created_at DESC LIMIT 1`, [rawVid]).catch(() => ({ rows: [] }));
                        const pxp = pxPool.resolve(lr.rows[0] && lr.rows[0].ad_pixel, instaProduct ? 'instagram' : 'whatsapp');
                        if (pxp && pxp.id && pxp.token) {
                            capiOptions.pixelIds = [pxp.id];
                            capiOptions.accessToken = pxp.token;
                            capiOptions.pixelName = pxp.name || null;
                            console.log(`📸 CAPI CATCH-UP: BM px ${pxp.id} (${pxp.name || '-'})`);
                        }
                    }
                } catch (_e3) { /* fail-open */ }

                if (applyVireonCapiPixel(capiOptions, productName, productCode, tx.raw_data)) {
                    if (!/\/dfc(\/|$)/i.test(eventSourceUrl) && !/vireon/i.test(eventSourceUrl)) {
                        eventSourceUrl = 'https://vireonprotocol.pro/dfc/';
                    }
                    console.log(`📸 CAPI CATCH-UP: Vireon -> pixel ${VIREON_PIXEL.id}`);
                }
                
                // Funis BR (pixel dedicado BR, ex.: instatrack/zaptrack): reportar o
                // Purchase em BRL com o valor REAL em reais — sem a conversão ×0.18 pra
                // USD. Casa com a página e o InitiateCheckout (ambos em R$) e evita o
                // ROAS em dólar na Meta. Escopo preciso: só quando o pixel final é o BR.
                // Reversível/ajustável por env CAPI_BRL_PIXELS (CSV de ids).
                try {
                    const brlPixels = (process.env.CAPI_BRL_PIXELS || '1814732729676697')
                        .split(',').map(s => s.trim()).filter(Boolean);
                    const finalPixel = String((capiOptions.pixelIds && capiOptions.pixelIds[0]) || '');
                    if (finalPixel && brlPixels.includes(finalPixel)) {
                        fbCustomData.value = Math.round(rawValue * 100) / 100;
                        fbCustomData.currency = 'BRL';
                        console.log(`💱 CAPI: pixel BR ${finalPixel} -> Purchase em R$${fbCustomData.value} (BRL, sem conversão)`);
                    }
                } catch (_eBRL) { /* fail-open: mantém USD */ }

                // ── Decisão de SKIP por produto do LoveTrack ────────────────
                // Produto cujo Purchase/Google sai do lovetrack-web (banco separado)
                // não deve ser duplicado aqui. Exceção: quando um pixel de AFILIADO
                // foi resolvido, o Purchase é do domínio dele e nunca passou pelo
                // LoveTrack — aí envia. Sem pixel de afiliado, mantém o skip.
                let apenasAfiliado = false;
                try {
                    const pcode = String(tx.tx_pcode || productCode || '').toUpperCase();
                    apenasAfiliado = !!domainPixelResolved;
                    if (pcode && LOVETRACK_SKIP_CODES.includes(pcode) && !apenasAfiliado) {
                        console.log(`⏭️ CAPI CATCH-UP: ${transactionId} (${pcode}) é produto do LoveTrack e não resolveu pixel de afiliado — skip`);
                        continue;
                    }
                } catch (_skip) { /* fail-open: envia */ }

                // ── Sinal pago de Meta (alinhado à Utmify) ──────────────────
                // No pixel PRÓPRIO do afiliado, a venda já é tráfego pago daquele
                // domínio: não exige _fbc/UTM (o funil manda só _fbp e a venda era
                // descartada como orgânica). Nos pixels de produtor/global, mantém o
                // critério — senão venda de e-mail infla a campanha.
                if (!apenasAfiliado && !hasPaidMetaSignal(inheritedAttr)) {
                    console.log(`🚫 CAPI CATCH-UP: Skipping ${transactionId} — no paid Meta signal (email/organic)`);
                    await markCapiSkipped(pool, {
                        transactionId, email, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_not_meta',
                    });
                    continue;
                }

                // SEND Purchase event
                console.log(`📤 CAPI CATCH-UP: Sending Purchase for ${email} (tx: ${transactionId}, value: ${fbCustomData.currency} ${fbCustomData.value}, lang: ${funnelLanguage})...`);
                const purchaseResults = await sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, purchaseEventId, capiOptions);

                // Espelho: mesma compra (mesmo event_id) vai pros pixels reserva.
                // Não bloqueia nem entra no capi_purchase_logs.
                try {
                    const sentTo = new Set((purchaseResults || []).map(r => String(r.pixel)));
                    const capiMirror = require('./capi-mirror');
                    for (const m of capiMirror.list()) {
                        if (sentTo.has(m.id) || !capiMirror.covers(m, productName)) continue;
                        sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, purchaseEventId,
                            { ...capiOptions, pixelIds: [m.id], accessToken: m.token, pixelName: m.name || null })
                            .then(r => console.log(`🪞 CAPI MIRROR: ${transactionId} -> ${m.id} ${(r && r[0] && r[0].success) ? 'ok' : 'falhou'}`))
                            .catch(e => console.error(`🪞 CAPI MIRROR ${m.id} erro:`, e.message));
                    }
                } catch (_eM) { /* espelho nunca derruba o envio principal */ }

                // TikTok Events API — fire-and-forget, isolado do Meta CAPI
                try {
                    const _ttHost = (() => { try { return new URL(eventSourceUrl).hostname; } catch(_){ return ''; } })();
                    const _ttDom = require('./afiliado-dominio').aplicarTiktok(_ttHost);
                    if (_ttDom) {
                        const _ttEvt = require('./tiktok-events');
                        _ttEvt.sendPurchase({
                            pixelId: _ttDom.pixelId, accessToken: _ttDom.accessToken,
                            transactionId, email,
                            phone: fbUserData.phone || tx.phone, value: fbCustomData.value,
                            currency: fbCustomData.currency, url: eventSourceUrl,
                            ip: fbUserData.ip, userAgent: fbUserData.userAgent,
                            externalId: fbUserData.externalId || leadData?.visitor_id,
                        }).then(r => console.log(`🎵 TikTok CATCH-UP: ${transactionId} -> ${_ttDom.pixelId} ${r.ok ? 'ok' : 'falhou'}`))
                          .catch(e => console.error(`🎵 TikTok CATCH-UP erro: ${e.message}`));
                    }
                } catch (_ttErr) { /* TikTok nunca derruba o CAPI */ }
                
                // Determine success
                const firstResult = purchaseResults[0] || {};
                const capiSuccess = firstResult.success === true;
                const fbEventsReceived = firstResult.result?.events_received || 0;
                const pixelId = firstResult.pixel || '';
                const pixelName = capiOptions.pixelName
                    || pixelNameForId(pixelId)
                    || (tinderProduct
                    ? (TINDER_PIXELS.en?.name || 'TINDER SPY - INGLES')
                    : instaProduct
                    ? (process.env['INSTA_PIXEL_ID_' + instaLang] ? `GRAM SPY ${instaLang}` : (INSTA_PIXELS.en?.name || 'GRAM SPY - 2026'))
                    : (funnelLanguage === 'es' ? 'PIXEL SPY ESPANHOL' : '[PABLO NOVO] - [SPY INGLES]'));
                
                // Attribution data
                const purchaseAttrData = {
                    hasEmail: !!email,
                    hasFbc: !!fbUserData.fbc,
                    hasFbp: !!fbUserData.fbp,
                    hasIp: !!fbUserData.ip,
                    hasUa: !!fbUserData.userAgent,
                    hasExternalId: !!(leadData?.visitor_id),
                    hasCountry: !!(leadData?.country_code || ppCustomer.country),
                    hasPhone: !!(leadData?.whatsapp || tx.phone),
                    leadFound: !!leadData
                };
                
                console.log(`📤 CAPI CATCH-UP: Result for ${email}: ${capiSuccess ? '✅ SUCCESS' : '❌ FAILED'} (events_received: ${fbEventsReceived})`);
                
                // Save to capi_purchase_logs (ON CONFLICT prevents duplicate entries)
                try {
                    await pool.query(`
                        INSERT INTO capi_purchase_logs (
                            transaction_id, email, product, value, currency,
                            funnel_language, funnel_source, event_source_url, event_id,
                            pixel_id, pixel_name,
                            has_email, has_fbc, has_fbp, has_ip, has_user_agent,
                            has_external_id, has_country, has_phone, lead_found,
                            capi_success, capi_response, fb_events_received, match_method
                        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
                        ON CONFLICT (transaction_id) DO NOTHING
                    `, [
                        transactionId, email, productName,
                        fbCustomData.value, fbCustomData.currency,
                        funnelLanguage, funnelSource, eventSourceUrl, purchaseEventId,
                        pixelId, pixelName,
                        purchaseAttrData.hasEmail, purchaseAttrData.hasFbc, purchaseAttrData.hasFbp,
                        purchaseAttrData.hasIp, purchaseAttrData.hasUa,
                        purchaseAttrData.hasExternalId, purchaseAttrData.hasCountry,
                        purchaseAttrData.hasPhone, purchaseAttrData.leadFound,
                        capiSuccess, JSON.stringify(purchaseResults), fbEventsReceived, matchMethod
                    ]);
                } catch (logErr) {
                    console.error(`CAPI CATCH-UP: Error saving log for ${transactionId}:`, logErr.message);
                }
                
                if (capiSuccess) sent++;
                else failed++;
                
                // Small delay between CAPI calls to avoid rate limits
                await new Promise(resolve => setTimeout(resolve, 500));
                
            } catch (txErr) {
                console.error(`CAPI CATCH-UP: Error processing tx ${tx.transaction_id}:`, txErr.message);
                failed++;
            }
        }
        
        console.log(`✅ CAPI CATCH-UP complete: ${sent} sent, ${failed} failed, ${missingResult.rows.length} total checked`);
        
    } catch (error) {
        console.error('❌ CAPI CATCH-UP error:', error.message);
    } finally {
        capiCatchupRunning = false;
    }
}

// Backfill fbc/fbp/visitor_id from raw_data for transactions that have it in their postback body but not in the columns
async function backfillTransactionFbcFbp() {
    try {
        console.log('🔄 Backfilling fbc/fbp/visitor_id from raw_data to transactions table...');
        const result = await pool.query(`
            SELECT transaction_id, raw_data FROM transactions
            WHERE (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL)
              AND raw_data IS NOT NULL
              AND created_at >= NOW() - INTERVAL '30 days'
        `);
        
        if (result.rows.length === 0) {
            console.log('✅ Backfill: No transactions need fbc/fbp/vid update.');
            return;
        }
        
        let updated = 0;
        for (const tx of result.rows) {
            try {
                const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                if (!rawData) continue;
                
                const venda = (rawData.venda && typeof rawData.venda === 'object') ? rawData.venda : {};
                let fbc = rawData.zs_fbc || venda.zs_fbc || rawData['zs_fbc'] || null;
                const fbp = rawData.zs_fbp || venda.zs_fbp || rawData['zs_fbp'] || null;
                const vid = rawData.vid || venda.vid || rawData['vid'] || null;
                
                // Build fbc from fbclid if not available
                if (!fbc) {
                    const fbclid = rawData.fbclid || venda.fbclid || null;
                    if (fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
                }
                
                if (fbc || fbp || vid) {
                    await pool.query(`
                        UPDATE transactions SET 
                            fbc = COALESCE(transactions.fbc, $2),
                            fbp = COALESCE(transactions.fbp, $3),
                            visitor_id = COALESCE(transactions.visitor_id, $4),
                            updated_at = NOW()
                        WHERE transaction_id = $1 AND (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL)
                    `, [tx.transaction_id, fbc, fbp, vid]);
                    updated++;
                }
            } catch (e) { /* skip individual errors */ }
        }
        
        console.log(`✅ Backfill complete: ${updated}/${result.rows.length} transactions updated with fbc/fbp/vid from raw_data.`);
    } catch (error) {
        console.error('❌ Backfill error:', error.message);
    }
}

// ==================== ENRICHMENT: auto-fill user_data from leads/funnel_events ====================
// Boosts CAPI match quality for non-Purchase events (Lead, ViewContent, InitiateCheckout, etc.).
// Only fills fields that are missing/empty in the incoming userData.
async function enrichUserDataFromLead(userData) {
    if (!userData) return userData;
    const ud = { ...userData };
    try {
        // Inclui gênero: o alvo é escolhido cedo no funil, então mesmo eventos pós-
        // captura (Lead/IC/ATC) precisam buscar o lead p/ derivar o gênero do comprador.
        const hasCore = !!(ud.email && ud.phone && ud.firstName && ud.country && ud.gender && ud.city && ud.state && (ud.fbc || ud.fbp));
        if (hasCore) return ud;

        // Ordem: visitor_id > e-mail. Sem busca por final de telefone: no funil de
        // WhatsApp o telefone do navegador pode ser o do ALVO e casaria o lead errado.
        const visitorId = Array.isArray(ud.externalId) ? ud.externalId[0] : ud.externalId;
        const LEAD_COLS = `email, name, ip_address, user_agent, fbc, fbp, country, country_code, city, state, target_gender`;

        let leadRow = null;

        if (visitorId) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, zip, whatsapp, target_phone, referrer
                 FROM leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`,
                [String(visitorId)]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }
        if (!leadRow && visitorId) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, phone AS whatsapp
                   FROM insta_stalker_leads
                  WHERE visitor_id = $1 AND (email IS NOT NULL OR phone IS NOT NULL)
                  ORDER BY created_at DESC LIMIT 1`,
                [String(visitorId)]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }
        if (!leadRow && ud.email) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, zip, whatsapp, target_phone, referrer
                 FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                [ud.email]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }
        if (!leadRow && ud.email) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, phone AS whatsapp
                   FROM insta_stalker_leads WHERE email = $1 ORDER BY created_at DESC LIMIT 1`,
                [ud.email]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }

        if (!leadRow && visitorId) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, COALESCE(phone_number, phone) AS whatsapp, referrer
                   FROM tinder_spy_leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`,
                [String(visitorId)]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }
        if (!leadRow && ud.email) {
            const r = await pool.query(
                `SELECT ${LEAD_COLS}, COALESCE(phone_number, phone) AS whatsapp, referrer
                   FROM tinder_spy_leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                [ud.email]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }

        // If still nothing, try funnel_events (fbc/fbp/ip/ua via visitor_id)
        if (!leadRow && visitorId) {
            const r = await pool.query(
                `SELECT fbc, fbp, ip_address, user_agent
                 FROM funnel_events WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                 ORDER BY created_at DESC LIMIT 1`,
                [String(visitorId)]
            );
            if (r.rows.length > 0) leadRow = r.rows[0];
        }

        if (leadRow) {
        if (!ud.email && leadRow.email) ud.email = leadRow.email;
        if (!ud.firstName && leadRow.name) ud.firstName = leadRow.name;
        // O telefone digitado no formulário vence o do navegador (que pode ser o do
        // alvo). Lead cujo "whatsapp" é igual ao target_phone gravou o alvo: ignora.
        const digits = (v) => String(v || '').replace(/\D/g, '');
        const targetDigits = digits(leadRow.target_phone);
        if (targetDigits && digits(ud.phone) === targetDigits) ud.phone = null;
        const leadPhone = digits(leadRow.whatsapp);
        if (leadPhone.length >= 7 && leadPhone !== targetDigits) ud.phone = leadRow.whatsapp;
        if (!ud.fbc && leadRow.fbc) ud.fbc = leadRow.fbc;
        if (!ud.fbp && leadRow.fbp) ud.fbp = leadRow.fbp;
        if (!ud.ip && leadRow.ip_address) ud.ip = leadRow.ip_address;
        if (!ud.userAgent && leadRow.user_agent) ud.userAgent = leadRow.user_agent;
        if (!ud.country && (leadRow.country_code || leadRow.country)) ud.country = leadRow.country_code || leadRow.country;
        if (!ud.city && leadRow.city) ud.city = leadRow.city;
        if (!ud.state && leadRow.state) ud.state = leadRow.state;
        if (!ud.zip && leadRow.zip) ud.zip = leadRow.zip;
        // Gênero do comprador = oposto do alvo que ele informou no funil.
        if (!ud.gender && leadRow.target_gender) ud.gender = genderFromTarget(leadRow.target_gender);
        if (!ud.referrer && leadRow.referrer) ud.referrer = leadRow.referrer;
        }

        // Cidade/estado/país pelo IP (offline, grátis) quando ainda faltam — vale até
        // pra PageView/ViewContent sem lead, onde só o IP existe.
        if ((!ud.city || !ud.state || !ud.country) && ud.ip) {
            try {
                const g = require('./geolocation').getGeoLocal(ud.ip);
                if (g) {
                    if (!ud.country && g.country_code) ud.country = g.country_code;
                    if (!ud.city && g.city) ud.city = g.city;
                    if (!ud.state && g.state) ud.state = g.state;
                }
            } catch (_e) { /* non-blocking */ }
        }
    } catch (e) {
        // Non-blocking
    }
    return ud;
}

module.exports = {
    hashData,
    stripDiacritics,
    normalizeAlpha,
    normalizeCountry,
    normalizePhone,
    normalizeGender,
    genderFromTarget,
    enrichLeadFromInsta,
    fillGeoFromIP,
    getPixelsForLanguage,
    sendToFacebookCAPI,
    sendMissingCAPIPurchases,
    backfillTransactionFbcFbp,
    enrichUserDataFromLead,
    sanitizeEventSourceUrl,
    pixelNameForId,
    applyVireonCapiPixel,
    isVireonProduct,
    LOVETRACK_SKIP_CODES,
};
