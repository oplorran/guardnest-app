/**
 * Cloaker do funil Cash Club (/csc). Porte fiel do middleware.ts que existia
 * no projeto Next: bot/prefetch/AdSpy/spy referrer/Meta-IP/desktop sem sinal caem
 * na white page (/csc/learn) servida por rewrite NA MESMA URL, sem 302.
 *
 * Isolado: só roda em /csc/*, dentro do mount. Não mexe na pipeline do guard.
 *
 * Envs (mesmos nomes do projeto original, sem prefixo MYMONEY para facilitar
 * reaproveitar o que já estiver no Render):
 *   CLOAK_ENABLED            '1' (default) | '0'
 *   CLOAK_WHITE_PATH         '/learn' (default) — caminho interno da white
 *   CLOAK_BYPASS_TOKEN       token de bypass (?cb= / ?cloak_bypass=)
 *   CLOAK_BLOCK_DESKTOP      '1' (default) — desktop sem sinal -> white
 *   CLOAK_REQUIRE_SIGNAL     '1' (default) — exige fbclid/utm pago/app in-app
 *   CLOAK_BLOCKED_COUNTRIES  'BR' (ex.) — países que sempre veem a white
 *   CLOAK_DISABLED_HOSTS     hosts onde o cloaker fica OFF
 */
// Sem a barra final o express.static redireciona (301), e o Location sai da URL
// original em vez do caminho da white.
const WHITE_PATH = `/${(process.env.CLOAK_WHITE_PATH || "/learn").replace(/^\/+|\/+$/g, "")}/`;
const ENABLED = (process.env.CLOAK_ENABLED || "1") !== "0";
const BLOCK_DESKTOP = (process.env.CLOAK_BLOCK_DESKTOP || "1") !== "0";
const REQUIRE_SIGNAL = (process.env.CLOAK_REQUIRE_SIGNAL || "1") !== "0";
const BYPASS_TOKEN = (process.env.CLOAK_BYPASS_TOKEN || "").trim();
const BLOCKED_COUNTRIES = (process.env.CLOAK_BLOCKED_COUNTRIES || "")
    .split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
const DISABLED_HOSTS = (process.env.CLOAK_DISABLED_HOSTS || "")
    .split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);

// Só o front do funil. Pós-compra, checkout, admin e a própria white ficam de fora.
const FUNNEL_PREFIXES = ["/pv11", "/pv12", "/pv13", "/pv14"];
const SKIP_PREFIXES = [
    "/app", "/pay", "/api", "/leads", "/painel", "/paniel", "/cloaker", "/back", "/wt", "/hotwt",
    "/learn", "/hot",
];

const BOT_RE = /googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|facebookexternalhit|facebot|twitterbot|linkedinbot|whatsapp|telegrambot|pinterest|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|gptbot|chatgpt|claudebot|applebot|headlesschrome|phantomjs|puppeteer|playwright|selenium|crawl|spider|\bbot\b|scraper|python-requests|curl|wget|go-http|java\/|okhttp|axios/i;
const ADSPY_RE = /adspy|bigspy|poweradspy|dropispy|pipiads|adplexity|spyfu|socialadscout|adbeat|whatrunswhere|anstrex|adheart|minea|droppoint|ecomhunt|nichescraper|commerceinspector|pexda|thieve|spypush|adsviser|intelligynce|similarweb|builtwith|wappalyzer/i;
const MOBILE_RE = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|CriOS|FxiOS/i;
const META_INAPP_RE = /\b(FBAN|FBAV|FB_IAB|FBIOS|Instagram)\b/i;
const PAID_UTM_RE = /(fb|face|ig|insta|meta|google|gads|adwords|tiktok|tt|kwai|bing|cpc|ppc|paid|ads)/i;
const CLICK_IDS = ["fbclid", "gclid", "ttclid", "twclid", "msclkid", "wbraid", "gbraid"];
// Mesmos nomes que o front captura em `csc/lib/aff.ts`: quem chega por eles
// veio de um afiliado e precisa ver o funil, não a white page.
const AFF_PARAMS = ["aff", "afiliado", "afil", "ref", "src"];

// Faixas IPv4 da Meta (AS32934): crawler/preview nunca é comprador.
const META_CIDRS = [
    ["31.13.24.0", 21], ["31.13.64.0", 18], ["45.64.40.0", 22], ["66.220.144.0", 20],
    ["69.63.176.0", 20], ["69.171.224.0", 19], ["74.119.76.0", 22], ["102.132.96.0", 20],
    ["103.4.96.0", 22], ["129.134.0.0", 16], ["157.240.0.0", 16], ["173.252.64.0", 18],
    ["179.60.192.0", 22], ["185.60.216.0", 22], ["204.15.20.0", 22],
];

function ipToLong(ip) {
    const p = String(ip).split(".");
    if (p.length !== 4) return 0;
    return (((+p[0] << 24) >>> 0) + (+p[1] << 16) + (+p[2] << 8) + +p[3]) >>> 0;
}

function isMetaIP(ip) {
    if (!ip) return false;
    let s = ip;
    if (s.startsWith("::ffff:")) s = s.slice(7);
    if (s.includes(":")) return /^2a03:288[0-7]:/i.test(s) || s.toLowerCase().startsWith("2620:0:1c00");
    const ipL = ipToLong(s);
    if (!ipL) return false;
    return META_CIDRS.some(([base, bits]) => {
        const mask = bits >= 32 ? 0xffffffff : (~((2 ** (32 - bits)) - 1)) >>> 0;
        return (ipL & mask) === (ipToLong(base) & mask);
    });
}

const clientIP = (req) =>
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.headers["x-real-ip"] || req.ip || "";

const countryOf = (req) =>
    String(req.headers["cf-ipcountry"] || req.headers["x-vercel-ip-country"] || req.headers["x-render-ip-country"] || "").toUpperCase();

const isFunnelPath = (p) => p === "/" || p === "" || FUNNEL_PREFIXES.some((x) => p === x || p.startsWith(x + "/"));
const isSkip = (p) => SKIP_PREFIXES.some((x) => p === x || p.startsWith(x + "/") || p.startsWith(x));

// Assets (imagem/js/css/áudio) ficam nas mesmas pastas das páginas do funil
// (/pv13/perfil-alex.png): servidos direto, nunca viram white.
const ASSET_EXT_RE = /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp3|mp4|webm|ogg|wav|json|xml|txt|pdf|webmanifest)$/i;
const isAsset = (p) => ASSET_EXT_RE.test(p);

const hasAdSignal = (req) => {
    const ua = req.headers["user-agent"] || "";
    if (META_INAPP_RE.test(ua)) return true;
    if (req.cookies && req.cookies.cloak_pass === "1") return true;
    // Link de afiliado é tráfego pago por definição: bio, story e WhatsApp
    // chegam só com `?aff=` e nenhum click-id. Sem esta linha o afiliado caía
    // na white page (e o cookie `cloak_seen=w` prendia ele lá por 30 dias).
    for (const k of AFF_PARAMS) if (req.query && req.query[k]) return true;
    for (const k of CLICK_IDS) if (req.query && req.query[k]) return true;
    const us = String((req.query && req.query.utm_source) || "").toLowerCase();
    return !!us && PAID_UTM_RE.test(us);
};

const isPrefetch = (req) =>
    ["sec-purpose", "purpose", "x-purpose", "x-moz", "next-router-prefetch"]
        .some((h) => req.headers[h] && /prefetch|prerender|preview/i.test(String(req.headers[h])));

function logCloak(req, outcome, reason, lost) {
    // Fire-and-forget: o log nunca segura a resposta.
    const body = {
        outcome,
        reason,
        country: countryOf(req) || "?",
        device: MOBILE_RE.test(req.headers["user-agent"] || "") ? "mobile" : "desktop",
    };
    if (lost) {
        body.lost = {
            ip: clientIP(req),
            ua: (req.headers["user-agent"] || "").slice(0, 200),
            path: req.originalUrl.split("?")[0],
            fbclid: !!(req.query && req.query.fbclid),
        };
    }
    fetch(`http://127.0.0.1:${process.env.PORT || 10000}/csc/api/cloak/log`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    }).catch(() => {});
}

const COOKIE_OPTS = { maxAge: 30 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: "lax", path: "/" };

function allowFunnel(req, res, next) {
    try { require("../routes/csc").recordVisit(req); } catch (_) { /* visita nunca derruba o funil */ }
    return next();
}

function serveWhite(req, res, next) {
    res.cookie("cloak_seen", "w", COOKIE_OPTS);
    const lost = !["meta_ip", "bot", "prefetch"].includes(req._cloakReason) && hasAdSignal(req);
    logCloak(req, "blocked", req._cloakReason, lost);
    // Rewrite interno: dentro do mount o `req.url` já vem sem o prefixo /csc,
    // então basta apontar para o caminho da white. Sem 302 (mesma URL na barra).
    req.url = WHITE_PATH;
    req._cloakWhite = true;
    res.set("Cache-Control", "no-store");
    next();
}

module.exports = function cscCloak(req, res, next) {
    const host = String(req.headers.host || "").toLowerCase().replace(/^www\./, "").split(":")[0];
    if (!ENABLED) return allowFunnel(req, res, next);
    if (DISABLED_HOSTS.some((d) => host === d || host.endsWith("." + d))) return allowFunnel(req, res, next);
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return allowFunnel(req, res, next);
    if (isSkip(req.path)) return next();
    if (!isFunnelPath(req.path)) return next();
    if (isAsset(req.path)) return next();
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    // Parâmetro de TESTE: ?teste=1 abre o funil direto, sem white page. Serve
    // para conferir o link do catálogo (inclusive com ?aff=) sem depender de
    // cookie, click-id, país, bot ou desktop — é bypass explícito, não sinal.
    const teste = req.query && (req.query.teste || req.query.test);
    if (teste !== undefined && teste !== "" && teste !== "0") {
        res.set("Cache-Control", "no-store");
        return allowFunnel(req, res, next);
    }

    const ua = req.headers["user-agent"] || "";
    const ip = clientIP(req);

    // Bypass por token (query ou cookie já gravado).
    if (BYPASS_TOKEN) {
        const q = req.query.cb || req.query.cloak_bypass;
        if (q === BYPASS_TOKEN) {
            res.cookie("cloak_bypass", BYPASS_TOKEN, COOKIE_OPTS);
            // token novo: segue na URL original (sem rewrite), só grava o cookie
            return allowFunnel(req, res, next);
        }
        if (req.cookies && req.cookies.cloak_bypass === BYPASS_TOKEN) return allowFunnel(req, res, next);
    }

    // Sinal fresco na URL é medição nova e manda mais que a memória do cookie.
    const sinal = hasAdSignal(req);

    let reason = "";
    if (isMetaIP(ip)) reason = "meta_ip";
    else if (isPrefetch(req)) reason = "prefetch";
    else if (BOT_RE.test(ua) || !ua) reason = "bot";
    else if (ADSPY_RE.test(ua)) reason = "adspy";
    else if (BLOCKED_COUNTRIES.length && BLOCKED_COUNTRIES.includes(countryOf(req))) reason = "country";
    else if (sinal) {
        // Tráfego com sinal: segue, mesmo que o cookie diga white. Sem isto o
        // `w` gravado por uma visita anterior prendia a pessoa por 30 dias, e
        // ela via a white até clicando num anúncio com fbclid.
    } else {
        // Sem sinal: aí sim vale o que já foi decidido pro visitante. O cookie
        // nasce de uma visita qualquer, então só serve de fallback — nunca de
        // veto — senão um acesso à home sem sinal fechava o funil pra sempre.
        const sticky = (req.cookies && req.cookies.cloak_seen) || "";
        if (sticky === "w") { req._cloakReason = "sticky"; return serveWhite(req, res, next); }
        if (sticky === "ok") { logCloak(req, "allowed", "-"); return allowFunnel(req, res, next); }
        if (REQUIRE_SIGNAL) reason = "no_signal";
        else if (BLOCK_DESKTOP && !MOBILE_RE.test(ua)) reason = "desktop";
    }

    if (reason) {
        req._cloakReason = reason;
        return serveWhite(req, res, next);
    }

    res.cookie("cloak_seen", "ok", COOKIE_OPTS);
    res.cookie("cloak_pass", "1", COOKIE_OPTS);
    logCloak(req, "allowed", "-");
    allowFunnel(req, res, next);
};
