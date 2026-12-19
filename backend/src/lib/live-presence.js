'use strict';

/**
 * live-presence — quem está no funil AGORA (memória + histórico por minuto).
 * ========================================================================
 *
 * Alimentado por:
 *  - POST /api/t/p         beacon de presença (zspy-live.js, injetado em toda
 *                          página de funil pelo live-inject) — a cada 15s;
 *  - POST /api/t/event     eventos de estágio (zspy-stage/funnel-tracker) —
 *                          atualizam a página na hora e entram no feed;
 *  - POST /api/t/heartbeat heartbeat legado do funnel-tracker (30s);
 *  - postback PerfectPay   compra aprovada (pushPurchase) → feed + KPI.
 *
 * Lido por GET /api/admin/live/snapshot (painel /ao-vivo).
 *
 * Decisões:
 *  - Presença é memória só (Render roda 1 instância; reinício refaz em ~15s).
 *    O que vai pro Postgres é só o histórico agregado por minuto
 *    (live_presence_minutes), pra ver padrão de 24h e sobreviver a redeploy.
 *  - Funil/idioma vem do HOST quando é domínio direto (kidshield → insta-en…),
 *    porque o JS do funil detecta pelo path e, na raiz, erra. Senão, pelo path
 *    (/instagram/en, /whatsapp/es, /ingles/…), depois página+cliente.
 *  - Geo: geoip-lite offline (<1ms), resolvido uma vez por visitante. IP nunca
 *    sai daqui (não vai pro snapshot).
 *  - Bot: mesma régua do cloaker (isBot/isMetaIP) + sem UA. Marca, não exclui —
 *    o painel decide o que mostrar.
 *  - "Saiu" (pagehide/aba oculta) não remove na hora: marca leaveAt e some após
 *    LEAVE_GRACE_MS se não voltar — evita piscar na troca de página.
 */

let geoip = null;
try { geoip = require('geoip-lite'); } catch (_) { geoip = null; }
let botCheck = { isBot: () => false, isMetaIP: () => false };
try { const c = require('../middleware/cloaking'); if (c.isBot && c.isMetaIP) botCheck = c; } catch (_) { /* segue sem */ }
let pool = null;
try { pool = require('../database'); } catch (_) { pool = null; }
// Fallback online (ipinfo/barricada, com cache de 30 min) quando o geoip-lite
// não conhece o IP — mesmo serviço que o CAPI já usa. Só pra quem ficou sem geo.
let geoOnline = null;
try { geoOnline = require('../services/geolocation').getDetailedGeoFromIP; } catch (_) { geoOnline = null; }
const geoPending = new Set();

const TIMEOUT_MS = 60 * 1000;        // 4 beacons de 15s perdidos = saiu
const LEAVE_GRACE_MS = 12 * 1000;    // pagehide sem volta em 12s = saiu
const EVENTS_MAX = 120;              // feed
const HISTORY_STEP_MS = 10 * 1000;   // 1 ponto a cada 10s (30 min, memória)
const HISTORY_MAX = 180;
const MINUTE_MS = 60 * 1000;         // histórico 24h no banco
const DAY_MAX = 24 * 60;
const VISITORS_MAX = 5000;           // trava de segurança
const PURCHASES_KEEP_MS = 24 * 60 * 60 * 1000;
const RECENT_MS = 30 * 60 * 1000;    // janela do fluxo (Sankey)

const visitors = new Map();          // vid -> record
const events = [];                   // ring (mais novo no fim)
const history = [];                  // [{t, n}] 30 min
let day = [];                        // [{t, n, h}] 24h por minuto (h = humanos)
const purchases = [];                // [{t, tx, funnel, value, currency, ...}] 24h
const seenTx = new Set();
let directDomains = {};              // host -> dir (DIRECT_FUNNEL_DOMAINS do server.js)

// Eventos auxiliares que não representam etapa do funil (não entram no feed).
// Inclui a telemetria técnica das páginas (ig_step_shown, ig_lookup, ig_fetch_done,
// phone_focus…): atualiza a presença, mas não vira "etapa" no painel.
const AUX_EVENTS = new Set(['time_on_page', 'scroll_depth', 'heartbeat', 'exit_intent', 'page_view', 'presence', 'phone_focus']);
const AUX_RE = /^(ig_|rec_|perf_|vsl_|video)/i;
const isAux = ev => AUX_EVENTS.has(ev) || AUX_RE.test(ev);

const FOLDER_LANG = {
    ingles: 'en', espanhol: 'es', 'espanhol-iso': 'es', portugues: 'pt',
    frances: 'fr', italiano: 'it', alemao: 'de',
};

// Último recurso quando o host não está em DIRECT_FUNNEL_DOMAINS (env do Render
// é a fonte da verdade; isto só evita "outro" se a env estiver incompleta).
const KNOWN_DIRECT = {
    'kidshield.online': 'insta-en', 'sentrynest.online': 'insta-es',
    'guardnest.online': 'whatsapp-en', 'keepnest.online': 'whatsapp-es',
};

// Páginas que só existem em um dos funis — inferem o canal quando host e path
// não dizem nada (ex.: domínio novo servido na raiz).
const INSTA_PAGES = new Set(['analyzing', 'direct', 'feed2716', 'lead-capture', 'chat-1', 'chat-2', 'chat-3', 'chat-4', 'chat-5']);
const WA_PAGES = new Set(['phone', 'account', 'conversas', 'cta-unified', 'landing', 'bridge', 'dashboard', 'login']);

// Países esperados por idioma do funil. Fora disso = "fora do alvo" (não é bot,
// mas provavelmente não é o público do anúncio: VPN, clique acidental, farm).
const TARGET_CC = {
    en: new Set(['US', 'CA', 'GB', 'AU', 'NZ', 'IE']),
    es: new Set(['MX', 'AR', 'CO', 'CL', 'PE', 'EC', 'VE', 'GT', 'CR', 'PA', 'DO', 'UY', 'PY', 'BO', 'HN', 'SV', 'NI', 'CU', 'PR', 'ES', 'US']),
    pt: new Set(['BR', 'PT', 'AO', 'MZ']),
    fr: new Set(['FR', 'CA', 'BE', 'CH', 'LU', 'MC', 'MA', 'DZ', 'TN', 'SN', 'CI', 'CM']),
    it: new Set(['IT', 'CH', 'SM']),
    de: new Set(['DE', 'AT', 'CH', 'LI', 'LU']),
};

// Prefixos de rota que antecedem o arquivo da página. Tirados antes de nomear a
// página, senão a raiz do funil vira "en" (/whatsapp/en/) ou o código do slug
// (/instagram/u/1u2ot9z/) em vez de "index".
const ROUTE_PREFIXES = [
    /^\/aff\/(?:whatsapp|insta-stalker|tinder-spy|snap-stalker|credits)\/[a-z]{2}(?:-iso)?/,
    /^\/(?:instagram|insta-stalker)\/(?:u|ue)\/[^/]+/,
    /^\/(?:instagram|insta-stalker)\/[a-z]{2}(?:-iso)?/,
    /^\/insta-[a-z]{2}/,
    /^\/whatsapp\/(?:u|ue)\/[^/]+/,
    /^\/whatsapp\/[a-z]{2}/,
    /^\/(?:ingles|espanhol|espanhol-iso|portugues|frances|italiano|alemao)/,
    /^\/(?:report-[a-z]+|vw\/[^/]+)/,
];

function setDirectDomains(map) { directDomains = map || {}; }

function cleanHost(h) {
    return String(h || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
}

function parseUrl(url) {
    try { const u = new URL(url); return { host: cleanHost(u.hostname), path: (u.pathname || '/').toLowerCase() }; }
    catch (_) { return { host: '', path: '/' }; }
}

// "…/light/phone.html" -> "phone"; raiz do funil -> "index"; "…/upsell/up1/" -> "upsell/up1"
function pageOf(path) {
    let p = String(path || '/').toLowerCase();
    for (const re of ROUTE_PREFIXES) { if (re.test(p)) { p = p.replace(re, ''); break; } }
    p = p.replace(/^\/light(?=\/|$)/, '').replace(/\/+$/, '');
    const segs = p.split('/').filter(Boolean);
    const last = (segs.pop() || '').replace(/\.html?$/, '');
    if (!last || last === 'index') return 'index';
    const prev = segs[segs.length - 1];
    if (prev === 'upsell' || prev === 'quiz' || prev === 'recovery' || prev === 'remarketing' || prev === 'refund') return prev + '/' + last;
    return last;
}

// dir do DIRECT_FUNNEL_DOMAINS -> chave canônica (insta-en, whatsapp-es…)
function funnelFromDir(dir) {
    const d = String(dir || '');
    let m = d.match(/^insta-stalker\/([a-z]{2})/);
    if (m) return 'insta-' + m[1];
    m = d.match(/^perfectpay\/([a-z-]+)/);
    if (m && FOLDER_LANG[m[1]]) return 'whatsapp-' + FOLDER_LANG[m[1]];
    return null;
}

function funnelFromPath(path) {
    const p = String(path || '/');
    // /aff/{canal}/{idioma}/... — réplica sob prefixo único.
    let m = p.match(/^\/aff\/(insta-stalker|tinder-spy|snap-stalker|whatsapp|credits)\/([a-z]{2})(?:-iso)?(?:\/|$)/);
    if (m) {
        const canal = m[1];
        const lang = m[2];
        if (canal === 'whatsapp' || canal === 'credits') return 'whatsapp-' + lang;
        if (canal === 'tinder-spy') return 'tinder-en';
        return 'insta-' + lang;
    }
    m = p.match(/^\/(?:instagram|insta-stalker)\/(u|ue|us|[a-z]{2}(?:-iso)?)(?:\/|$)/);
    if (m) {
        const k = m[1];
        if (k === 'u' || k === 'us') return 'insta-en';
        if (k === 'ue') return 'insta-es';
        return 'insta-' + k.slice(0, 2);
    }
    m = p.match(/^\/insta-([a-z]{2})(?:\/|$)/);
    if (m) return 'insta-' + m[1];
    m = p.match(/^\/(?:report-|vw\/)/);
    if (m) return 'insta-en';
    m = p.match(/^\/whatsapp\/(u|ue|[a-z]{2})(?:\/|$)/);
    if (m) return 'whatsapp-' + (m[1] === 'u' ? 'en' : m[1] === 'ue' ? 'es' : m[1]);
    m = p.match(/^\/([a-z-]+)(?:\/|$)/);
    if (m && FOLDER_LANG[m[1]]) return 'whatsapp-' + FOLDER_LANG[m[1]];
    return null;
}

function resolveFunnel(host, path, clientFunnel) {
    const dir = directDomains[host];
    if (dir) { const f = funnelFromDir(dir); if (f) return f; }
    if (KNOWN_DIRECT[host]) return KNOWN_DIRECT[host];
    const byPath = funnelFromPath(path);
    if (byPath) return byPath;
    const c = String(clientFunnel || '').toLowerCase();
    const cm = c.match(/^(insta|whatsapp)-([a-z]{2})$/);
    // Canal pela página (só existe num funil) + idioma do cliente, se houver.
    const pg = pageOf(path);
    if (INSTA_PAGES.has(pg)) return 'insta-' + (cm ? cm[2] : 'en');
    if (WA_PAGES.has(pg)) return 'whatsapp-' + (cm ? cm[2] : 'en');
    if (cm) return c;
    return 'outro';
}

function langOf(funnel) { const m = String(funnel || '').match(/-([a-z]{2})$/); return m ? m[1] : null; }

function offTarget(funnel, cc) {
    if (!cc || cc === '??') return false;
    const set = TARGET_CC[langOf(funnel)];
    return set ? !set.has(cc) : false;
}

function deviceOf(ua) {
    const u = String(ua || '');
    if (/iPhone|iPad|iPod/i.test(u)) return 'ios';
    if (/Android/i.test(u)) return 'android';
    if (/Mobi/i.test(u)) return 'mobile';
    if (!u) return 'outro';
    return 'desktop';
}

function botOf(ip, ua) {
    try {
        if (!ua) return 'sem_ua';
        if (botCheck.isMetaIP(cleanIp(ip))) return 'meta_ip';
        if (botCheck.isBot(ua)) return 'ua_bot';
    } catch (_) { /* nunca derruba */ }
    return null;
}

function cleanIp(ip) {
    let s = String(ip || '').trim();
    if (s.startsWith('::ffff:')) s = s.slice(7);
    return s;
}

function geoOf(ip) {
    if (!geoip) return null;
    const s = cleanIp(ip);
    if (!s || s === '::1' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s)) return null;
    try {
        const g = geoip.lookup(s);
        if (!g || !g.country) return null;
        const ll = Array.isArray(g.ll) ? g.ll : null;
        return {
            cc: String(g.country).toUpperCase(),
            region: g.region || null,
            city: g.city || null,
            lat: ll ? Number(ll[0]) : null,
            lon: ll ? Number(ll[1]) : null,
        };
    } catch (_) { return null; }
}

// Prefixo do IP (2 grupos) pra diagnosticar "Desconhecido" no painel — nunca o IP inteiro.
function ipHint(ip) {
    const s = cleanIp(ip);
    if (!s) return null;
    if (s.includes(':')) return s.split(':').slice(0, 2).join(':') + ':…';
    return s.split('.').slice(0, 2).join('.') + '.…';
}

function isPublicIp(ip) {
    const s = cleanIp(ip);
    return !!s && s !== '::1' && !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s);
}

// Resolve geo online em segundo plano e preenche o registro quando chegar.
function resolveGeoOnline(r, ip) {
    if (!geoOnline || !isPublicIp(ip) || r.cc || geoPending.has(r.vid)) return;
    geoPending.add(r.vid);
    Promise.resolve()
        .then(() => geoOnline(ip))
        .then(g => {
            if (!g) return;
            const cc = g.country_code || (g.country && String(g.country).length === 2 ? g.country : null);
            if (!cc) return;
            r.cc = String(cc).toUpperCase();
            r.city = g.city || r.city || null;
            r.region = g.state || r.region || null;
            if (g.latitude != null && g.longitude != null) { r.lat = Number(g.latitude); r.lon = Number(g.longitude); }
            r.geo_src = 'online';
        })
        .catch(() => {})
        .finally(() => geoPending.delete(r.vid));
}

function utmOf(url) {
    try {
        const u = new URL(url);
        return {
            utm_source: u.searchParams.get('utm_source') || null,
            utm_campaign: u.searchParams.get('utm_campaign') || null,
            utm_content: u.searchParams.get('utm_content') || null,
        };
    } catch (_) { return { utm_source: null, utm_campaign: null, utm_content: null }; }
}

function shortId(vid) {
    const s = String(vid || '');
    return s.length > 10 ? s.slice(0, 6) + '…' + s.slice(-4) : s;
}

/**
 * touch — registra/atualiza presença.
 * @param {string} vid
 * @param {object} d  { page_url, funnel, referrer, stage, leave, hidden }
 * @param {object} ctx { ip, ua, host (req.hostname) }
 * @returns record (ou null se vid vazio)
 */
function touch(vid, d, ctx) {
    if (!vid) return null;
    d = d || {}; ctx = ctx || {};
    const now = Date.now();
    const { host: urlHost, path } = parseUrl(d.page_url);
    const host = urlHost || cleanHost(ctx.host);
    const funnel = resolveFunnel(host, path, d.funnel);
    const page = d.page_url ? pageOf(path) : null;

    let r = visitors.get(vid);
    if (!r) {
        if (visitors.size >= VISITORS_MAX) sweep(now);
        if (visitors.size >= VISITORS_MAX) return null;
        const g = geoOf(ctx.ip);
        const utm = utmOf(d.page_url);
        r = {
            vid, firstSeen: now, lastSeen: now, leaveAt: null,
            host, funnel, page: page || 'index', path, pageSince: now, stage: d.stage || null,
            device: deviceOf(ctx.ua),
            bot: botOf(ctx.ip, ctx.ua),
            cc: g ? g.cc : null, region: g ? g.region : null, city: g ? g.city : null,
            lat: g ? g.lat : null, lon: g ? g.lon : null,
            ip_hint: ipHint(ctx.ip), geo_src: g ? 'local' : null,
            referrer: d.referrer ? String(d.referrer).slice(0, 200) : null,
            utm_source: utm.utm_source, utm_campaign: utm.utm_campaign, utm_content: utm.utm_content,
            steps: 0,
            pages: [page || 'index'], // trilha de páginas (sem repetição consecutiva) — Sankey dos últimos 30 min
            bought: false,
        };
        visitors.set(vid, r);
        if (!g) resolveGeoOnline(r, ctx.ip);
    }

    if (d.leave || d.hidden) {
        // marca saída; só some depois da carência (ver isActive)
        if (!r.leaveAt) r.leaveAt = now;
        return r;
    }

    r.lastSeen = now;
    r.leaveAt = null;
    if (host) r.host = host;
    if (funnel && funnel !== 'outro') r.funnel = funnel;
    if (page && page !== r.page) {
        r.page = page; r.path = path; r.pageSince = now;
        if (r.pages[r.pages.length - 1] !== page) { r.pages.push(page); if (r.pages.length > 40) r.pages.shift(); }
    }
    if (d.stage) r.stage = d.stage;
    if (!r.cc && ctx.ip) {
        const g = geoOf(ctx.ip);
        if (g) { r.cc = g.cc; r.region = g.region; r.city = g.city; r.lat = g.lat; r.lon = g.lon; r.geo_src = 'local'; }
        else resolveGeoOnline(r, ctx.ip);
        if (!r.ip_hint) r.ip_hint = ipHint(ctx.ip);
    }
    if (!r.bot && ctx.ua) r.bot = botOf(ctx.ip, ctx.ua);
    if (!r.utm_source && d.page_url) {
        const u = utmOf(d.page_url);
        r.utm_source = u.utm_source; r.utm_campaign = r.utm_campaign || u.utm_campaign; r.utm_content = r.utm_content || u.utm_content;
    }
    return r;
}

function pushToFeed(ev) {
    events.push(ev);
    if (events.length > EVENTS_MAX) events.splice(0, events.length - EVENTS_MAX);
}

/** Evento de etapa (de /api/t/event). Ignora auxiliares. */
function pushEvent(vid, event, d, ctx) {
    const ev = String(event || '').trim();
    if (!ev) return;
    if (isAux(ev)) { touch(vid, d, ctx); return; }
    const r = touch(vid, d, ctx);
    if (r) r.steps++;
    const pu = parseUrl(d && d.page_url);
    pushToFeed({
        t: Date.now(),
        vid: shortId(vid),
        event: ev,
        funnel: r ? r.funnel : resolveFunnel(pu.host, pu.path, d && d.funnel),
        host: r ? r.host : pu.host,
        page: r ? r.page : pageOf(pu.path),
        cc: r ? r.cc : null,
        city: r ? r.city : null,
        region: r ? r.region : null,
        device: r ? r.device : null,
        lat: r ? r.lat : null, lon: r ? r.lon : null,
        bot: r ? !!r.bot : false,
        utm_campaign: r ? r.utm_campaign : null,
    });
}

/**
 * Compra aprovada (postback PerfectPay). Entra no feed como 'compra' com valor e
 * no KPI de vendas dos últimos 30 min. Dedupe por transação (status 10
 * "completed" chega 30 dias depois com o mesmo id e não é venda nova).
 * @param {object} p { tx, funnel, value, currency, product, product_type, cc, vid }
 */
function pushPurchase(p) {
    p = p || {};
    const tx = String(p.tx || '');
    if (!tx || seenTx.has(tx)) return;
    seenTx.add(tx);
    if (seenTx.size > 5000) { const first = seenTx.values().next().value; seenTx.delete(first); }
    const now = Date.now();
    const r = p.vid ? visitors.get(p.vid) : null;
    const rec = {
        t: now, tx,
        funnel: p.funnel || (r && r.funnel) || 'outro',
        value: Number(p.value) || 0,
        currency: p.currency || 'USD',
        product: p.product ? String(p.product).slice(0, 80) : null,
        product_type: p.product_type || null,
        cc: p.cc || (r && r.cc) || null,
        city: r ? r.city : null,
        host: r ? r.host : null,
        lat: r ? r.lat : null, lon: r ? r.lon : null,
        utm_campaign: p.utm_campaign || (r && r.utm_campaign) || null,
    };
    purchases.push(rec);
    while (purchases.length && now - purchases[0].t > PURCHASES_KEEP_MS) purchases.shift();
    if (r) { r.steps++; r.bought = true; }
    pushToFeed({
        t: now, vid: p.vid ? shortId(p.vid) : '—', event: 'compra',
        funnel: rec.funnel, host: rec.host, page: r ? r.page : 'checkout',
        cc: rec.cc, city: rec.city, region: r ? r.region : null, device: r ? r.device : null,
        lat: r ? r.lat : null, lon: r ? r.lon : null,
        bot: false, value: rec.value, currency: rec.currency, product: rec.product, product_type: rec.product_type,
        utm_campaign: rec.utm_campaign,
    });
}

function isActive(r, now) {
    if (now - r.lastSeen > TIMEOUT_MS) return false;
    if (r.leaveAt && now - r.leaveAt > LEAVE_GRACE_MS) return false;
    return true;
}

function sweep(now) {
    now = now || Date.now();
    for (const [vid, r] of visitors) {
        // mantém 30 min depois do último sinal: o Sankey "últimos 30 min" lê daqui
        if (now - r.lastSeen > RECENT_MS) visitors.delete(vid);
    }
}

function countActive(now) {
    now = now || Date.now();
    let n = 0, h = 0;
    for (const r of visitors.values()) if (isActive(r, now)) { n++; if (!r.bot) h++; }
    return { n, h };
}

// NoVSL tem uma página por etapa (index, alvo, pentest, instagram, relatorio, planos).
// Os beacons mantêm a presença e os eventos vsl_* indicam a última etapa observada;
// /painel.html no mesmo domínio não é um visitante.
const novslHistory = [];
const NOVSL_PATH = /^\/(?:(?:index|alvo|pentest|instagram|relatorio|planos)(?:\.html)?)?$/;
function inNovsl(r, now) {
    return r.host === 'novsl.lovetrackinsta.com' && NOVSL_PATH.test(r.path || '')
        && !r.bot && isActive(r, now);
}

function novslStage(event) {
    const step = String(event || '').replace(/^vsl_/, '');
    if (step === 'checkout') return 'checkout';
    if (/^(price_seen|plan|to_plans|br_|exit_|upsell_link)/.test(step)) return 'plans';
    if (/^(scan|results|email|gallery_|story_|decrypt_|voice_|intercept_)/.test(step)) return 'report';
    if (/^ig_/.test(step)) return 'instagram';
    if (/^(wa_|pentest_|gender$)/.test(step)) return 'whatsapp';
    return 'entry';
}

// Somente células de aproximadamente 1 grau. Nunca expor IP, identificador ou
// as coordenadas originais. Geolocalização ausente não é um ponto em (0,0).
function novslCell(lat, lon) {
    if (lat == null || lon == null || lat === '' || lon === '') return null;
    lat = Number(lat); lon = Number(lon);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (!lat && !lon)) return null;
    return { lat: Math.round(lat), lon: Math.round(lon) };
}

function novslSnapshot(now = Date.now()) {
    const groups = new Map(), stages = {}, countries = {};
    let total = 0, unmapped = 0;
    for (const r of visitors.values()) {
        if (!inNovsl(r, now)) continue;
        const stage = novslStage(r.stage);
        const cc = /^[A-Z]{2}$/.test(r.cc) ? r.cc : '??';
        total++;
        inc(stages, stage);
        inc(countries, cc);
        const cell = novslCell(r.lat, r.lon);
        if (!cell) { unmapped++; continue; }
        const key = `${cc}:${cell.lat}:${cell.lon}`;
        let point = groups.get(key);
        const city = r.city || r.region || '';
        if (!point) {
            point = { ...cell, cc, city, n: 0, stages: {} };
            groups.set(key, point);
        }
        if (point.city !== city) point.city = '';
        point.n++;
        inc(point.stages, stage);
    }
    return { total, unmapped, stages, countries, points: [...groups.values()],
        history: novslHistory.filter(p => now - p.t < RECENT_MS) };
}

function sampleHistory() {
    const now = Date.now();
    const c = countActive(now);
    let n = 0;
    for (const r of visitors.values()) if (inNovsl(r, now)) n++;
    novslHistory.push({ t: now, n });
    if (novslHistory.length > HISTORY_MAX) novslHistory.shift();
    history.push({ t: now, n: c.n, h: c.h });
    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    sweep(now);
}
const _timer = setInterval(sampleHistory, HISTORY_STEP_MS);
if (_timer.unref) _timer.unref();

// ── Histórico 24h por minuto (Postgres) ─────────────────────────────────────
let dayReady = false;
async function ensureDayTable() {
    if (!pool || dayReady) return dayReady;
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS live_presence_minutes (
                ts TIMESTAMPTZ PRIMARY KEY,
                total INT NOT NULL DEFAULT 0,
                humans INT NOT NULL DEFAULT 0,
                by_funnel JSONB,
                by_host JSONB
            )`);
        dayReady = true;
    } catch (e) { /* sem banco: segue só em memória */ }
    return dayReady;
}
async function loadDay() {
    if (!(await ensureDayTable())) return;
    try {
        const q = await pool.query(`SELECT ts, total, humans FROM live_presence_minutes WHERE ts >= NOW() - INTERVAL '24 hours' ORDER BY ts ASC`);
        day = q.rows.map(r => ({ t: new Date(r.ts).getTime(), n: Number(r.total || 0), h: Number(r.humans || 0) }));
    } catch (_) { /* ignora */ }
}
async function sampleMinute() {
    const now = Date.now();
    const ts = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const c = countActive(now);
    const byF = {}, byH = {};
    for (const r of visitors.values()) if (isActive(r, now)) { inc(byF, r.funnel); inc(byH, r.host || '?'); }
    if (!day.length || day[day.length - 1].t !== ts) day.push({ t: ts, n: c.n, h: c.h });
    else { day[day.length - 1].n = c.n; day[day.length - 1].h = c.h; }
    while (day.length > DAY_MAX) day.shift();
    if (!(await ensureDayTable())) return;
    try {
        await pool.query(
            `INSERT INTO live_presence_minutes (ts, total, humans, by_funnel, by_host) VALUES (to_timestamp($1/1000.0), $2, $3, $4, $5)
             ON CONFLICT (ts) DO UPDATE SET total = GREATEST(live_presence_minutes.total, EXCLUDED.total), humans = GREATEST(live_presence_minutes.humans, EXCLUDED.humans), by_funnel = EXCLUDED.by_funnel, by_host = EXCLUDED.by_host`,
            [ts, c.n, c.h, JSON.stringify(byF), JSON.stringify(byH)]
        );
        if (Math.random() < 0.02) pool.query(`DELETE FROM live_presence_minutes WHERE ts < NOW() - INTERVAL '30 days'`).catch(() => {});
    } catch (_) { /* ignora */ }
}
// Primeira amostra alinhada ao próximo minuto cheio; carga do histórico com
// atraso pequeno pra não disputar o boot com as migrações.
setTimeout(() => { loadDay().catch(() => {}); }, 8000).unref?.();
setTimeout(() => {
    sampleMinute().catch(() => {});
    const t = setInterval(() => sampleMinute().catch(() => {}), MINUTE_MS);
    if (t.unref) t.unref();
}, MINUTE_MS - (Date.now() % MINUTE_MS) + 500).unref?.();

function inc(map, key, by) { map[key] = (map[key] || 0) + (by || 1); }

function snapshot() {
    const now = Date.now();
    const act = [];
    for (const r of visitors.values()) if (isActive(r, now)) act.push(r);

    const by_funnel = {}, by_host = {}, by_country = {}, by_device = {}, by_page = {}, by_campaign = {}, pts = {};
    let bots = 0, off = 0;
    for (const r of act) {
        if (r.bot) bots++;
        if (offTarget(r.funnel, r.cc)) off++;
        inc(by_funnel, r.funnel);
        inc(by_host, r.host || '?');
        inc(by_country, r.cc || '??');
        inc(by_device, r.device || 'outro');
        const pk = r.funnel + '|' + r.page;
        if (!by_page[pk]) by_page[pk] = { funnel: r.funnel, page: r.page, n: 0 };
        by_page[pk].n++;
        const ck = r.utm_campaign || r.utm_source || '(sem UTM)';
        if (!by_campaign[ck]) by_campaign[ck] = { campaign: ck, source: r.utm_source || null, n: 0, offer: 0 };
        by_campaign[ck].n++;
        if (r.page === 'cta' || r.page === 'cta-unified') by_campaign[ck].offer++;
        if (r.lat != null && r.lon != null) {
            const k = r.lat.toFixed(1) + ',' + r.lon.toFixed(1);
            if (!pts[k]) pts[k] = { lat: r.lat, lon: r.lon, n: 0, cc: r.cc, city: r.city, region: r.region, funnels: {}, pages: {} };
            pts[k].n++;
            inc(pts[k].funnels, r.funnel);
            inc(pts[k].pages, r.page);
            if (!pts[k].city && r.city) pts[k].city = r.city;
        }
    }

    const visitorsOut = act
        .sort((a, b) => b.lastSeen - a.lastSeen)
        .slice(0, 600)
        .map(r => ({
            id: shortId(r.vid),
            vid: r.vid,
            host: r.host, funnel: r.funnel, page: r.page, stage: r.stage,
            cc: r.cc, city: r.city, region: r.region, lat: r.lat, lon: r.lon, device: r.device,
            since_s: Math.round((now - r.firstSeen) / 1000),
            idle_s: Math.round((now - r.lastSeen) / 1000),
            on_page_s: Math.round((now - (r.pageSince || r.firstSeen)) / 1000),
            steps: r.steps,
            utm_source: r.utm_source, utm_campaign: r.utm_campaign, utm_content: r.utm_content,
            bot: r.bot || null,
            ip_hint: r.ip_hint || null, // só prefixo (2 grupos) — diagnóstico de geo suspeita no painel
            geo_src: r.geo_src || null,
            off_target: offTarget(r.funnel, r.cc),
            leaving: !!r.leaveAt,
            rec: /(^|\.)zapstalker\.com$/.test(r.host || ''),
        }));

    const toArr = (o, key) => Object.entries(o).map(([k, n]) => ({ [key]: k, n })).sort((a, b) => b.n - a.n);
    const sales30 = purchases.filter(p => now - p.t <= 30 * 60 * 1000);

    // Fluxo dos últimos 30 min: trilha de páginas de cada visitante visto na janela
    // (ativo ou não). O painel mapeia página → etapa e desenha o Sankey.
    const recent = [];
    for (const r of visitors.values()) {
        if (now - r.lastSeen > RECENT_MS) continue;
        recent.push({ funnel: r.funnel, pages: r.pages, active: isActive(r, now), bot: !!r.bot, bought: !!r.bought, cc: r.cc, host: r.host, utm_campaign: r.utm_campaign });
        if (recent.length >= 1500) break;
    }

    return {
        now,
        timeout_s: TIMEOUT_MS / 1000,
        total: act.length,
        humans: act.length - bots,
        bots,
        off_target: off,
        by_funnel,
        by_host: toArr(by_host, 'host'),
        by_country: toArr(by_country, 'cc'),
        by_device,
        by_page: Object.values(by_page).sort((a, b) => b.n - a.n),
        by_campaign: Object.values(by_campaign).sort((a, b) => b.n - a.n),
        points: Object.values(pts),
        visitors: visitorsOut,
        events: events.slice(-80).reverse(),
        history: history.slice(),
        day: day.slice(),
        peak_30m: history.reduce((m, h) => Math.max(m, h.n), act.length),
        sales_30m: { n: sales30.length, value: Math.round(sales30.reduce((s, p) => s + (p.currency === 'USD' ? p.value : 0), 0) * 100) / 100 },
        sales_24h: { n: purchases.length, value: Math.round(purchases.reduce((s, p) => s + (p.currency === 'USD' ? p.value : 0), 0) * 100) / 100 },
        purchases: purchases.slice(-30).reverse(),
        recent,
    };
}

// Conta visitantes na VSL antiga (vsl.lovetrackinsta.com)
function countVslVisitors(now = Date.now()) {
    let count = 0;
    for (const record of visitors.values()) {
        if (record.host !== 'vsl.lovetrackinsta.com' || record.bot) continue;
        if (record.path !== '/' && record.path !== '/index.html') continue;
        if (isActive(record, now)) count++;
    }
    return count;
}

// Retorna Set de visitor_ids online no NoVSL agora (para cruzar com leads no painel)
function novslOnlineVids(now = Date.now()) {
    const vids = new Set();
    for (const r of visitors.values()) {
        if (inNovsl(r, now)) vids.add(r.vid);
    }
    return vids;
}

module.exports = { setDirectDomains, touch, pushEvent, pushPurchase, snapshot, countActive, countVslVisitors, resolveFunnel, pageOf, offTarget, TIMEOUT_MS };
module.exports.novslSnapshot = novslSnapshot;
module.exports.novslCell = novslCell;
module.exports.novslOnlineVids = novslOnlineVids;
