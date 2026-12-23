/**
 * Cloaking Middleware
 * Filters visitors by country, device type, and known bots.
 * Brazil + Desktop + Bots → redirect to white page
 * Other countries + Mobile → serve real funnel
 *
 * Persistence:
 *  - In-memory counters (fast)
 *  - Periodic flush to cloaking_daily_stats table (every FLUSH_INTERVAL_MS)
 *  - Survives restarts; provides historic chart in admin panel
 */
const { getCountryFromIP, getCountryLocal, checkVPNProxy } = require('../services/geolocation');
const ipPrivacy = require('../services/ip-privacy');
const gestorDomains = require('../services/gestor-domains');
const appSettings = require('./../services/app-settings');
const ipBlocklist = require('../services/ip-blocklist');
const cloakML = require('../services/cloak-ml'); // cloaker que aprende com vendas (modo sombra)
const pool = require('../database');
const fs = require('fs');
const path = require('path');

// Hosts onde o cloaking fica DESLIGADO (serve o funil direto, sem white page).
// Combina env fixa + lista editável no painel (app_settings.cloak_disabled_hosts),
// pra ligar/desligar por domínio na hora, sem deploy. Casa exato ou por sufixo
// (www.x = x), mas NUNCA por substring, pra não desligar o domínio errado.
function isCloakDisabledHost(host) {
    const h = String(host || '').toLowerCase().replace(/^www\./, '');
    if (!h) return false;
    const envList = String(process.env.CLOAKING_DISABLED_HOSTS || '')
        .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    let runtime = [];
    try { runtime = appSettings.getList('cloak_disabled_hosts').map(s => s.toLowerCase()); } catch (_) {}
    return [...envList, ...runtime].some(d => {
        const dd = d.replace(/^www\./, '');
        return h === dd || h.endsWith('.' + dd);
    });
}

// FamilyGuard como ÚNICA white page para todos os idiomas.
//
// Substituímos o pool de 11 páginas desconexas (orçamento, meditação, etc.)
// por uma única que:
// - Tem tema FORTE de monitoramento parental (alinha com o que o anúncio promete)
// - Está traduzida profissionalmente nos 6 idiomas (EN, ES, PT, FR, IT, DE)
// - É um produto real com checkout, privacidade, termos — não uma casca vazia
// - Passa em qualquer revisão de conteúdo porque é legítima
//
// O idioma é detectado automaticamente pelo FamilyGuard via IP/navigator.
const WHITE_POOL_EN_LOCAL = ['/familyguard/'];

// Cache do HTML das white pages internas (arquivos pequenos e imutáveis).
const whiteHtmlCache = new (require('../lib/bounded-map').BoundedMap)(200);

/**
 * Lê a white page interna e injeta <base> para que os links relativos dela
 * (age.html, privacy.html...) continuem resolvendo para /familyguard/
 * mesmo servindo o HTML na URL do funil (modo inline, sem 302).
 */
function readInternalWhiteHtml(target, langOverride) {
    const cacheKey = target + '|' + (langOverride || '');
    if (whiteHtmlCache.has(cacheKey)) return whiteHtmlCache.get(cacheKey);

    const rel = target.replace(/^\/+/, '');
    const fileName = rel.toLowerCase().endsWith('.html') ? rel : path.join(rel, 'index.html');

    // Tenta primeiro em backend/public/ (white pages antigas), depois em
    // perfectpay/ (FamilyGuard e funis). O FamilyGuard está em perfectpay/familyguard/.
    const candidates = [
        path.join(__dirname, '..', '..', 'public', fileName),
        path.join(__dirname, '..', '..', '..', 'perfectpay', fileName)
    ];

    let html = null;
    for (const file of candidates) {
        try {
            html = fs.readFileSync(file, 'utf8');
            break;
        } catch (e) {
            // Tenta o próximo
        }
    }

    if (!html) {
        throw new Error(`White page not found: ${target} (tried ${candidates.join(', ')})`);
    }

    // <base> aponta pro diretório da white page para os links internos funcionarem.
    // O idioma é detectado automaticamente pelo FamilyGuard via IP/navigator.
    if (/<head[^>]*>/i.test(html) && !/<base\s/i.test(html)) {
        const baseHref = target.endsWith('/') ? target : target.replace(/[^/]+$/, '');
        html = html.replace(/<head[^>]*>/i, (m) => `${m}<base href="${baseHref}">`);
    }
    const lang = langOverride || (String(target).match(/\/cybershield\/(en|es|fr|it|de)(\/|$)/) || [])[1] || 'pt';
    html = html.replace(/<html([^>]*)>/i, (m, attrs) => {
        let a = attrs.replace(/\sdata-cs-lang="[^"]*"/i, '').replace(/\slang="[^"]*"/i, '');
        return `<html${a} lang="${lang}" data-cs-lang="${lang}">`;
    });

    // Fingerprint de automação: detecta headless/emulador e marca cookie. Como a
    // página usa <base>, o src absoluto garante que o script resolva mesmo
    // servido inline em outra URL.
    if (/<head[^>]*>/i.test(html) && !html.includes('/shared/js/cloak-fp.js')) {
        // where="white" não dá reload nem beacon de oferta; mode="block" mantém o
        // comportamento antigo (headless detectado na white marca cookie e fica
        // preso na white). É seguro aqui: a pessoa já está na white.
        html = html.replace(/<head[^>]*>/i, (m) => `${m}<script src="/shared/js/cloak-fp.js" data-cf-mode="block" data-cf-where="white"></script>`);
    }

    whiteHtmlCache.set(cacheKey, html);
    return html;
}

// ── Cache for geo results per IP (avoid repeated lookups) ──
const geoResultCache = new Map();
const GEO_RESULT_TTL = 5 * 60 * 1000; // 5 min

// Offline GeoIP (geoip-lite) as the primary country source. Set to 'false' to
// fall back to the previous ip-api.com-only behavior (exactly how it worked
// before). Kept as an env lever so we can revert instantly if it ever over-blocks.
const GEOIP_LOCAL_ENABLED = (process.env.CLOAKING_GEOIP_LOCAL || 'true').toLowerCase() === 'true';

// Amostragem do shadow de datacenter quando medido via API do IPinfo (protege
// a cota/custo da API num funil de alto volume). 0.2 = mede ~20% do tráfego
// elegível; multiplique shadowDatacenter por 1/0.2 pra estimar o total. Só
// afeta o caminho de API — a base OFFLINE (.mmdb) mede 100% sem custo por IP.
const SHADOW_DC_API_SAMPLE = Math.min(1, Math.max(0, parseFloat(process.env.CLOAKING_SHADOW_DC_SAMPLE || '0.2')));

// ── Stats tracking (in-memory, current session) ──
const stats = {
    blocked: 0,
    allowed: 0,
    bypassed: 0,
    consumerVpnAllowed: 0, // Apple Relay/WARP/VPN de consumidor liberados (c/ sinal)
    byReason: { country: 0, desktop: 0, bot: 0 },
    // ── Canário de lead perdido ──
    // Bloqueio que MESMO ASSIM trazia sinal forte de clique de anúncio real
    // (fbclid/UA in-app do Meta/PPA de afiliado/utm pago). Tem que ficar ~0.
    // Exclui robô do Meta e bots declarados (re-buscam o link do anúncio e
    // carregam fbclid à toa). Se subir, é alarme de lead real indo pra white.
    lostSignal: 0,
    byReasonLost: {},    // { reason: n } — por motivo
    recentLost: [],      // last 50 (amostras de lead perdido)
    // ── Anti-headless (blindagem #2) na oferta, modo sombra ──
    // Beacon do cloak-fp.js rodando na OFERTA: headless = cara de scanner que
    // renderiza JS e passou pelos filtros; clean = navegador real. Em sombra só
    // mede; se headless na oferta for quase tudo robô, dá pra ligar o bloqueio.
    fpOffer: { headless: 0, clean: 0 },
    recentFpOffer: [],   // last 50 (amostras de headless na oferta)
    honeypot: 0,         // IPs pegos no link-armadilha (bloqueados)
    recentHoneypot: [],  // last 50
    byBypass: { ip: 0, token: 0 },
    byDomain: {},        // { host: { allowed, blocked } } — sessão
    byFunnel: {},        // { whatsapp|instagram|blog|outro: { allowed, blocked } }
    byCountry: {},       // { cc: { allowed, blocked } }
    recentBlocked: [],   // last 50
    recentAllowed: [],   // last 50
    recentBypassed: [],  // last 50
    shadowDatacenter: 0, // would-block por datacenter no Insta estrito (só mede)
    shadowSampled: 0,    // quantas requests foram amostradas via API (denominador)
    recentShadow: [],    // last 50 (amostras do modo sombra)
    startedAt: new Date().toISOString()
};

// ── Pending deltas to flush to DB (resets on each flush) ──
const pendingDelta = {
    allowed: 0,
    blocked: 0,
    bot: 0,
    desktop: 0,
    country: 0
};
const FLUSH_INTERVAL_MS = 30 * 1000; // 30s

// Deltas por dimensão (domínio/funil/país) p/ persistir no banco e ter histórico
// por dia (fuso BRT). { domain: { host: {allowed,blocked} }, funnel:{}, country:{} }
const pendingDimDelta = { domain: {}, funnel: {}, country: {} };
function pushDimDelta(dim, key, outcome) {
    const m = pendingDimDelta[dim];
    if (!m) return;
    if (!m[key]) m[key] = { allowed: 0, blocked: 0 };
    m[key][outcome] = (m[key][outcome] || 0) + 1;
}
let _dimsTableReady = false;
let _lostColReady = false;
// Canário por motivo (persistido em lost_by_reason jsonb). { reason: n }
const pendingLostDelta = {};

// Chaves de pendingDelta que têm coluna própria e não são motivo de bloqueio.
// Todo o resto (bot, desktop, country, adspy, referrer, noclickid, vpn,
// datacenter, headers, ratelimit, meta_ip, no_meta_signal…) entra em by_reason.
// `lost_signal` é o canário de lead perdido: não é motivo de bloqueio (o
// request já conta no seu motivo real), então fica fora do by_reason e tem
// coluna própria — senão a soma dos motivos não fecharia com `blocked`.
const DELTA_NAO_MOTIVO = new Set(['allowed', 'blocked', 'lost_signal', 'fp_offer_headless', 'fp_offer_clean']);

// Um bloqueio é contado num ÚNICO lugar, sempre pelo nome real do motivo. Antes
// cada um dos três pontos de bloqueio contava do seu jeito e só bot/desktop/
// country chegavam ao banco — o `no_meta_signal` do funil PT, por exemplo, não
// era contado em lugar nenhum. Com uma chave por bloqueio a soma dos motivos
// fecha com `blocked`, e é isso que permite ler "quanto ainda está sem motivo".
function contaBloqueio(reason) {
    const r = reason || 'desconhecido';
    stats.blocked++;
    stats.byReason[r] = (stats.byReason[r] || 0) + 1;
    pendingDelta.blocked++;
    pendingDelta[r] = (pendingDelta[r] || 0) + 1;
}

// Corta as métricas por domínio, funil e país (sessão). Chamado no desfecho
// (allowed/blocked) para alimentar os breakdowns do painel.
function cloakHostOf(req) {
    return String((req.headers && req.headers.host) || '')
        .toLowerCase().replace(/^www\./, '').split(':')[0] || '?';
}
function cloakFunnelOf(pathname) {
    const p = String(pathname || '').toLowerCase();
    // /aff — réplica dos funis sob prefixo único: o canal vem no 2º segmento.
    if (p.startsWith('/aff/')) {
        if (p.startsWith('/aff/whatsapp') || p.startsWith('/aff/lovetrack-zap')) return 'whatsapp';
        if (p.startsWith('/aff/insta') || p.startsWith('/aff/lovetrack-gram')) return 'instagram';
        if (p.startsWith('/aff/tinder') || p.startsWith('/aff/snap')) return 'instagram';
        return 'outro';
    }
    if (p.startsWith('/whatsapp')) return 'whatsapp';
    if (p.startsWith('/instagram') || p.startsWith('/insta') || p.startsWith('/vw') || p.startsWith('/report')) return 'instagram';
    if (p.startsWith('/cybershield')) return 'blog';
    return 'outro';
}
function cloakTally(req, outcome, cc) {
    try {
        const host = cloakHostOf(req);
        const funnel = cloakFunnelOf(req.path);
        let country = cc || null;
        if (!country) {
            try { country = require('../services/geolocation').getCountryLocal(getClientIP(req)); } catch (_) {}
        }
        country = country || '?';
        const buckets = [['domain', stats.byDomain, host], ['funnel', stats.byFunnel, funnel], ['country', stats.byCountry, country]];
        for (const [dim, map, key] of buckets) {
            if (!map[key]) map[key] = { allowed: 0, blocked: 0 };
            map[key][outcome] = (map[key][outcome] || 0) + 1;
            pushDimDelta(dim, key, outcome); // acumula p/ flush no banco
        }
    } catch (_) {}
}

async function ensureLostColumn() {
    if (_lostColReady) return;
    try {
        await pool.query(`
            ALTER TABLE cloaking_daily_stats
                ADD COLUMN IF NOT EXISTS lost_signal integer NOT NULL DEFAULT 0,
                ADD COLUMN IF NOT EXISTS fp_offer_headless integer NOT NULL DEFAULT 0,
                ADD COLUMN IF NOT EXISTS fp_offer_clean integer NOT NULL DEFAULT 0,
                ADD COLUMN IF NOT EXISTS lost_by_reason jsonb NOT NULL DEFAULT '{}'::jsonb
        `);
        _lostColReady = true;
    } catch (_) { /* tenta de novo no próximo flush */ }
}

async function flushPendingToDb() {
    // Garante a coluna do canário mesmo sem tráfego pendente — senão os
    // endpoints /history e /today (que fazem flushNow antes do SELECT) quebram
    // referenciando uma coluna que ainda não existe.
    await ensureLostColumn();
    const d = { ...pendingDelta };
    const fpPend = (d.fp_offer_headless || 0) + (d.fp_offer_clean || 0);
    if (d.allowed === 0 && d.blocked === 0 && fpPend === 0) return; // nothing to do
    // Reset the buffer immediately so concurrent requests start a new accumulator.
    // Zera TODAS as chaves, não só as cinco de coluna própria: os motivos extra
    // eram somados aqui, nunca gravados e nunca resetados — cresciam na memória
    // pra sempre e o banco só sabia de 3 dos ~11 motivos.
    for (const k of Object.keys(pendingDelta)) pendingDelta[k] = 0;

    // Snapshot + reset dos deltas por dimensão (grava logo abaixo).
    const dimSnap = { domain: pendingDimDelta.domain, funnel: pendingDimDelta.funnel, country: pendingDimDelta.country };
    pendingDimDelta.domain = {}; pendingDimDelta.funnel = {}; pendingDimDelta.country = {};

    const byReason = {};
    for (const [k, v] of Object.entries(d)) {
        if (!DELTA_NAO_MOTIVO.has(k) && v > 0) byReason[k] = v;
    }
    // Snapshot + reset do canário por motivo (grava em lost_by_reason).
    const lostByReason = { ...pendingLostDelta };
    for (const k of Object.keys(pendingLostDelta)) delete pendingLostDelta[k];
    try {
        // by_reason soma chave a chave. jsonb_object_agg sobre zero linhas devolve
        // NULL, daí o COALESCE — a coluna é NOT NULL.
        // As três colunas legadas alimentam o gráfico histórico do painel e saem
        // derivadas do mapa, não de contadores paralelos — assim não existe o
        // risco de contar o mesmo bloqueio duas vezes. `desktop_emulated` soma na
        // coluna de desktop, mas continua separado em by_reason.
        const legadoDesktop = (d.desktop || 0) + (d.desktop_emulated || 0);
        await pool.query(`
            INSERT INTO cloaking_daily_stats (date, allowed, blocked, bot_count, desktop_count, country_count, lost_signal, fp_offer_headless, fp_offer_clean, by_reason, lost_by_reason, updated_at)
            VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date, $1, $2, $3, $4, $5, $7, $8, $9, $6::jsonb, $10::jsonb, NOW())
            ON CONFLICT (date) DO UPDATE SET
                allowed = cloaking_daily_stats.allowed + EXCLUDED.allowed,
                blocked = cloaking_daily_stats.blocked + EXCLUDED.blocked,
                bot_count = cloaking_daily_stats.bot_count + EXCLUDED.bot_count,
                desktop_count = cloaking_daily_stats.desktop_count + EXCLUDED.desktop_count,
                country_count = cloaking_daily_stats.country_count + EXCLUDED.country_count,
                lost_signal = cloaking_daily_stats.lost_signal + EXCLUDED.lost_signal,
                fp_offer_headless = cloaking_daily_stats.fp_offer_headless + EXCLUDED.fp_offer_headless,
                fp_offer_clean = cloaking_daily_stats.fp_offer_clean + EXCLUDED.fp_offer_clean,
                by_reason = COALESCE((
                    SELECT jsonb_object_agg(k, soma)
                      FROM (
                        SELECT k, SUM(v)::bigint AS soma FROM (
                            SELECT key AS k, value::bigint AS v
                              FROM jsonb_each_text(cloaking_daily_stats.by_reason)
                            UNION ALL
                            SELECT key AS k, value::bigint AS v
                              FROM jsonb_each_text(EXCLUDED.by_reason)
                        ) u GROUP BY k
                      ) s
                ), '{}'::jsonb),
                lost_by_reason = COALESCE((
                    SELECT jsonb_object_agg(k, soma)
                      FROM (
                        SELECT k, SUM(v)::bigint AS soma FROM (
                            SELECT key AS k, value::bigint AS v
                              FROM jsonb_each_text(cloaking_daily_stats.lost_by_reason)
                            UNION ALL
                            SELECT key AS k, value::bigint AS v
                              FROM jsonb_each_text(EXCLUDED.lost_by_reason)
                        ) u GROUP BY k
                      ) s
                ), '{}'::jsonb),
                updated_at = NOW()
        `, [d.allowed, d.blocked, d.bot || 0, legadoDesktop, d.country || 0, JSON.stringify(byReason), d.lost_signal || 0, d.fp_offer_headless || 0, d.fp_offer_clean || 0, JSON.stringify(lostByReason)]);
    } catch (err) {
        // Re-add deltas to buffer so we don't lose them
        for (const [k, v] of Object.entries(d)) pendingDelta[k] = (pendingDelta[k] || 0) + v;
        for (const [k, v] of Object.entries(lostByReason)) pendingLostDelta[k] = (pendingLostDelta[k] || 0) + v;
        console.error('⚠️ Cloaking flush failed (will retry next interval):', err.message);
    }

    // Flush das dimensões (domínio/funil/país) — por dia, fuso BRT. Falha aqui
    // não derruba o flush principal; os deltas voltam pro buffer.
    try {
        await flushDimsToDb(dimSnap);
    } catch (err) {
        // Devolve os deltas ao buffer para não perder.
        for (const dim of ['domain', 'funnel', 'country']) {
            for (const [key, o] of Object.entries(dimSnap[dim] || {})) {
                if (!pendingDimDelta[dim][key]) pendingDimDelta[dim][key] = { allowed: 0, blocked: 0 };
                pendingDimDelta[dim][key].allowed += (o.allowed || 0);
                pendingDimDelta[dim][key].blocked += (o.blocked || 0);
            }
        }
        console.error('⚠️ Cloaking dims flush failed:', err.message);
    }
}

async function flushDimsToDb(dimSnap) {
    const rows = [];
    for (const dim of ['domain', 'funnel', 'country']) {
        for (const [key, o] of Object.entries(dimSnap[dim] || {})) {
            if ((o.allowed || 0) === 0 && (o.blocked || 0) === 0) continue;
            rows.push([dim, String(key).slice(0, 120), o.allowed || 0, o.blocked || 0]);
        }
    }
    if (!rows.length) return;
    if (!_dimsTableReady) {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS cloaking_daily_dims (
                date date NOT NULL,
                dim text NOT NULL,
                dim_key text NOT NULL,
                allowed bigint NOT NULL DEFAULT 0,
                blocked bigint NOT NULL DEFAULT 0,
                updated_at timestamptz NOT NULL DEFAULT now(),
                PRIMARY KEY (date, dim, dim_key)
            )
        `);
        _dimsTableReady = true;
    }
    for (const [dim, key, allowed, blocked] of rows) {
        await pool.query(`
            INSERT INTO cloaking_daily_dims (date, dim, dim_key, allowed, blocked, updated_at)
            VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date, $1, $2, $3, $4, now())
            ON CONFLICT (date, dim, dim_key) DO UPDATE SET
                allowed = cloaking_daily_dims.allowed + EXCLUDED.allowed,
                blocked = cloaking_daily_dims.blocked + EXCLUDED.blocked,
                updated_at = now()
        `, [dim, key, allowed, blocked]);
    }
}

// Start periodic flush (only once)
let flushTimer = null;
function startFlushTimer() {
    if (flushTimer) return;
    flushTimer = setInterval(flushPendingToDb, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
    // Also flush on shutdown signals
    const flushOnExit = async () => {
        try { await flushPendingToDb(); } catch {}
    };
    process.once('SIGTERM', flushOnExit);
    process.once('SIGINT', flushOnExit);
    process.once('beforeExit', flushOnExit);
}

function pushRecent(arr, entry) {
    arr.unshift(entry);
    if (arr.length > 50) arr.length = 50;
}

// ── Bot detection patterns ──
const BOT_PATTERNS = [
    /googlebot/i,
    /bingbot/i,
    /slurp/i,
    /duckduckbot/i,
    /baiduspider/i,
    /yandexbot/i,
    /facebookexternalhit/i,
    /facebot/i,
    /twitterbot/i,
    /linkedinbot/i,
    /whatsapp/i,
    /telegrambot/i,
    /pinterestbot/i,
    /perfectpay/i,
    /hotmart/i,
    /monetizze/i,
    /semrush/i,
    /ahrefs/i,
    /mj12bot/i,
    /dotbot/i,
    /petalbot/i,
    /bytespider/i,
    /gptbot/i,
    /chatgpt/i,
    /claudebot/i,
    /applebot/i,
    /headlesschrome/i,
    /phantomjs/i,
    /puppeteer/i,
    /playwright/i,
    /selenium/i,
    /crawl/i,
    /spider/i,
    /bot\b/i,
    /scraper/i
];

// ── AdSpy Tools detection (ZERO risk - these are spy tool User-Agents) ──
const ADSPY_PATTERNS = [
    /adspy/i,
    /bigspy/i,
    /poweradspy/i,
    /dropispy/i,
    /pipiads/i,
    /adplexity/i,
    /spyfu/i,
    /socialadscout/i,
    /adbeat/i,
    /whatrunswhere/i,
    /adsector/i,
    /anstrex/i,
    /adsviser/i,
    /adheart/i,
    /minea/i,
    /droppoint/i,
    /ecomhunt/i,
    /niche\s*scraper/i,
    /commerce\s*inspector/i,
    /intelligynce/i,
    /sell\s*the\s*trend/i,
    /pexda/i,
    /thieve/i,
    /spypush/i,
    /mobidea/i,
    /adplexity/i
];

// ── Suspicious Referrers (spy/scraper sites - ZERO risk to block) ──
const SUSPICIOUS_REFERRERS = [
    'adspy.com',
    'bigspy.com',
    'poweradspy.com',
    'dropispy.com',
    'pipiads.com',
    'adplexity.com',
    'spyfu.com',
    'socialadscout.com',
    'anstrex.com',
    'adheart.me',
    'minea.com',
    'droppoint.io',
    'ecomhunt.com',
    'nichescraper.com',
    'commerceinspector.com',
    'pexda.com',
    'thieve.co',
    'spypush.com',
    'similarweb.com',
    'builtwith.com',
    'wappalyzer.com'
];

// ── Datacenter/Cloud Provider ASN names (scrapers often run on these) ──
const DATACENTER_PATTERNS = [
    /amazon/i,
    /aws/i,
    /google\s*cloud/i,
    /microsoft\s*azure/i,
    /digitalocean/i,
    /linode/i,
    /vultr/i,
    /ovh/i,
    /hetzner/i,
    /contabo/i,
    /hostinger/i,
    /cloudflare/i,
    /oracle\s*cloud/i,
    /ibm\s*cloud/i,
    /alibaba\s*cloud/i,
    /tencent\s*cloud/i,
    /scaleway/i,
    /upcloud/i
];

// ── Serviços de privacidade de CONSUMIDOR (não são robôs) ───────────────────
// Apple/iCloud Private Relay, Cloudflare WARP e VPNs de consumidor são usados
// por COMPRADOR REAL (iPhone/usuário privativo). O IPinfo marca muitos desses
// IPs como hosting/proxy — e a flag booleana `relay` FALHA pro iCloud Private
// Relay (vem relay=false, hosting=true) — então eles caíam no bloqueio de
// 'datacenter'. Reconhecemos pelo NOME do serviço (vpnInfo.org/isp), que é
// confiável. Revisor da Meta NÃO usa isso (cai em meta_ip/AS32934), então
// liberar esse grupo (com sinal de anúncio) recupera lead real sem abrir a
// oferta pra robô de nuvem nem pro revisor.
const CONSUMER_PRIVACY_RE = /(icloud|apple)\s*private\s*relay|private\s*relay|cloudflare\s*warp|\bwarp\b|nord\s*vpn|nordvpn|mullvad|proton\s*vpn|protonvpn|surfshark|express\s*vpn|expressvpn|cyberghost|tunnelbear|windscribe|ipvanish|vypr\s*vpn|vyprvpn|private\s*internet\s*access|hide\.?me|mozilla\s*vpn/i;
function isConsumerPrivacyService(vpnInfo) {
    if (!vpnInfo) return false;
    if (vpnInfo.relay) return true; // Apple Private Relay quando a flag vem certa
    const name = String(vpnInfo.org || vpnInfo.isp || '');
    return CONSUMER_PRIVACY_RE.test(name);
}

// ── Rate limiting cache (IP -> { count, firstRequestTime }) ──
const rateLimitCache = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute window
const RATE_LIMIT_MAX_REQUESTS = 30; // max 30 page requests per minute (very generous)
const RATE_LIMIT_CLEANUP_INTERVAL = 5 * 60 * 1000; // cleanup every 5 min

// Cleanup old rate limit entries periodically
setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of rateLimitCache) {
        if (now - data.firstRequestTime > RATE_LIMIT_WINDOW_MS * 2) {
            rateLimitCache.delete(ip);
        }
    }
}, RATE_LIMIT_CLEANUP_INTERVAL).unref?.();

function checkRateLimit(ip) {
    if (!ip) return false; // can't rate limit without IP
    
    const now = Date.now();
    const data = rateLimitCache.get(ip);
    
    if (!data) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false; // not rate limited
    }
    
    // Reset window if expired
    if (now - data.firstRequestTime > RATE_LIMIT_WINDOW_MS) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false;
    }
    
    // Increment and check
    data.count++;
    if (data.count > RATE_LIMIT_MAX_REQUESTS) {
        return true; // RATE LIMITED
    }
    
    return false;
}

function isAdSpyTool(ua) {
    if (!ua) return false;
    return ADSPY_PATTERNS.some(p => p.test(ua));
}

function isSuspiciousReferrer(referrer) {
    if (!referrer) return false;
    const lower = referrer.toLowerCase();
    return SUSPICIOUS_REFERRERS.some(domain => lower.includes(domain));
}

// ── Mobile detection via User-Agent ──
const MOBILE_PATTERNS = [
    /Android/i,
    /webOS/i,
    /iPhone/i,
    /iPad/i,
    /iPod/i,
    /BlackBerry/i,
    /IEMobile/i,
    /Opera Mini/i,
    /Mobile/i,
    /mobile/i,
    /CriOS/i,
    /FxiOS/i
];

function isBot(ua) {
    if (!ua) return true; // no UA = suspicious
    return BOT_PATTERNS.some(p => p.test(ua));
}

function isMobile(ua) {
    if (!ua) return false;
    return MOBILE_PATTERNS.some(p => p.test(ua));
}

// Detecta prefetch / link-preview (Meta, Messenger, Slack, iMessage, navegadores
// com prerender). Headers padronizados: Sec-Purpose: prefetch;prerender,
// Purpose/X-Purpose: prefetch|preview, X-Moz: prefetch, Next-Router-Prefetch.
// Nenhum é enviado quando o usuário realmente NAVEGA para a página, então marcar
// como white é seguro (não bloqueia comprador real).
function isPreviewFetch(req) {
    const h = req.headers || {};
    const vals = [h['sec-purpose'], h['purpose'], h['x-purpose'], h['x-moz'], h['x-prefetch']];
    for (const v of vals) {
        if (v && /prefetch|prerender|preview/i.test(String(v))) return true;
    }
    return false;
}

function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = forwarded.split(',')[0].trim();
        if (first) return first;
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress || null;
}

// ── Faixas de IP da Meta/Facebook (AS32934, publicadas pela Meta) ──
// Requests vindas destes IPs são crawler / link-preview / prefetch da Meta —
// NUNCA um comprador real. O in-app browser do Instagram/Facebook navega pelo
// IP do CELULAR do usuário (operadora), não pelos servidores da Meta; e os
// previews/varreduras saem daqui. Logo, servir SEMPRE white é risco zero de
// conversão. A lista é ADITIVA: no pior caso deixamos de pegar um range novo
// (o allowlist estrito ainda cobre), mas jamais bloqueia usuário real (o espaço
// é 100% da Meta). Pode defasar; revisar de tempos em tempos.
const META_CIDRS_V4 = [
    '31.13.24.0/21', '31.13.64.0/18', '45.64.40.0/22', '66.220.144.0/20',
    '69.63.176.0/20', '69.171.224.0/19', '74.119.76.0/22', '102.132.96.0/20',
    '103.4.96.0/22', '129.134.0.0/16', '157.240.0.0/16', '173.252.64.0/18',
    '179.60.192.0/22', '185.60.216.0/22', '204.15.20.0/22'
];

function ipToLong(ip) {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    let n = 0;
    for (const o of parts) {
        const x = parseInt(o, 10);
        if (isNaN(x) || x < 0 || x > 255) return null;
        n = (n * 256) + x;
    }
    return n >>> 0;
}

function ipv4InCidr(ip, cidr) {
    const [base, bitsStr] = cidr.split('/');
    const bits = parseInt(bitsStr, 10);
    const ipL = ipToLong(ip);
    const baseL = ipToLong(base);
    if (ipL === null || baseL === null) return false;
    if (bits <= 0) return true;
    if (bits >= 32) return ipL === baseL;
    const mask = (~((2 ** (32 - bits)) - 1)) >>> 0;
    return (ipL & mask) === (baseL & mask);
}

function isMetaIP(ip) {
    if (!ip) return false;
    let s = ip;
    if (s.startsWith('::ffff:')) s = s.substring(7);
    if (s.includes(':')) {
        const low = s.toLowerCase();
        // Alocações IPv6 principais da Meta (2a03:2880::/29 → 2a03:2880..2887).
        return /^2a03:288[0-7]:/.test(low) || low.startsWith('2620:0:1c00');
    }
    return META_CIDRS_V4.some(c => ipv4InCidr(s, c));
}

/**
 * Get country from cache - BLOCKING
 * Ensures Brazilian IPs are ALWAYS blocked, even on first visit
 * Trade-off: adds 100-300ms delay for first-time visitors
 */
async function getCountryCached(ip) {
    if (!ip) return null;

    const cached = geoResultCache.get(ip);
    if (cached && Date.now() - cached.ts < GEO_RESULT_TTL) {
        return cached.code;
    }

    // PRIMARY: offline GeoIP (instant, no rate limit). If it resolves a country
    // we trust it and skip the network call entirely — this is what stops BR
    // slipping through when ip-api.com is rate-limited/timing out.
    if (GEOIP_LOCAL_ENABLED) {
        const localCode = getCountryLocal(ip);
        if (localCode) {
            geoResultCache.set(ip, { code: localCode, ts: Date.now() });
            return localCode;
        }
    }

    try {
        const geo = await getCountryFromIP(ip);
        const code = geo?.country_code?.toUpperCase() || null;
        geoResultCache.set(ip, { code, ts: Date.now() });

        // Cleanup old entries periodically
        if (geoResultCache.size > 5000) {
            const now = Date.now();
            for (const [k, v] of geoResultCache) {
                if (now - v.ts > GEO_RESULT_TTL) geoResultCache.delete(k);
            }
        }

        return code;
    } catch {
        return null;
    }
}

// ── Funnel paths that should be cloaked ──
const FUNNEL_PREFIXES = [
    // WhatsApp (slugs originais)
    '/ingles', '/espanhol', '/portugues', '/frances', '/italiano', '/alemao',
    '/en', '/es', '/pt', '/fr', '/it', '/de', '/mtz-en', '/mtz-es',
    // Instagram (slugs originais)
    '/insta-es', '/insta-en', '/insta-fr', '/insta-pt', '/insta-it', '/insta-de',
    '/report-en', '/vw', '/vw-es', '/vw-fr', '/vw-pt', '/vw-it', '/vw-de',
    // Outros funis
    '/snap-en', '/tinder-en',
    '/credits-en', '/credits-es', '/credits-pt', '/credits-fr', '/credits-it', '/credits-de', '/credits/upsell',
    // tryfidelo.pro — slugs organizadas (mesmos funis, rotas limpas)
    '/whatsapp', '/instagram', '/fidelo',
    // /dfc — funil Vireon (Next exportado, idioma no cliente)
    '/dfc',
    // /aff — réplica de todos os funis e upsells sob prefixo único
    '/aff'
];

// Paths that should NEVER be cloaked (API, admin, webhooks, tracking).
// '/white' holds our INTERNAL rotating white pages — they are the safe
// destination, so they must stay reachable (never re-cloaked) even on ad
// domains that otherwise cloak everything.
// '/familyguard' é a white page E um funil real de 7 etapas. Num domínio de
// cloaking (ex.: tryfidelo.pro) o middleware cloaca TUDO que não é skip, então,
// fora do skip, todo request a /familyguard/* de um visitante "bloqueado"
// (desktop, sem sinal de anúncio, datacenter) recebia o index.html servido
// INLINE na URL da sub-página (age.html, apps.html...) → toda etapa virava a
// pergunta 1 e o clique voltava pra ela mesma → o quiz nunca avançava. Precisa
// estar no SKIP pra o funil navegar de verdade. Isto NÃO impede o cloaker de
// servir a white: deliverWhite/readInternalWhiteHtml lê o arquivo DIRETO do
// disco (fs.readFileSync), não re-requisita pela rota. E mostrar o FamilyGuard
// real a bot/revisor é exatamente o que se quer (produto legítimo).
// '/privacy' nunca cloaca: o Gmail e o Yahoo exigem link de privacidade que
// funcione pra quem manda volume, e quem abre esse link é justamente o perfil que
// o cloaker bloqueia (desktop, sem sinal de anúncio) — inclusive o filtro.
const SKIP_PREFIXES = ['/api/', '/admin', '/crm', '/t/', '/go/pp', '/go/ln', '/painel', '/tracking', '/tracking-3d', '/ao-vivo', '/ao-vivo-3d', '/insta-stalker/shared/', '/snap-stalker/shared/', '/tinder-spy/shared/', '/white', '/afiliados', '/familyguard', '/cybershield', '/fidelo', '/privacy', '/contingencia-slug',
    // Réplica sob /aff: as páginas de funil continuam cloakadas, mas as pastas
    // compartilhadas não (os .html de lá são termos/privacidade e precisam abrir
    // para o revisor, igual ao motivo de '/privacy' acima).
    '/aff/shared/', '/aff/js/', '/aff/whatsapp-profile-photos-women/'];

// Path SUFFIXES that should never be cloaked even when inside a funnel prefix.
// Cloaking is meant ONLY for the FRONT funnel (landing/quiz/chat/cta, e.g.
// /ingles/light). Post-purchase pages must stay reachable from any device
// and country, otherwise we lock out real customers and our own reviewers.
//  - recovery: email-recovery bridges (links live only in inboxes, opened
//    from any device/country; not exposed to ad reviewers).
//  - upsell:   post-purchase 1-click upsells. The PerfectPay manager must be
//    able to open these to review them, and they are rendered on PerfectPay's
//    domain after checkout. Price visibility for these pages is controlled
//    separately by /api/upsell-mode, so cloaking here is both wrong and
//    harmful (it would block the manager and Brazilian/desktop buyers).
const SKIP_SUFFIX_PATTERNS = [
    /\/recovery(\/|$)/i,
    /\/upsell(\/|$)/i,
    /\/remarketing(\/|$)/i,
    /\/refund(\/|$)/i
];

// ── Asset extensions that should NOT be counted in cloaking stats ──
// These are loaded automatically by browsers after the main page loads.
// Counting them would inflate visitor numbers by 10-20x.
const ASSET_EXTENSIONS = [
    '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico',
    '.woff', '.woff2', '.ttf', '.eot', '.otf',
    '.mp3', '.mp4', '.webm', '.ogg', '.wav',
    '.json', '.xml', '.txt', '.map', '.pdf'
];

function isAssetRequest(pathname) {
    const lower = pathname.toLowerCase();
    return ASSET_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function isFunnelPath(pathname) {
    const lower = pathname.toLowerCase();
    return FUNNEL_PREFIXES.some(p => lower === p || lower.startsWith(p + '/'));
}

// Funis de Instagram que devem SEMPRE exigir sinal de anúncio Meta (fbclid/_fbc/
// _fbp/utm meta) para servir a página real. Fecha as varreduras furtivas que o
// Meta faz em destinos NOVOS (UA de celular, IP US, sem click id) — que hoje
// passam nas regras gerais e veriam a página black com marca Instagram.
// /insta-pt fica de fora: já cai nas regras estritas do funil PT (locale 'pt').
// Inclui /instagram para as novas slugs organizadas em tryfidelo.pro
const INSTA_STRICT_PREFIXES = ['/insta-en', '/insta-es', '/insta-fr', '/insta-it', '/insta-de', '/report-en', '/vw', '/vw-es', '/vw-fr', '/vw-pt', '/vw-it', '/vw-de', '/instagram'];
function isInstaStrictFunnel(pathname) {
    const lower = pathname.toLowerCase();
    return INSTA_STRICT_PREFIXES.some(p => lower === p || lower.startsWith(p + '/'));
}

function isSkipPath(pathname) {
    const lower = pathname.toLowerCase();
    if (SKIP_PREFIXES.some(p => lower.startsWith(p))) return true;
    if (SKIP_SUFFIX_PATTERNS.some(re => re.test(lower))) return true;
    return false;
}

/**
 * Creates the cloaking middleware.
 * Call once at startup, returns the Express middleware function.
 */
function createCloakingMiddleware() {
    let enabled = (process.env.CLOAKING_ENABLED || 'true').toLowerCase() === 'true';
    const whiteURL = process.env.CLOAKING_WHITE_URL || '';
    // Optional POOL of white pages for rotation: reduces fingerprinting of a
    // single safe page and lets you swap a burned one without downtime. Comma
    // separated. Falls back to the single CLOAKING_WHITE_URL when empty.
    const whitePool = (process.env.CLOAKING_WHITE_URLS || '')
        .split(',').map(s => s.trim()).filter(Boolean);
    if (whitePool.length === 0 && whiteURL) whitePool.push(whiteURL);
    // Sem env configurada, cai nas white pages EN locais em vez de desligar o
    // cloaking silenciosamente (ver WHITE_POOL_EN_LOCAL).
    if (whitePool.length === 0) whitePool.push(...WHITE_POOL_EN_LOCAL);

    // ── Locale-specific white page pools ──
    // Todos os idiomas usam o FamilyGuard. O idioma é detectado automaticamente
    // pelo JS do FamilyGuard via IP (/api/geo) ou navigator.language.
    // As envs continuam funcionando para override se necessário.
    const whitePoolES = (process.env.CLOAKING_WHITE_URLS_ES || '/familyguard/')
        .split(',').map(s => s.trim()).filter(Boolean);
    const whitePoolPT = (process.env.CLOAKING_WHITE_URLS_PT || '/familyguard/')
        .split(',').map(s => s.trim()).filter(Boolean);
    const whitePoolFR = (process.env.CLOAKING_WHITE_URLS_FR || '/familyguard/')
        .split(',').map(s => s.trim()).filter(Boolean);
    const whitePoolIT = (process.env.CLOAKING_WHITE_URLS_IT || '/familyguard/')
        .split(',').map(s => s.trim()).filter(Boolean);
    const whitePoolDE = (process.env.CLOAKING_WHITE_URLS_DE || '/familyguard/')
        .split(',').map(s => s.trim()).filter(Boolean);

    // Selection strategy: 'random' (default) | 'rotate' (round-robin) |
    // 'domain' (deterministic per front domain, so each ad domain keeps its own
    // consistent white page — easier to reason about per-domain reviews).
    let whiteStrategy = (process.env.CLOAKING_WHITE_STRATEGY || 'random').toLowerCase();
    let whiteRotateIdx = 0;

    /**
     * Detect funnel locale from request path
     */
    function detectFunnelLocale(req) {
        const p = (req.path || '').toLowerCase();

        // tryfidelo.pro — slugs organizadas: /whatsapp/{lang}/, /instagram/{lang}/
        const cleanMatch = p.match(/^\/(whatsapp|instagram)\/(en|es|pt|fr|de|it)(?:\/|$)/);
        if (cleanMatch) return cleanMatch[2];

        // /aff/{canal}/{idioma}/ — o idioma é o 2º segmento depois do canal e já
        // vem como sigla, então não precisa das regras por nome de pasta abaixo.
        const affMatch = p.match(/^\/aff\/(?:whatsapp|insta-stalker|tinder-spy|snap-stalker|credits)\/(en|es|pt|fr|de|it)(?:-iso)?(?:\/|$)/);
        if (affMatch) return affMatch[1];

        // Spanish funnels
        if (p.startsWith('/espanhol') || p.startsWith('/es') || p.startsWith('/mtz-es') || p.startsWith('/insta-es')) {
            return 'es';
        }
        // Portuguese funnels
        if (p.startsWith('/portugues') || p.startsWith('/pt') || p.startsWith('/insta-pt')) {
            return 'pt';
        }
        // French funnels
        if (p.startsWith('/frances') || p.startsWith('/fr') || p.startsWith('/insta-fr')) {
            return 'fr';
        }
        // Italian funnels
        if (p.startsWith('/italiano') || p.startsWith('/it') || p.startsWith('/insta-it')) {
            return 'it';
        }
        // German funnels
        if (p.startsWith('/alemao') || p.startsWith('/de') || p.startsWith('/insta-de')) {
            return 'de';
        }
        // English funnels (default)
        return 'en';
    }

    /**
     * Get the white page pool for a given locale
     */
    function getPoolForLocale(locale) {
        switch (locale) {
            case 'es':
                return whitePoolES.length > 0 ? whitePoolES : whitePool;
            case 'pt':
                return whitePoolPT.length > 0 ? whitePoolPT : whitePool;
            case 'fr':
                return whitePoolFR.length > 0 ? whitePoolFR : whitePool;
            case 'it':
                return whitePoolIT.length > 0 ? whitePoolIT : whitePool;
            case 'de':
                return whitePoolDE.length > 0 ? whitePoolDE : whitePool;
            default:
                return whitePool;
        }
    }

    function pickWhiteURL(req) {
        const locale = detectFunnelLocale(req);
        const pool = getPoolForLocale(locale);

        if (pool.length === 0) return whiteURL || '';
        if (pool.length === 1) return pool[0];

        if (whiteStrategy === 'domain') {
            const host = (req.hostname || '').toLowerCase();
            let h = 0;
            for (let i = 0; i < host.length; i++) h = (h * 31 + host.charCodeAt(i)) >>> 0;
            return pool[h % pool.length];
        }
        if (whiteStrategy === 'rotate') {
            const u = pool[whiteRotateIdx % pool.length];
            whiteRotateIdx = (whiteRotateIdx + 1) % pool.length;
            return u;
        }
        return pool[Math.floor(Math.random() * pool.length)];
    }

    // Blog CyberShield: o idioma da página branca segue o país do IP (geoip local,
    // sem espera de API). Sem país, cai no idioma do navegador e depois no do funil.
    const WHITE_LANG_PATH = {
        pt: '/cybershield/',
        en: '/cybershield/en/',
        es: '/cybershield/es/',
        fr: '/cybershield/fr/',
        it: '/cybershield/it/',
        de: '/cybershield/de/',
    };
    const CC_LANG = {
        pt: ['BR', 'PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL'],
        es: ['ES', 'MX', 'AR', 'CO', 'CL', 'PE', 'VE', 'EC', 'GT', 'CU', 'BO', 'DO', 'HN', 'PY', 'SV', 'NI', 'CR', 'PA', 'UY', 'PR'],
        fr: ['FR', 'MC', 'BE', 'LU', 'SN', 'CI', 'CM', 'HT', 'MG'],
        it: ['IT', 'SM', 'VA'],
        de: ['DE', 'AT', 'CH', 'LI'],
    };
    function langFromCountry(cc) {
        const c = String(cc || '').toUpperCase();
        if (!c) return null;
        for (const [lang, list] of Object.entries(CC_LANG)) {
            if (list.includes(c)) return lang;
        }
        return 'en';
    }
    function cybershieldPath(req) {
        // 1) Escolha explícita do visitante (cookie do seletor) manda.
        let lang = null;
        try {
            const ck = String((req.cookies && req.cookies.cyberShieldLang) || '').toLowerCase();
            if (['pt', 'es', 'en', 'fr', 'it', 'de'].includes(ck)) lang = ck;
        } catch (_) {}
        // 2) Senão, idioma pelo país do IP.
        if (!lang) {
            try {
                const cc = require('../services/geolocation').getCountryLocal(getClientIP(req));
                lang = langFromCountry(cc);
            } catch (_) {}
        }
        if (!lang) {
            const al = String(req.headers['accept-language'] || '').toLowerCase();
            const m = al.match(/\b(pt|es|fr|it|de|en)\b/);
            if (m) lang = m[1];
        }
        if (!lang) lang = detectFunnelLocale(req);
        // Cada idioma tem sua árvore completa (mesmo blog em todos os domínios).
        const HOMES = {
            pt: '/cybershield/',
            es: '/cybershield/es/',
            en: '/cybershield/en/',
            fr: '/cybershield/fr/',
            it: '/cybershield/it/',
            de: '/cybershield/de/'
        };
        return { target: HOMES[lang] || HOMES.en, lang };
    }
    const blockedCountries = (process.env.CLOAKING_BLOCKED_COUNTRIES || 'BR')
        .split(',').map(c => c.trim().toUpperCase()).filter(Boolean);
    const blockDesktop = (process.env.CLOAKING_BLOCK_DESKTOP || 'true').toLowerCase() === 'true';
    const cloakDomains = (process.env.CLOAKING_DOMAINS || '')
        .split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
    // O domínio de marca trocou de TLD (tryfidelo.com -> .pro) e o env mora no
    // dashboard, não no repositório: uma env ainda com o TLD antigo deixaria o
    // funil novo servido direto, sem cloak. As duas formas valem.
    for (const d of [...cloakDomains]) {
        if (d === 'tryfidelo.com') cloakDomains.push('tryfidelo.pro');
        if (d === 'tryfidelo.pro') cloakDomains.push('tryfidelo.com');
    }

    // ── Advanced filter toggles (can be changed at runtime via admin panel) ──
    let filterAdSpy = true;      // Block AdSpy tools (ZERO risk - always on by default)
    let filterReferrer = true;   // Block suspicious referrers (ZERO risk - always on by default)
    let filterRateLimit = true;  // Block rate-limited IPs (LOW risk - on by default)
    // Datacenter/hosting IPs → white. Comprador real está em 4G/Wi-Fi residencial,
    // nunca saindo de um datacenter; sondas/varreduras (inclusive as furtivas do
    // Meta com UA de celular) saem de hosting. Servir a white a esses IPs é ganho
    // de segurança com risco ~zero. Requer IPINFO (privacy DB) para classificar.
    let filterDatacenter = (process.env.CLOAKING_FILTER_DATACENTER || 'false').toLowerCase() === 'true';
    let filterVPN = (process.env.CLOAKING_FILTER_VPN || 'false').toLowerCase() === 'true'; // (ainda OFF por padrão: bloqueia muitos usuários reais)
    // Allowlist gate: only show the offer to traffic that carries an ad/campaign
    // signal (fbclid/gclid/paid utm/secret token), persisted via a cookie so
    // deeper funnel pages stay reachable. MEDIUM risk: organic/direct visits and
    // campaigns WITHOUT tracking params (some email blasts) would get the white
    // page, so it ships OFF by default — turn on once you confirm your real
    // traffic carries params.
    let filterClickId = (process.env.CLOAKING_REQUIRE_CLICKID || 'false').toLowerCase() === 'true';
    // Header anomaly: block requests with no Accept-Language AND no Accept on an
    // HTML GET (a strong headless/bot tell). LOW-MEDIUM risk — OFF by default.
    let filterHeaders = (process.env.CLOAKING_FILTER_HEADERS || 'false').toLowerCase() === 'true';

    // ── White-page delivery mode ──
    // 'redirect' (default): 302 to whiteURL (current behaviour).
    // 'inline': fetch whiteURL and serve it at 200 on the SAME url (no redirect
    //   signature, stealthier). Falls back to 302 on any fetch error/timeout.
    // Default 'inline': serve a white page NA MESMA URL (200). O 302 antigo para
    // um path chamado "/white/..." é assinatura clássica de cloaking (o crawler
    // recebe redirect, o usuário recebe 200 — discrepância fácil de detectar).
    // Reverter com CLOAKING_WHITE_MODE=redirect.
    let whiteMode = (process.env.CLOAKING_WHITE_MODE || 'inline').toLowerCase();
    const adToken = (process.env.UPSELL_AD_TOKEN || '').trim();
    const PASS_COOKIE = 'cloak_pass';
    const PASS_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
    const CLICK_ID_KEYS = ['fbclid', 'gclid', 'ttclid', 'twclid', 'msclkid', 'wbraid', 'gbraid'];
    const PAID_UTM_SRC_RE = /(fb|face|ig|insta|meta|google|gads|adwords|tiktok|tt|kwai|bing|cpc|ppc|paid|ads)/i;
    // Código de afiliado PerfectPay: PPA + alfanumérico (ex.: PPA25JP6). Só isto
    // conta como sinal de afiliado — antes qualquer ?ref= (mesmo lixo/bot)
    // liberava a black. Sonda de crawler não carrega um PPA válido.
    const AFF_CODE_RE = /^PPA[0-9A-Z]{3,}$/i;
    // Códigos gerados pela NOSSA plataforma (afiliados Paggins/master) não
    // seguem o padrão PPA — ex.: GUSTAV6BA2, ANDERSF2AE. Sem aceitá-los, o
    // afiliado anunciava e caía na white com o cloak ligado. A regex é frouxa
    // de propósito; o banco confirma abaixo (cache + consulta pontual).
    const AFF_CODE_LIVRE_RE = /^[A-Z]{3,12}[0-9A-Z]{2,6}$/i;
    const affCodeValidoCache = new Map(); // codigo -> { ok, exp }
    const AFF_CODE_TTL_MS = 10 * 60 * 1000;
    let poolAfiliados = null;
    function poolDeAfiliados() {
        if (poolAfiliados !== null) return poolAfiliados;
        try { poolAfiliados = require('../database'); } catch (_) { poolAfiliados = false; }
        return poolAfiliados;
    }
    // Consulta assíncrona usada só para código fora do padrão PPA (mais lento,
    // então nunca bloqueia o caminho quente). Erro de banco não vira bloqueio:
    // o código com cara de código passa mesmo sem confirmação.
    async function affCodeExiste(codigo) {
        const agora = Date.now();
        const c = affCodeValidoCache.get(codigo);
        if (c && c.exp > agora) return c.ok;
        const pool = poolDeAfiliados();
        let ok = false;
        if (pool && typeof pool.query === 'function') {
            try {
                const r = await pool.query('SELECT 1 FROM afiliado_codigos WHERE codigo = $1 LIMIT 1', [codigo]);
                ok = r.rows.length > 0;
            } catch (_) { ok = true; }
        } else {
            ok = true;
        }
        affCodeValidoCache.set(codigo, { ok, exp: agora + AFF_CODE_TTL_MS });
        if (affCodeValidoCache.size > 5000) {
            for (const [k, v] of affCodeValidoCache) if (v.exp <= agora) affCodeValidoCache.delete(k);
        }
        return ok;
    }
    // UA do navegador in-app do Meta (clique de anúncio abre aqui). É sinal
    // positivo forte de comprador real vindo do Insta/FB; ajuda quando o hop
    // derruba o fbclid. O crawler do Meta usa facebookexternalhit (já é bot),
    // nunca a UA do app.
    const META_INAPP_UA_RE = /\b(FBAN|FBAV|FB_IAB|FBIOS|Instagram)\b/i;

    async function hasGoodTrafficSignal(req, opts) {
        opts = opts || {};
        // Already-verified visitor (cookie set on a previous funnel page)
        if (req.cookies && req.cookies[PASS_COOKIE] === '1') return true;
        // Navegador in-app do Meta (Instagram/Facebook) → comprador real
        const ua = req.headers['user-agent'] || '';
        if (META_INAPP_UA_RE.test(ua)) return true;
        const q = req.query || {};
        for (const k of CLICK_ID_KEYS) { if (q[k]) return true; }
        const us = (q.utm_source || '').toString();
        if (us && PAID_UTM_SRC_RE.test(us)) return true;
        if (adToken) {
            const blob = [q.utm_source, q.utm_medium, q.utm_campaign, q.utm_content, q.utm_term]
                .filter(Boolean).join(' ');
            if (blob.indexOf(adToken) !== -1) return true;
        }
        // ── Tráfego de AFILIADO (PerfectPay) ──
        // Afiliados anunciam pro link go.centerpag.com/...?ref=<CODIGO>, que
        // redireciona pro nosso domínio. Esse hop pode NÃO repassar o fbclid.
        // O referer do hop ainda conta: o comprador real vem desse redirecionamento.
        // O ?ref=PPA sozinho NÃO abre a black no Instagram (opts.ignoreAffQuery):
        // a URL do anúncio levava o revisor do Meta direto no funil preto e o
        // Meta queimava a string exata. Sondas chegam sem referer e sem fbclid.
        const refHost = (req.headers['referer'] || req.headers['referrer'] || '').toLowerCase();
        if (refHost.includes('centerpag.com') || refHost.includes('perfectpay.com')) return true;
        if (!opts.ignoreAffQuery) {
            const affVals = [q.ref, q.aff, q.afiliado, q.affiliate, q.src_aff, q.src];
            const codigos = affVals.map(v => String(v || '').trim()).filter(Boolean);
            // Formato PPA é do checkout PerfectPay: vale sempre. Formato livre é
            // código da nossa plataforma e ganha checagem no banco; os demais
            // valores (slug de campanha, hash) só contam se casar um código
            // conhecido — senão, `?ref=xyz` de sonda voltaria a abrir a black.
            const temPpa = codigos.some(c => AFF_CODE_RE.test(c));
            const candidatoLivre = codigos.find(c => AFF_CODE_LIVRE_RE.test(c));
            if (temPpa) return true;
            if (!candidatoLivre) return codigos.some(c => c.length >= 4 && c.length <= 40);
            if (await affCodeExiste(candidatoLivre)) return true;
            // Código com cara de código mas que o banco não conhece: ainda pode
            // ser campanha legítima sem cadastro; aceita se não parecer hash.
            return !/^[0-9a-f]{16,}$/i.test(candidatoLivre);
        }
        return false;
    }

    function hasHeaderAnomaly(req) {
        const al = req.headers['accept-language'];
        const ac = req.headers['accept'];
        // Real browsers loading an HTML page send both. Missing BOTH is a bot tell.
        return !al && !ac;
    }

    // ── Canário de lead perdido ──
    // Chamado em todo bloqueio. Se o request MESMO ASSIM trazia sinal forte de
    // clique de anúncio real (fbclid/UA in-app do Meta/PPA/utm pago/cookie de
    // passe) e o motivo NÃO é robô do Meta/bot/prefetch, registra como "lead
    // perdido". Esse número tem que ficar ~0 — é o alarme de lead real indo pra
    // white. Barato (só roda no caminho de bloqueio, não no de aprovação).
    const NAO_CONTA_LOST = new Set(['meta_ip', 'bot', 'prefetch']);
    async function contaLeadPerdido(req, reason, ip, ua) {
        try {
            if (NAO_CONTA_LOST.has(reason)) return;
            if (!(await hasGoodTrafficSignal(req))) return;
            stats.lostSignal = (stats.lostSignal || 0) + 1;
            stats.byReasonLost[reason] = (stats.byReasonLost[reason] || 0) + 1;
            pendingDelta.lost_signal = (pendingDelta.lost_signal || 0) + 1;
            pendingLostDelta[reason] = (pendingLostDelta[reason] || 0) + 1;
            pushRecent(stats.recentLost, {
                ts: new Date().toISOString(),
                ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                reason,
                host: cloakHostOf(req),
                ua: (ua || '').substring(0, 80),
                path: req.path,
                fbclid: !!(req.query && req.query.fbclid),
            });
        } catch (_) { /* nunca derruba o request */ }
    }

    // Serve the white page either as a 302 redirect or inline (200, no redirect).
    // 'inline' supports both internal targets (e.g. /white/guardnest/, served
    // by Express static) and external URLs (fetched and stamped with <base>).
    async function deliverWhite(req, res, next, opts) {
        // skipDims: não conta nos breakdowns por domínio/funil/país. Usado pro
        // robô do Meta (meta_ip) — ele não é visitante real e, contado, afundava
        // a aprovação das tabelas (ficava diferente dos 91% do topo, que já tira
        // o robô). Continua contado em blocked/by_reason normalmente.
        if (!(opts && opts.skipDims)) cloakTally(req, 'blocked');
        let target = pickWhiteURL(req);
        let langOverride = null;
        if (String(target).includes('cybershield')) {
            const picked = cybershieldPath(req);
            target = picked.target;
            langOverride = picked.lang;
        }
        if (!target) return res.status(404).end();
        if (whiteMode === 'inline') {
            // Internal target: serve o HTML da white page NA MESMA URL (200), sem
            // 302. O <base> injetado mantém os links internos dela funcionando.
            // Um 302 para um path chamado "/white/..." é uma assinatura clássica
            // de cloaking — servir inline elimina esse rastro.
            if (target.startsWith('/')) {
                try {
                    let html = readInternalWhiteHtml(target, langOverride);
                    // Coerência domínio<->white: canonical/hreflang/OG/JSON-LD com
                    // o HOST real do anúncio. O crawler vê um blog consistente,
                    // sem apontar para outro domínio.
                    if (String(target).includes('cybershield')) {
                        try {
                            const csSeo = require('../lib/cs-seo');
                            html = csSeo.injectCsSeo(html, {
                                host: req.headers.host,
                                pathname: target,
                                lang: langOverride || csSeo.langFromPath(target)
                            });
                        } catch (_) {}
                    }
                    res.set('Content-Type', 'text/html; charset=utf-8');
                    res.set('Cache-Control', 'no-store');
                    return res.status(200).send(html);
                } catch (e) {
                    // Fallback: rewrite interno (Express static) e, em último
                    // caso, o 302 no fim da função.
                    if (typeof next === 'function') {
                        req.url = target;
                        return next();
                    }
                }
            }
            // External target: fetch and inline the response body (legacy path,
            // used when CLOAKING_WHITE_URL points to a full https URL).
            if (typeof fetch === 'function') {
                try {
                    const ctrl = new AbortController();
                    const t = setTimeout(() => ctrl.abort(), 3500);
                    const upstream = await fetch(target, {
                        redirect: 'follow',
                        signal: ctrl.signal,
                        headers: { 'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0' }
                    });
                    clearTimeout(t);
                    if (upstream.ok) {
                        let html = await upstream.text();
                        try {
                            const origin = new URL(target).origin + '/';
                            if (/<head[^>]*>/i.test(html) && !/<base\s/i.test(html)) {
                                html = html.replace(/<head[^>]*>/i, (m) => `${m}<base href="${origin}">`);
                            }
                        } catch {}
                        res.set('Content-Type', 'text/html; charset=utf-8');
                        res.set('Cache-Control', 'no-store');
                        return res.status(200).send(html);
                    }
                } catch (e) {
                    console.error('[cloaking] inline fetch failed, falling back to 302:', e.message);
                }
            }
        }
        return res.redirect(302, target);
    }

    // ── Bypass: token vivo (app_settings) ou o da env até a primeira rotação ──
    const appSettings = require('../services/app-settings');
    function currentBypassToken() {
        const fromDb = String(appSettings.get('cloak_bypass_token', '') || '').trim();
        if (fromDb) return fromDb;
        return (process.env.CLOAKING_BYPASS_TOKEN || '').trim();
    }
    // Token FIXO só da auditoria (CI). Não gira, então o check de assets no
    // GitHub Actions para de quebrar todo dia quando o token principal roda.
    // Só serve pra bypass de cloaking (ver funil real) — não é credencial de admin.
    function auditBypassToken() {
        return (process.env.CLOAKING_AUDIT_TOKEN || '').trim();
    }
    function isBypassToken(tok) {
        if (!tok) return false;
        const rot = currentBypassToken();
        const aud = auditBypassToken();
        return (!!rot && tok === rot) || (!!aud && tok === aud);
    }
    const allowedIps = (process.env.CLOAKING_ALLOWED_IPS || '')
        .split(',').map(s => s.trim()).filter(Boolean);
    const BYPASS_COOKIE = 'cloak_bypass';
    const BYPASS_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
    const BYPASS_QUERY_KEYS = ['cloak_bypass', 'cb'];

    function getQueryToken(req) {
        for (const k of BYPASS_QUERY_KEYS) {
            if (req.query && typeof req.query[k] === 'string' && req.query[k]) return req.query[k];
        }
        return null;
    }

    function getCookieToken(req) {
        // cookie-parser populates req.cookies
        return (req.cookies && req.cookies[BYPASS_COOKIE]) || null;
    }

    const middleware = async (req, res, next) => {
        // ══════════════════════════════════════════════════════════════════
        // CLOAKER COMPLETO RELIGADO (18/11/2026): objetivo = aposentar o TWR.
        // O BOT_GUARD-only (que fazia `return next()` aqui e deixava o domínio
        // de oferta aberto) foi removido — agora roda todo o pipeline de
        // detecção (Meta IP, datacenter, geo, fingerprint, click-id gate, ML).
        // A borda que esconde o domínio real é o nosso Cloudflare Worker
        // (cloudflare-entry-worker/), que entra na frente via ENTRY_WORKER_SECRET.
        // ══════════════════════════════════════════════════════════════════
        const host = (req.hostname || '').toLowerCase();

        // Kill switch POR DOMÍNIO: desliga o cloaking inteiro (white page) num host
        // específico sem deploy. Usado quando o Meta sinaliza "redirecionamento
        // enganoso" num domínio e queremos servir o funil direto ali, SEM tocar
        // nos outros (tryfidelo/afiliados e go.zappdetect seguem cloakando).
        // Lista editável em app_settings.cloak_disabled_hosts (+ env CLOAKING_DISABLED_HOSTS).
        if (host && isCloakDisabledHost(host)) return next();
        // No computador de desenvolvimento o funil abre direto. Sem isso,
        // localhost cai na white page (FamilyGuard) e parece outra página.
        if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return next();

        const isCloakDomain = (cloakDomains.length > 0 && cloakDomains.some(d => host.includes(d)))
            || gestorDomains.isGestorHost(host);

        // Never cloak skip paths (API/admin/recovery/upsell) on ANY domain.
        // Checked first so the upsell/recovery exclusions also apply on
        // non-cloak domains (where the funnel-path branch below would
        // otherwise still cloak them, since /ingles/upsell is a funnel path).
        if (isSkipPath(req.path)) return next();

        // On cloaking domains: cloak everything else.
        // On other domains: only cloak funnel (front) paths.
        if (!isCloakDomain) {
            if (!isFunnelPath(req.path)) return next();
        }

        // Skip asset requests (CSS, JS, images, fonts, etc.)
        // These are loaded automatically by browsers and would inflate visitor counts
        if (isAssetRequest(req.path)) return next();

        // Skip if disabled
        if (!enabled) return next();

        // Precisa de pelo menos uma white page PARA O IDIOMA desta request. Antes
        // olhava só o pool base (env): com CLOAKING_WHITE_URLS vazio o cloaking
        // virava no-op em TODOS os idiomas — inclusive es/fr/it/de, que têm pool
        // local — e o crawler do Meta chegava na página real.
        if (getPoolForLocale(detectFunnelLocale(req)).length === 0) return next();

        // Skip non-GET requests (API calls etc)
        if (req.method !== 'GET') return next();

        const ua = req.headers['user-agent'] || '';
        const ip = getClientIP(req);

        // ── ENTRY WORKER HANDSHAKE (Cloudflare isca) ──────────────────────
        // O Worker do Cloudflare (honesthearth.com) já faz bot-detection + token
        // na borda e só manda HUMANO verificado pra cá. Este handshake deixa o
        // cloaker servir o funil direto pra esse tráfego, sem refazer a filtragem
        // (que barrava o humano porque o referer vira honesthearth, não facebook).
        //
        // Segredo DEDICADO (ENTRY_WORKER_SECRET), separado do bypass admin e que
        // NÃO rotaciona. Isolado: tráfego sem o param segue o fluxo normal, então
        // não afeta nada do que já existe. Ao reconhecer o ?ew=, seta cookie e
        // redireciona pra URL LIMPA (sem o segredo) — assim o pixel/Meta nunca
        // veem o segredo na URL da página onde dispara o PageView.
        const EW_SECRET = (process.env.ENTRY_WORKER_SECRET || '').trim();

        // ── REVERSE PROXY HANDSHAKE (Cloudflare Worker server-side fetch) ─
        // O Worker em modo proxy faz fetch server-side (sem cookie jar). Manda
        // o segredo via header HTTP (nunca no browser). Aditivo: tráfego sem o
        // header segue o fluxo normal.
        const PROXY_HEADER = (req.headers['x-zp-proxy'] || '').trim();
        if (EW_SECRET && PROXY_HEADER && PROXY_HEADER === EW_SECRET) {
            stats.bypassed++;
            return next();
        }

        const EW_COOKIE = 'cloak_ew';
        if (EW_SECRET) {
            const ewQ = (req.query && typeof req.query.ew === 'string') ? req.query.ew : '';
            const ewC = (req.cookies && req.cookies[EW_COOKIE]) || '';
            if (ewQ && ewQ === EW_SECRET) {
                try {
                    res.cookie(EW_COOKIE, EW_SECRET, {
                        maxAge: 30 * 24 * 60 * 60 * 1000,
                        httpOnly: true,
                        secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                        sameSite: 'lax',
                        path: '/'
                    });
                } catch {}
                stats.bypassed++;
                // Serve inline (sem 2º redirect) pra não matar o Landing Page View
                // do Meta. O ew fica na URL mas o pixel dispara na 1ª carga.
                return next();
            }
            if (ewC && ewC === EW_SECRET) {
                stats.bypassed++;
                return next();
            }
        }

        // ── BYPASS CHECK (runs before any block reason) ──
        // 1) Token via query or cookie. Query also persists as cookie for 30 days.
        //    Aceita o token rotativo OU o token fixo de auditoria (CI).
        if (currentBypassToken() || auditBypassToken()) {
            const qTok = getQueryToken(req);
            const cTok = getCookieToken(req);
            const matched = isBypassToken(qTok) || isBypassToken(cTok);
            if (matched) {
                if (isBypassToken(qTok)) {
                    // Persist so subsequent requests don't need ?cloak_bypass=...
                    try {
                        res.cookie(BYPASS_COOKIE, qTok, {
                            maxAge: BYPASS_COOKIE_MAX_AGE_MS,
                            httpOnly: true,
                            secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                            sameSite: 'lax',
                            path: '/'
                        });
                    } catch {}
                }
                stats.bypassed++;
                stats.byBypass.token++;
                pushRecent(stats.recentBypassed, {
                    ts: new Date().toISOString(),
                    ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                    via: 'token',
                    path: req.path,
                    ua: ua.substring(0, 60)
                });
                return next();
            }
        }
        // 2) IP allowlist (covers curl/healthchecks and your own static IPs)
        if (ip && allowedIps.length > 0 && allowedIps.includes(ip)) {
            stats.bypassed++;
            stats.byBypass.ip++;
            pushRecent(stats.recentBypassed, {
                ts: new Date().toISOString(),
                ip: ip.replace(/\d+$/, 'xxx'),
                via: 'ip',
                path: req.path,
                ua: ua.substring(0, 60)
            });
            return next();
        }

        // ── Consistência por visitante ──
        // Na primeira decisão gravamos um cookie (white ou ok). Nas visitas
        // seguintes o MESMO visitante recebe sempre a MESMA página. Isso fecha a
        // re-revisão: o Meta volta dias depois e compara; se a página mudasse de
        // uma visita pra outra, a oscilação por si só é sinal de cloaking.
        const STICKY = 'cloak_seen';
        const sticky = (req.cookies && req.cookies[STICKY]) || '';
        const setSticky = (val) => {
            try {
                res.cookie(STICKY, val, {
                    maxAge: 30 * 24 * 60 * 60 * 1000,
                    httpOnly: true,
                    secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                    sameSite: 'lax',
                    path: '/'
                });
            } catch (_) {}
        };
        if (sticky === 'w') {
            // STICKY-REVIEW (shadow): clique COM sinal de anúncio que caiu num
            // cloak_seen=w (ex.: leu o blog antes e agora clicou no anúncio) =
            // lead real potencialmente PRESO no white. Só mede, não muda nada.
            if (await hasGoodTrafficSignal(req)) {
                try { require('../services/dc-review').observeLost('sticky_stuck', {
                    host: cloakHostOf(req), path: req.path, ip, ua,
                    secChUa: req.headers['sec-ch-ua'] || null,
                    referer: req.headers['referer'] || req.headers['referrer'] || null
                }); } catch (e) {}
            }
            // A decisão é por visitante (cookie de 30 dias), mas até aqui o `w`
            // vencia QUALQUER coisa: quem tinha lido o site uma vez sem parâmetro
            // e depois clicava num anúncio (?fbclid) ou num link de afiliado
            // (?aff=PPA...) continuava na white por 30 dias. Sinal forte e FRESCO
            // na URL vale mais que o cookie — só os robôs da Meta, bots, prefetch
            // e desktop sem sinal seguem na white. O cookie não é sobrescrito, de
            // modo que a re-revisão do Meta continua vendo a mesma decisão.
            let sinalFresco = false;
            try { sinalFresco = await hasGoodTrafficSignal(req); } catch (e) { sinalFresco = false; }
            // Desktop sem sinal continua na white (mesma regra do fluxo normal),
            // salvo se o kill switch liberou desktop com sinal.
            const desktopOk = !blockDesktop || isMobile(ua)
                || (process.env.CLOAKING_DESKTOP_ALLOW_SIGNAL || 'true').toLowerCase() === 'false'
                || sinalFresco;
            if (sinalFresco && desktopOk && !isMetaIP(ip) && !isPreviewFetch(req) && !isBot(ua)) {
                stats.allowed++; pendingDelta.allowed++; cloakTally(req, 'allowed_sticky_signal');
                return next();
            }
            return deliverWhite(req, res, next);
        }
        if (sticky === 'ok') { stats.allowed++; pendingDelta.allowed++; cloakTally(req, 'allowed'); return next(); }

        // Parâmetro de TESTE: ?teste=1 abre o funil direto, sem white page. Serve
        // para conferir o link do catálogo (inclusive com ?aff=) sem depender de
        // cookie, click-id, país, bot ou desktop — é bypass explícito, não sinal.
        const chaveTeste = req.query && (req.query.teste || req.query.test);
        if (chaveTeste !== undefined && chaveTeste !== '' && chaveTeste !== '0') return next();

        // Fingerprint de automação marcado pelo JS (white OU oferta): navegador
        // headless/emulador confirmado no cliente cai na white. Passa pelo
        // canário: se um clique real (com fbclid) foi parar aqui, vira alarme.
        if (req.cookies && req.cookies.cloak_fp === '1') {
            contaBloqueio('fingerprint');
            contaLeadPerdido(req, 'fingerprint', ip, ua);
            setSticky('w');
            return deliverWhite(req, res, next);
        }

        // Faixas de crawler renovável (Google/Bing/TikTok + lista nossa em
        // runtime + feed remoto). A Meta segue tratada logo abaixo.
        if (ip && ipBlocklist.contains(ip)) {
            contaBloqueio('blocklist_ip');
            setSticky('w');
            return deliverWhite(req, res, next);
        }

        // ── REGRA DURA: IPs da Meta (AS32934) → SEMPRE white ──
        // Crawler/preview/prefetch da Meta saem destes IPs; comprador real nunca.
        // Roda antes de qualquer outra regra (só o bypass acima tem prioridade,
        // pra não atrapalhar nossos próprios testes).
        if (ip && isMetaIP(ip)) {
            contaBloqueio('meta_ip');
            cloakML.observe({ req, ip, allowed: false, reason: 'meta_ip', cc: null });
            pushRecent(stats.recentBlocked, {
                ts: new Date().toISOString(),
                ip: ip.replace(/\d+$/, 'xxx'),
                reason: 'meta_ip',
                host: cloakHostOf(req),
                ua: ua.substring(0, 80),
                path: req.path,
                ref: (req.headers['referer'] || '').substring(0, 60)
            });
            return deliverWhite(req, res, next, { skipDims: true });
        }

        let blockReason = null;
        const referrer = req.headers['referer'] || req.headers['referrer'] || '';

        // ── SPECIAL RULES FOR PORTUGUESE FUNNEL ──
        // PT funnel has different rules:
        // - Does NOT block Brazil (it's the target audience)
        // - ALWAYS blocks desktop (even emulated mobile via DevTools)
        // - REQUIRES Meta Ads traffic signals (fbclid, fbc, fbp, utm_source=fb/meta)
        // Funil PT = QUALQUER caminho PT (inclui /portugues, /pt e o funil de
        // Instagram /insta-pt). Antes só pegava /portugues, então o /insta-pt caía
        // nas regras GERAIS que bloqueiam o Brasil (CLOAKING_BLOCKED_COUNTRIES=BR)
        // — justamente o público-alvo dos anúncios PT. Reusa a detecção de locale
        // (que já classifica /insta-pt como 'pt') para liberar o Brasil aqui.
        const isPortugueseFunnel = detectFunnelLocale(req) === 'pt';
        
        if (isPortugueseFunnel) {
            // 1) Bot check
            if (isBot(ua)) {
                blockReason = 'bot';
            }
            
            // 2) STRICT desktop block - check multiple signals
            if (!blockReason) {
                const isMobileUA = isMobile(ua);
                const hasTouch = req.headers['sec-ch-ua-mobile'] === '?1';
                const hasMobileViewport = req.headers['viewport-width'] ? parseInt(req.headers['viewport-width']) < 768 : true;
                
                // Block if UA is not mobile OR if it looks like emulated mobile
                // (Chrome DevTools sets sec-ch-ua-mobile but real phones have other tells)
                if (!isMobileUA) {
                    blockReason = 'desktop';
                }
                // Additional emulation detection: check for suspicious patterns
                const suspiciousEmulation = ua.includes('HeadlessChrome') || 
                                           ua.includes('Puppeteer') ||
                                           (ua.includes('Chrome') && ua.includes('Mobile') && req.headers['sec-ch-ua-platform'] === '"Windows"');
                if (suspiciousEmulation) {
                    blockReason = 'desktop_emulated';
                }
            }
            
            // 3) REQUIRE Meta Ads traffic signals
            if (!blockReason) {
                const q = req.query || {};
                const hasFbclid = !!q.fbclid;
                const hasFbc = !!(req.cookies && req.cookies._fbc);
                const hasFbp = !!(req.cookies && req.cookies._fbp);
                const utmSource = (q.utm_source || '').toLowerCase();
                const hasMetaUtm = /(fb|face|ig|insta|meta)/i.test(utmSource);
                const hasPassCookie = !!(req.cookies && req.cookies[PASS_COOKIE] === '1');
                
                // Allow if has any Meta signal OR pass cookie (from previous valid visit)
                const hasMetaSignal = hasFbclid || hasFbc || hasFbp || hasMetaUtm || hasPassCookie;
                
                if (!hasMetaSignal) {
                    blockReason = 'no_meta_signal';
                }
            }
            
            // If blocked, serve white page and return early
            if (blockReason) {
                contaBloqueio(blockReason);
                contaLeadPerdido(req, blockReason, ip, ua);
                cloakML.observe({ req, ip, allowed: false, reason: blockReason, cc: null });
                pushRecent(stats.recentBlocked, {
                    ts: new Date().toISOString(),
                    ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                    reason: blockReason,
                    host: cloakHostOf(req),
                    ua: ua.substring(0, 80),
                    path: req.path,
                    ref: referrer ? referrer.substring(0, 60) : '',
                    funnel: 'PT'
                });
                return deliverWhite(req, res, next);
            }
            
            // PT funnel passed all checks - set pass cookie and allow through
            try {
                res.cookie(PASS_COOKIE, '1', {
                    maxAge: PASS_COOKIE_MAX_AGE_MS,
                    httpOnly: true,
                    secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                    sameSite: 'lax',
                    path: '/'
                });
            } catch {}
            try { require('../services/dc-shadow').observe(ip); } catch (e) {}
            stats.allowed++;
            pendingDelta.allowed++;
            cloakTally(req, 'allowed');
            pushRecent(stats.recentAllowed, {
                ts: new Date().toISOString(),
                ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                host: cloakHostOf(req),
                ua: ua.substring(0, 60),
                path: req.path,
                funnel: 'PT'
            });
            return next();
        }
        // ── END PORTUGUESE FUNNEL SPECIAL RULES ──

        // 1) Bot check (fastest, no async)
        if (isBot(ua)) {
            blockReason = 'bot';
        }

        // 1b) Header anomaly (no Accept-Language AND no Accept on an HTML GET)
        if (!blockReason && filterHeaders && hasHeaderAnomaly(req)) {
            blockReason = 'headers';
        }

        // 1c) Prefetch / link preview (Meta, Messenger, navegadores, Slack, etc.).
        //     Estas requisições NUNCA são um comprador real abrindo a página — são
        //     o preview do link. Servir white é risco zero e deixa o crawler
        //     sempre com a mesma página (sem "flicker" entre white e funil).
        if (!blockReason && isPreviewFetch(req)) {
            blockReason = 'prefetch';
        }

        // 2) AdSpy tool detection (ZERO risk - these are spy tool UAs)
        if (!blockReason && filterAdSpy && isAdSpyTool(ua)) {
            blockReason = 'adspy';
        }

        // 3) Suspicious referrer (ZERO risk - coming from spy sites)
        if (!blockReason && filterReferrer && isSuspiciousReferrer(referrer)) {
            blockReason = 'referrer';
        }

        // 3b) Allowlist gate: require an ad/campaign signal (click id / paid utm /
        //     token / prior pass cookie). Everything else gets the white page.
        if (!blockReason && filterClickId && !(await hasGoodTrafficSignal(req))) {
            blockReason = 'noclickid';
        }

        // 3c) INSTA STRICT: os funis de Instagram exigem sinal de anúncio de
        //     verdade (fbclid, navegador do app, referer do checkout, cookie de
        //     quem já entrou). ?ref=PPA sozinho não abre a black: é a URL que
        //     vai no anúncio, e o revisor via o Gram e o Meta queimava o link.
        //     WhatsApp e demais funis não passam por aqui.
        const instaStrict = isInstaStrictFunnel(req.path);
        if (!blockReason && instaStrict && !(await hasGoodTrafficSignal(req, { ignoreAffQuery: true }))) {
            blockReason = 'no_meta_signal';
        }

        // 4) Desktop check (fast, no async)
        // Libera desktop QUANDO há sinal de anúncio (fbclid/fbc/fbp/utm meta/
        // navegador in-app/cookie de quem já entrou). Clique real de anúncio no
        // computador marca PageView; varredura/revisor que abre a URL crua (sem
        // sinal) continua na white. Antes bloqueava TODO desktop → perdia o
        // comprador de desktop e derrubava o PageView. Kill switch sem deploy:
        // CLOAKING_DESKTOP_ALLOW_SIGNAL=false volta a bloquear todo desktop.
        const allowDesktopWithSignal = (process.env.CLOAKING_DESKTOP_ALLOW_SIGNAL || 'true').toLowerCase() !== 'false';
        if (!blockReason && blockDesktop && !isMobile(ua)
            && !(allowDesktopWithSignal && (await hasGoodTrafficSignal(req, { ignoreAffQuery: true })))) {
            blockReason = 'desktop';
        }

        // 5) Country check (async geo lookup)
        if (!blockReason && blockedCountries.length > 0) {
            const country = await getCountryCached(ip);
            if (country && blockedCountries.includes(country)) {
                blockReason = 'country';
            }
        }

        // 6) Rate limiting (LOW risk - blocks aggressive scrapers)
        if (!blockReason && filterRateLimit && checkRateLimit(ip)) {
            blockReason = 'ratelimit';
        }

        // 7) VPN/Proxy and Datacenter detection (HIGH risk - disabled by default)
        // These filters can accidentally block Facebook/Meta servers and real users
        let vpnInfo = null; // hoisted p/ logar no DC-REVIEW abaixo
        if (!blockReason && (filterVPN || filterDatacenter)) {
            try {
                vpnInfo = await checkVPNProxy(ip);
                // Serviços de privacidade de CONSUMIDOR (Apple Private Relay,
                // Cloudflare WARP, VPNs de consumidor) = COMPRADOR REAL. Com sinal
                // de anúncio presente (já garantido pelos gates acima), NÃO bloqueia
                // — mesmo que o IPinfo diga hosting/proxy. Desliga com
                // CLOAKING_ALLOW_CONSUMER_VPN=false. Robô de nuvem (DigitalOcean/
                // Linode/etc.) NÃO casa aqui e segue bloqueado; revisor da Meta cai
                // em meta_ip (AS32934), separado.
                const allowConsumer = (process.env.CLOAKING_ALLOW_CONSUMER_VPN || 'true').toLowerCase() !== 'false';
                if (allowConsumer && isConsumerPrivacyService(vpnInfo) && (await hasGoodTrafficSignal(req))) {
                    stats.consumerVpnAllowed = (stats.consumerVpnAllowed || 0) + 1;
                    // segue pro allow (não define blockReason)
                } else if (filterVPN && vpnInfo.proxy && !vpnInfo.relay) {
                    blockReason = 'vpn';
                } else if (filterDatacenter && vpnInfo.hosting) {
                    blockReason = 'datacenter';
                }
            } catch (e) {
                // Silently fail - don't block if API fails
            }
        }

        if (blockReason) {
            contaBloqueio(blockReason);
            contaLeadPerdido(req, blockReason, ip, ua);
            cloakML.observe({ req, ip, allowed: false, reason: blockReason, cc: null });
            // DC-REVIEW (shadow): mede o UA dos bloqueios por datacenter QUE TINHAM
            // sinal de anúncio (potencial lead real) — não muda o bloqueio.
            if (blockReason === 'datacenter' && (await hasGoodTrafficSignal(req))) {
                try { require('../services/dc-review').observe({ host: cloakHostOf(req), path: req.path, ip, ua, vpnInfo }); } catch (e) {}
            }
            // HEADERS-REVIEW (shadow): mede UA/indicadores de navegador dos
            // bloqueios por 'headers' com sinal — bot real vs navegador estranho.
            if (blockReason === 'headers' && (await hasGoodTrafficSignal(req))) {
                try { require('../services/dc-review').observeHeaders({
                    host: cloakHostOf(req), path: req.path, ip, ua,
                    secChUa: req.headers['sec-ch-ua'] || null,
                    secFetchMode: req.headers['sec-fetch-mode'] || null,
                    referer: req.headers['referer'] || req.headers['referrer'] || null
                }); } catch (e) {}
            }
            // DESKTOP-REVIEW (shadow): desktop com sinal de anúncio — pode ser
            // comprador real no computador vs bot/scraper. Só mede.
            if (blockReason === 'desktop' && (await hasGoodTrafficSignal(req))) {
                try { require('../services/dc-review').observeLost('desktop', {
                    host: cloakHostOf(req), path: req.path, ip, ua,
                    secChUa: req.headers['sec-ch-ua'] || null,
                    referer: req.headers['referer'] || req.headers['referrer'] || null
                }); } catch (e) {}
            }
            pushRecent(stats.recentBlocked, {
                ts: new Date().toISOString(),
                ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
                reason: blockReason,
                host: cloakHostOf(req),
                ua: ua.substring(0, 80),
                path: req.path,
                ref: referrer ? referrer.substring(0, 60) : ''
            });

            setSticky('w');
            return deliverWhite(req, res, next);
        }

        // Passou em todas as regras: gruda como visitante real.
        setSticky('ok');

        // Allowed through. Persist a pass cookie so deeper funnel pages remain
        // reachable even if the click id / utm params drop on internal navigation.
        // (instaStrict também grava o cookie: a navegação interna do funil de
        //  Instagram costuma perder o fbclid, então sem isso as páginas seguintes
        //  cairiam no white.)
        if (filterClickId || instaStrict) {
            try {
                res.cookie(PASS_COOKIE, '1', {
                    maxAge: PASS_COOKIE_MAX_AGE_MS,
                    httpOnly: true,
                    secure: req.secure || (req.headers['x-forwarded-proto'] === 'https'),
                    sameSite: 'lax',
                    path: '/'
                });
            } catch {}
        }

        // ── DC-SHADOW: mede (sem bloquear) datacenter/VPN/proxy em TODO o
        // tráfego liberado, via IPinfo. Base pra decidir se vale ligar o filtro
        // de datacenter sem derrubar comprador. Dedup por IP + persistência no
        // banco ficam no serviço; aqui é só o gancho barato. Sem token → no-op.
        try { require('../services/dc-shadow').observe(ip); } catch (e) {}

        stats.allowed++;
        pendingDelta.allowed++;
        cloakTally(req, 'allowed');
        cloakML.observe({ req, ip, allowed: true, reason: null, cc: null });
        pushRecent(stats.recentAllowed, {
            ts: new Date().toISOString(),
            ip: ip ? ip.replace(/\d+$/, 'xxx') : 'unknown',
            host: cloakHostOf(req),
            path: req.path,
            ua: ua.substring(0, 40)
        });

        next();
    };

    // Start periodic flush so historic chart gets data
    startFlushTimer();

    // Expose toggle + stats for admin routes
    middleware.toggle = (state) => { enabled = state; };
    middleware.isEnabled = () => enabled;
    middleware.getStats = () => ({
        enabled,
        whiteURL: whitePool[0] ? whitePool[0].substring(0, 60) + (whitePool[0].length > 60 ? '...' : '') : '(not set)',
        whitePoolCount: whitePool.length,
        whitePoolByLocale: {
            en: whitePool.length,
            es: whitePoolES.length,
            pt: whitePoolPT.length,
            fr: whitePoolFR.length,
            it: whitePoolIT.length,
            de: whitePoolDE.length
        },
        whiteStrategy,
        cloakDomains,
        blockedCountries,
        blockDesktop,
        bypass: {
            tokenConfigured: Boolean(currentBypassToken()),
            allowedIpCount: allowedIps.length
        },
        whiteMode,
        filters: {
            adspy: filterAdSpy,
            referrer: filterReferrer,
            ratelimit: filterRateLimit,
            datacenter: filterDatacenter,
            vpn: filterVPN,
            clickid: filterClickId,
            headers: filterHeaders
        },
        ...stats
    });
    middleware.resetStats = () => {
        stats.blocked = 0;
        stats.allowed = 0;
        stats.bypassed = 0;
        stats.byReason = { country: 0, desktop: 0, bot: 0, adspy: 0, referrer: 0, ratelimit: 0, vpn: 0, datacenter: 0, noclickid: 0, headers: 0, meta_ip: 0 };
        stats.lostSignal = 0;
        stats.byReasonLost = {};
        stats.recentLost = [];
        stats.fpOffer = { headless: 0, clean: 0 };
        stats.recentFpOffer = [];
        stats.honeypot = 0;
        stats.recentHoneypot = [];
        stats.byBypass = { ip: 0, token: 0 };
        stats.byDomain = {};
        stats.byFunnel = {};
        stats.byCountry = {};
        stats.recentBlocked = [];
        stats.recentAllowed = [];
        stats.recentBypassed = [];
        stats.shadowDatacenter = 0;
        stats.shadowSampled = 0;
        stats.recentShadow = [];
        stats.startedAt = new Date().toISOString();
        rateLimitCache.clear();
    };
    middleware.flushNow = flushPendingToDb;
    // Honeypot: alguém seguiu o link-armadilha da white. Robô → blocklist. Nunca
    // bloqueia quem traz sinal de anúncio real (fbclid/UA app/PPA/cookie de passe),
    // pra zero risco de pegar comprador cujo navegador pré-buscou o link.
    middleware.recordHoneypot = async (req) => {
        try {
            if (await hasGoodTrafficSignal(req)) return { blocked: false, reason: 'signal' };
            const ip = getClientIP(req);
            if (!ip) return { blocked: false };
            ipBlocklist.add(ip);
            stats.honeypot = (stats.honeypot || 0) + 1;
            pushRecent(stats.recentHoneypot, {
                ts: new Date().toISOString(),
                ip: ip.replace(/\d+$/, 'xxx'),
                ua: String(req.headers['user-agent'] || '').substring(0, 80),
                host: cloakHostOf(req)
            });
            return { blocked: true };
        } catch (_) { return { blocked: false }; }
    };
    // Beacon do cloak-fp.js (anti-headless na oferta, modo sombra). Só registra;
    // nunca bloqueia aqui — o bloqueio real continua no caminho do cookie cloak_fp.
    middleware.recordFp = (obs) => {
        try {
            if (!obs || obs.where !== 'offer') return;
            if (obs.h) {
                stats.fpOffer.headless = (stats.fpOffer.headless || 0) + 1;
                pendingDelta.fp_offer_headless = (pendingDelta.fp_offer_headless || 0) + 1;
                pushRecent(stats.recentFpOffer, {
                    ts: new Date().toISOString(),
                    signals: Number(obs.s) || 0,
                    tells: Array.isArray(obs.tells) ? obs.tells.slice(0, 6).join(',') : '',
                    path: String(obs.path || '').substring(0, 80)
                });
            } else {
                stats.fpOffer.clean = (stats.fpOffer.clean || 0) + 1;
                pendingDelta.fp_offer_clean = (pendingDelta.fp_offer_clean || 0) + 1;
            }
        } catch (_) {}
    };
    
    // ── Advanced filter controls ──
    middleware.getFilters = () => ({
        adspy: filterAdSpy,
        referrer: filterReferrer,
        ratelimit: filterRateLimit,
        datacenter: filterDatacenter,
        vpn: filterVPN,
        clickid: filterClickId,
        headers: filterHeaders
    });
    middleware.setFilter = (filterName, state) => {
        switch (filterName) {
            case 'adspy': filterAdSpy = Boolean(state); break;
            case 'referrer': filterReferrer = Boolean(state); break;
            case 'ratelimit': filterRateLimit = Boolean(state); break;
            case 'datacenter': filterDatacenter = Boolean(state); break;
            case 'vpn': filterVPN = Boolean(state); break;
            case 'clickid': filterClickId = Boolean(state); break;
            case 'headers': filterHeaders = Boolean(state); break;
            default: return false;
        }
        console.log(`🛡️ Cloaking filter "${filterName}" ${state ? 'ENABLED' : 'DISABLED'}`);
        return true;
    };

    // ── White-page pool / strategy / mode (runtime-editable from admin panel) ──
    middleware.getWhiteConfig = () => ({
        urls: [...whitePool],
        strategy: whiteStrategy,
        mode: whiteMode,
    });
    middleware.setWhiteConfig = ({ urls, strategy, mode } = {}) => {
        if (Array.isArray(urls)) {
            const clean = urls.map(u => String(u).trim()).filter(Boolean);
            for (const pool of [whitePool, whitePoolES, whitePoolPT, whitePoolFR, whitePoolIT, whitePoolDE]) {
                pool.length = 0;
                clean.forEach(u => pool.push(u));
            }
        }
        if (strategy) {
            const s = String(strategy).toLowerCase();
            if (['random', 'rotate', 'domain'].includes(s)) whiteStrategy = s;
        }
        if (mode) {
            const m = String(mode).toLowerCase();
            if (['redirect', 'inline'].includes(m)) whiteMode = m;
        }
        whiteRotateIdx = 0;
        console.log(`🛡️ White config updated: ${whitePool.length} url(s), strategy=${whiteStrategy}, mode=${whiteMode}`);
        return middleware.getWhiteConfig();
    };

    return middleware;
}

// isBot/isMetaIP também servem ao painel ao vivo (src/lib/live-presence.js) pra
// marcar visitante suspeito — mesma régua do cloaker, sem duplicar listas.
module.exports = { createCloakingMiddleware, isBot, isMetaIP };
