'use strict';

/**
 * live-presence — quem está no funil AGORA (memória, sem banco).
 * ================================================================
 *
 * Alimentado por três fontes, todas em admin-funnel-analytics.js:
 *  - POST /api/t/p         beacon de presença (zspy-live.js, injetado em toda
 *                          página de funil pelo live-inject) — a cada 15s;
 *  - POST /api/t/event     eventos de estágio (zspy-stage/funnel-tracker) —
 *                          atualizam a página na hora e entram no feed;
 *  - POST /api/t/heartbeat heartbeat legado do funnel-tracker (30s).
 *
 * Lido por GET /api/admin/live/snapshot (painel /ao-vivo).
 *
 * Decisões:
 *  - Memória só. O Render roda 1 instância; reinício zera e o mapa se refaz em
 *    ~15s com os beacons. Não vale uma tabela pra isso.
 *  - Funil/idioma vem do HOST quando é domínio direto (kidshield → insta-en…),
 *    porque o JS do funil detecta pelo path e, na raiz, erra. Caso contrário,
 *    pelo path (/instagram/en, /whatsapp/es, /ingles/…), e por último o que o
 *    cliente mandou.
 *  - Geo: geoip-lite offline (<1ms), resolvido uma vez por visitante. IP nunca
 *    sai daqui (não vai pro snapshot).
 *  - "Saiu" (pagehide/aba oculta) não remove na hora: marca leaveAt e some após
 *    LEAVE_GRACE_MS se não voltar — evita piscar na troca de página.
 */

let geoip = null;
try { geoip = require('geoip-lite'); } catch (_) { geoip = null; }

const TIMEOUT_MS = 60 * 1000;        // 4 beacons de 15s perdidos = saiu
const LEAVE_GRACE_MS = 12 * 1000;    // pagehide sem volta em 12s = saiu
const EVENTS_MAX = 80;               // feed
const HISTORY_STEP_MS = 10 * 1000;   // 1 ponto a cada 10s
const HISTORY_MAX = 180;             // 30 min
const VISITORS_MAX = 5000;           // trava de segurança

const visitors = new Map();          // vid -> record
const events = [];                   // ring (mais novo no fim)
const history = [];                  // [{t, n}]
let directDomains = {};              // host -> dir (DIRECT_FUNNEL_DOMAINS do server.js)

// Eventos auxiliares que não representam etapa do funil (não entram no feed).
const AUX_EVENTS = new Set(['time_on_page', 'scroll_depth', 'heartbeat', 'exit_intent', 'page_view', 'presence']);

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

function setDirectDomains(map) { directDomains = map || {}; }

function cleanHost(h) {
    return String(h || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
}

function parseUrl(url) {
    try { const u = new URL(url); return { host: cleanHost(u.hostname), path: (u.pathname || '/').toLowerCase() }; }
    catch (_) { return { host: '', path: '/' }; }
}

// "…/light/phone.html" -> "phone"; "/" -> "index"; "…/upsell/up1.html" -> "upsell/up1"
function pageOf(path) {
    const p = String(path || '/').replace(/\/+$/, '');
    const segs = p.split('/').filter(Boolean);
    const last = (segs.pop() || '').replace(/\.html?$/, '') || 'index';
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
    let m = p.match(/^\/(?:instagram|insta-stalker)\/(u|ue|us|[a-z]{2}(?:-iso)?)(?:\/|$)/);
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

function deviceOf(ua) {
    const u = String(ua || '');
    if (/iPhone|iPad|iPod/i.test(u)) return 'ios';
    if (/Android/i.test(u)) return 'android';
    if (/Mobi/i.test(u)) return 'mobile';
    if (!u) return 'outro';
    return 'desktop';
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

function utmOf(url) {
    try {
        const u = new URL(url);
        const src = u.searchParams.get('utm_source');
        const camp = u.searchParams.get('utm_campaign');
        return { utm_source: src || null, utm_campaign: camp || null };
    } catch (_) { return { utm_source: null, utm_campaign: null }; }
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

    let r = visitors.get(vid);
    if (!r) {
        if (visitors.size >= VISITORS_MAX) sweep(now);
        if (visitors.size >= VISITORS_MAX) return null;
        const g = geoOf(ctx.ip);
        const utm = utmOf(d.page_url);
        r = {
            vid, firstSeen: now, lastSeen: now, leaveAt: null,
            host, funnel, page: pageOf(path), path, stage: d.stage || null,
            device: deviceOf(ctx.ua),
            cc: g ? g.cc : null, region: g ? g.region : null, city: g ? g.city : null,
            lat: g ? g.lat : null, lon: g ? g.lon : null,
            referrer: d.referrer ? String(d.referrer).slice(0, 200) : null,
            utm_source: utm.utm_source, utm_campaign: utm.utm_campaign,
            steps: 0,
        };
        visitors.set(vid, r);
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
    if (d.page_url) { r.page = pageOf(path); r.path = path; }
    if (d.stage) r.stage = d.stage;
    if (!r.cc && ctx.ip) {
        const g = geoOf(ctx.ip);
        if (g) { r.cc = g.cc; r.region = g.region; r.city = g.city; r.lat = g.lat; r.lon = g.lon; }
    }
    if (!r.utm_source && d.page_url) { const u = utmOf(d.page_url); r.utm_source = u.utm_source; r.utm_campaign = r.utm_campaign || u.utm_campaign; }
    return r;
}

/** Evento de etapa (de /api/t/event). Ignora auxiliares. */
function pushEvent(vid, event, d, ctx) {
    const ev = String(event || '').trim();
    if (!ev || AUX_EVENTS.has(ev)) return;
    const r = touch(vid, d, ctx);
    if (r) r.steps++;
    events.push({
        t: Date.now(),
        vid: shortId(vid),
        event: ev,
        funnel: r ? r.funnel : resolveFunnel(parseUrl(d && d.page_url).host, parseUrl(d && d.page_url).path, d && d.funnel),
        host: r ? r.host : parseUrl(d && d.page_url).host,
        page: r ? r.page : pageOf(parseUrl(d && d.page_url).path),
        cc: r ? r.cc : null,
        city: r ? r.city : null,
        region: r ? r.region : null,
        device: r ? r.device : null,
    });
    if (events.length > EVENTS_MAX) events.splice(0, events.length - EVENTS_MAX);
}

function isActive(r, now) {
    if (now - r.lastSeen > TIMEOUT_MS) return false;
    if (r.leaveAt && now - r.leaveAt > LEAVE_GRACE_MS) return false;
    return true;
}

function sweep(now) {
    now = now || Date.now();
    for (const [vid, r] of visitors) {
        // mantém um pouco além do timeout para o feed ainda achar o registro
        if (now - r.lastSeen > TIMEOUT_MS * 3) visitors.delete(vid);
    }
}

function countActive(now) {
    now = now || Date.now();
    let n = 0;
    for (const r of visitors.values()) if (isActive(r, now)) n++;
    return n;
}

function sampleHistory() {
    const now = Date.now();
    history.push({ t: now, n: countActive(now) });
    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    sweep(now);
}
const _timer = setInterval(sampleHistory, HISTORY_STEP_MS);
if (_timer.unref) _timer.unref();

function inc(map, key, by) { map[key] = (map[key] || 0) + (by || 1); }

function snapshot() {
    const now = Date.now();
    const act = [];
    for (const r of visitors.values()) if (isActive(r, now)) act.push(r);

    const by_funnel = {}, by_host = {}, by_country = {}, by_device = {}, by_page = {}, pts = {};
    for (const r of act) {
        inc(by_funnel, r.funnel);
        inc(by_host, r.host || '?');
        inc(by_country, r.cc || '??');
        inc(by_device, r.device || 'outro');
        const pk = r.funnel + '|' + r.page;
        if (!by_page[pk]) by_page[pk] = { funnel: r.funnel, page: r.page, n: 0 };
        by_page[pk].n++;
        if (r.lat != null && r.lon != null) {
            const k = r.lat.toFixed(1) + ',' + r.lon.toFixed(1);
            if (!pts[k]) pts[k] = { lat: r.lat, lon: r.lon, n: 0, cc: r.cc, city: r.city, region: r.region, funnels: {}, pages: {} };
            pts[k].n++;
            inc(pts[k].funnels, r.funnel);
            inc(pts[k].pages, r.page);
            // cidade mais frequente do cluster (se a primeira veio vazia)
            if (!pts[k].city && r.city) pts[k].city = r.city;
        }
    }

    const visitorsOut = act
        .sort((a, b) => b.lastSeen - a.lastSeen)
        .slice(0, 300)
        .map(r => ({
            id: shortId(r.vid),
            host: r.host, funnel: r.funnel, page: r.page, stage: r.stage,
            cc: r.cc, city: r.city, region: r.region, device: r.device,
            since_s: Math.round((now - r.firstSeen) / 1000),
            idle_s: Math.round((now - r.lastSeen) / 1000),
            steps: r.steps,
            utm_source: r.utm_source, utm_campaign: r.utm_campaign,
            leaving: !!r.leaveAt,
        }));

    const toArr = (o, key) => Object.entries(o).map(([k, n]) => ({ [key]: k, n })).sort((a, b) => b.n - a.n);

    return {
        now,
        timeout_s: TIMEOUT_MS / 1000,
        total: act.length,
        by_funnel,
        by_host: toArr(by_host, 'host'),
        by_country: toArr(by_country, 'cc'),
        by_device,
        by_page: Object.values(by_page).sort((a, b) => b.n - a.n),
        points: Object.values(pts),
        visitors: visitorsOut,
        events: events.slice(-60).reverse(),
        history: history.slice(),
        peak_30m: history.reduce((m, h) => Math.max(m, h.n), act.length),
    };
}

module.exports = { setDirectDomains, touch, pushEvent, snapshot, countActive, resolveFunnel, pageOf, TIMEOUT_MS };
