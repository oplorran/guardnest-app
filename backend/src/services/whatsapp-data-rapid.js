/**
 * API principal de perfil de WhatsApp (RapidAPI `wp-data.p.rapidapi.com`, provedor
 * airaudoeduardo/checkleaked — substituiu a antiga `whatsapp-data1` removida do
 * RapidAPI em Jul/2026). Fornece nome + foto de perfil + osint via `GET /number/{number}`.
 * O host é resolvido em `rapid-keys.js` (configurável por env `RAPIDAPI_HOST_WHATSAPP_DATA`).
 * Chave: RAPIDAPI_KEY_WHATSAPP_DATA (ou RAPIDAPI_KEY como fallback — não commitar).
 *
 * Diagnóstico: logs no console; resposta JSON com _debug se WHATSAPP_CHECK_DEBUG=1 no .env.
 */

const util = require('util');
const { getWhatsappDataConfig } = require('../lib/rapid-keys');
const { consumeRapid } = require('../lib/rapid-budget');

/**
 * Monta headers para a API whatsapp-data1 respeitando o canal ativo.
 * No proxy direto (cfg.host === null) NÃO enviamos `x-rapidapi-host`.
 */
function _waHeaders(cfg, extra) {
    const h = { 'x-rapidapi-key': cfg.key, ...(extra || {}) };
    if (cfg.host) h['x-rapidapi-host'] = cfg.host;
    return h;
}
// Timeout da chamada /number (nome via leakCheckPro + osint). MEDIDO: esse
// endpoint é variável no provedor (0,5–25s conforme carga). Como a FOTO vem em
// paralelo do /picture (rápido), um /number lento só atrasa nome/osint — então
// damos um teto e NÃO retry em timeout (retry de leakCheckPro lento é futil e
// dobra a latência). Configurável via WHATSAPP_DATA_RAPID_NUMBER_TIMEOUT_MS.
const REQUEST_TIMEOUT_MS = (() => {
    const n = parseInt(process.env.WHATSAPP_DATA_RAPID_NUMBER_TIMEOUT_MS || '10000', 10);
    return Number.isFinite(n) && n >= 2000 && n <= 30000 ? n : 10000;
})();
// Timeout da 2ª chamada GET /picture/{phone}. Foto média ~5-30KB, raramente
// passa de 3s mesmo em horário de pico — 5s é suficiente. Era 8s.
const PICTURE_TIMEOUT_MS = 5000;
// Timeout do POST /bulk_check (fonte DB de nome+foto+osint).
// MEDIDO (Ago/2026): o provedor ficou mais lento — ~8,8–9,1s de forma
// consistente (era ~0,3–0,8s em Jul/2026). Com 6s TODA chamada abortava e caía
// pro /number ao vivo. 13s dá folga; passou disso, cai pro /number.
const DB_FULL_TIMEOUT_MS = (() => {
    const n = parseInt(process.env.WHATSAPP_RAPID_DB_TIMEOUT_MS || '13000', 10);
    return Number.isFinite(n) && n >= 1000 && n <= 20000 ? n : 13000;
})();
// DB-first: usa o endpoint de banco (bulk-check/full) como fonte primária de
// nome/osint/URL-de-foto — é ~20x mais rápido que o /number ao vivo (que leva
// até 10s e estoura sob carga, gerando 429/circuit-breaker). O /number ao vivo
// vira FALLBACK só quando o número não está no banco (exists:false). Desligue
// com WHATSAPP_RAPID_DB_FIRST=0 pra voltar ao comportamento anterior (100% ao vivo).
const DB_FIRST = process.env.WHATSAPP_RAPID_DB_FIRST !== '0';
// Jitter inicial adicionado antes do 1º request — evita "thundering herd" quando
// vários telefones chegam ao endpoint /api/whatsapp-check ao mesmo tempo (ex.:
// pico de tráfego pago) e batem todos juntos no rate limit oficial de 500ms.
// Range padrão: 0-150ms. Configurável via WHATSAPP_RAPID_JITTER_MAX_MS.
const RAPID_JITTER_MAX_MS = (() => {
    const n = parseInt(process.env.WHATSAPP_RAPID_JITTER_MAX_MS || '150', 10);
    return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : 150;
})();

// ── Rate Limiter global (min-spacing) ────────────────────────────────────────
// O plano MEGA do provedor permite ~4 req/s. Sob pico de tráfego pago, 14 slots
// concorrentes × até 2 chamadas por lookup (/number + /picture) podem disparar
// ~28 req/s — o provedor então responde 503/timeout EM MASSA (foi exatamente o
// que derrubou a taxa de foto de >30% para ~9%). Este limiter serializa e espaça
// TODAS as chamadas RapidAPI (number + picture) no teto configurado, matando o
// estouro na raiz. Quando a fila fica funda demais, a chamada é PULADA e o caller
// cai pro fallback (Scraper/Z-API) em vez de esperar e estourar o timeout.
const RAPID_MAX_RPS = (() => {
    const n = parseFloat(process.env.WHATSAPP_RAPID_MAX_RPS || '4');
    return Number.isFinite(n) && n > 0 && n <= 50 ? n : 4;
})();
const RAPID_RL_INTERVAL_MS = Math.ceil(1000 / RAPID_MAX_RPS);
// Espera máxima na fila antes de DESISTIR do Rapid (0 = nunca desiste, sempre enfileira).
const RAPID_RL_MAX_WAIT_MS = (() => {
    const n = parseInt(process.env.WHATSAPP_RAPID_RL_MAX_WAIT_MS || '6000', 10);
    return Number.isFinite(n) && n >= 0 ? n : 6000;
})();
const _rateLimiter = { nextSlotAt: 0 };

// Reserva um slot respeitando o teto de req/s. Como o Node é single-thread, o
// trecho síncrono (ler now → calcular slot → gravar nextSlotAt) é atômico entre
// chamadas concorrentes, então a reserva é feita ANTES do await (sem corrida).
// Retorna { ok:true, waitedMs } após aguardar o espaçamento, ou
//         { ok:false, projectedWaitMs } quando a fila passa do teto de espera.
async function _rateLimitAcquire() {
    if (RAPID_MAX_RPS <= 0) return { ok: true, waitedMs: 0 };
    const now = Date.now();
    const slot = Math.max(now, _rateLimiter.nextSlotAt);
    const projectedWaitMs = slot - now;
    if (RAPID_RL_MAX_WAIT_MS > 0 && projectedWaitMs > RAPID_RL_MAX_WAIT_MS) {
        return { ok: false, projectedWaitMs };
    }
    _rateLimiter.nextSlotAt = slot + RAPID_RL_INTERVAL_MS;
    if (projectedWaitMs > 0) await new Promise((r) => setTimeout(r, projectedWaitMs));
    return { ok: true, waitedMs: projectedWaitMs };
}

function getRateLimiterState() {
    const now = Date.now();
    return {
        maxRps: RAPID_MAX_RPS,
        intervalMs: RAPID_RL_INTERVAL_MS,
        maxWaitMs: RAPID_RL_MAX_WAIT_MS,
        queuedMs: Math.max(0, _rateLimiter.nextSlotAt - now),
        maxInflight: RAPID_MAX_INFLIGHT,
        inflight: _inflight,
        inflightQueued: _inflightWaiters.length
    };
}

// ── Concurrency limiter (cap de chamadas EM VOO) ─────────────────────────────
// MEDIDO ao vivo (Jul/2026): a wp-data 429a rajadas SIMULTÂNEAS — burst de 10
// chamadas paralelas devolveu 1×200 e 9×429, tolerando só ~2 requests EM VOO ao
// mesmo tempo (independe do plano; é limite anti-bot do provedor). O rate limiter
// acima só espaça os INÍCIOS, mas como /number e /picture duram ~1–2s a
// concorrência ainda estoura e vira 429 em massa → circuit breaker → taxa de foto
// despenca. Este semáforo limita quantas requests estão em voo ao mesmo tempo.
// Quando a fila passa do teto de espera, a chamada é PULADA (caller cai pro
// fallback Z-API/Scraper) em vez de segurar o funil. Ajuste via WHATSAPP_RAPID_MAX_INFLIGHT.
const RAPID_MAX_INFLIGHT = (() => {
    const n = parseInt(process.env.WHATSAPP_RAPID_MAX_INFLIGHT || '2', 10);
    return Number.isFinite(n) && n >= 1 && n <= 20 ? n : 2;
})();
let _inflight = 0;
const _inflightWaiters = [];

// Resolve true quando um slot foi concedido; false se estourou o tempo de espera.
function _acquireInflight(maxWaitMs) {
    if (_inflight < RAPID_MAX_INFLIGHT) {
        _inflight++;
        return Promise.resolve(true);
    }
    return new Promise((resolve) => {
        let timer = null;
        // Ao ser chamado por _releaseInflight, o slot é TRANSFERIDO (não incrementa).
        const grant = () => { if (timer) clearTimeout(timer); resolve(true); };
        if (maxWaitMs > 0) {
            timer = setTimeout(() => {
                const i = _inflightWaiters.indexOf(grant);
                if (i >= 0) _inflightWaiters.splice(i, 1);
                resolve(false);
            }, maxWaitMs);
        }
        _inflightWaiters.push(grant);
    });
}

function _releaseInflight() {
    const next = _inflightWaiters.shift();
    if (next) next();                 // passa o slot ocupado ao próximo da fila
    else _inflight = Math.max(0, _inflight - 1);
}

// Executa `fn` respeitando o cap de concorrência. Se não conseguir slot a tempo,
// devolve { __inflightSkip: true } para o caller tratar como skip/fallback.
async function _withInflight(maxWaitMs, fn) {
    const ok = await _acquireInflight(maxWaitMs);
    if (!ok) return { __inflightSkip: true };
    try {
        return await fn();
    } finally {
        _releaseInflight();
    }
}

// ── Circuit Breaker ──────────────────────────────────────────────────────────
// Threshold/cooldown configuráveis por env (WHATSAPP_RAPID_CB_THRESHOLD /
// WHATSAPP_RAPID_CB_COOLDOWN_MS) pra ajuste fino sem redeploy. Com o rate limiter
// acima evitando o estouro de req/s, o CB praticamente só abre em outage real.
const _cbEnvInt = (name, def) => {
    const n = parseInt(process.env[name] || '', 10);
    return Number.isFinite(n) && n > 0 ? n : def;
};
const _circuitBreaker = {
    failures: 0,
    lastFailureAt: 0,
    state: 'closed',       // closed | open | half-open
    openUntil: 0,
    THRESHOLD: _cbEnvInt('WHATSAPP_RAPID_CB_THRESHOLD', 25),
    COOLDOWN_MS: _cbEnvInt('WHATSAPP_RAPID_CB_COOLDOWN_MS', 60 * 1000),
    probeInFlight: false
};

function _cbRecordSuccess() {
    _circuitBreaker.failures = 0;
    _circuitBreaker.state = 'closed';
    _circuitBreaker.probeInFlight = false;
}

function _cbRecordFailure() {
    _circuitBreaker.failures++;
    _circuitBreaker.lastFailureAt = Date.now();
    _circuitBreaker.probeInFlight = false;
    if (_circuitBreaker.failures >= _circuitBreaker.THRESHOLD) {
        _circuitBreaker.state = 'open';
        _circuitBreaker.openUntil = Date.now() + _circuitBreaker.COOLDOWN_MS;
        console.log(`🔴 RapidAPI Circuit Breaker OPEN — ${_circuitBreaker.failures} failures consecutivas. Pausando por ${_circuitBreaker.COOLDOWN_MS / 1000}s`);
    }
}

function _cbCanRequest() {
    if (_circuitBreaker.state === 'closed') return true;
    if (_circuitBreaker.state === 'open' && Date.now() >= _circuitBreaker.openUntil) {
        _circuitBreaker.state = 'half-open';
        _circuitBreaker.probeInFlight = true;
        console.log(`🟡 RapidAPI Circuit Breaker HALF-OPEN — permitindo 1 probe request`);
        return true;
    }
    if (_circuitBreaker.state === 'half-open' && !_circuitBreaker.probeInFlight) {
        _circuitBreaker.probeInFlight = true;
        return true;
    }
    return false;
}

function getCircuitBreakerState() {
    return { ..._circuitBreaker, openRemainingMs: Math.max(0, _circuitBreaker.openUntil - Date.now()) };
}

/** Reabre o circuito manualmente (ex.: após deploy ou falso positivo). */
function resetRapidCircuitBreaker() {
    _circuitBreaker.failures = 0;
    _circuitBreaker.state = 'closed';
    _circuitBreaker.openUntil = 0;
    _circuitBreaker.probeInFlight = false;
    console.log('🟢 RapidAPI Circuit Breaker reset manual — estado closed');
}

/**
 * Erros que justificam retry. NOTA: `timeout` NÃO é mais retryável — com a foto
 * vindo em paralelo do /picture, um /number que estourou o teto é leakCheckPro
 * lento (provider-side) e retentar quase sempre estoura de novo, só dobrando a
 * latência do funil sem ganhar nada. Retentamos só 429 (rate limit) e 5xx
 * (instabilidade transitória), que respondem rápido e costumam passar no retry.
 */
function _isRapidRetryable(result) {
    if (!result || result.ok) return false;
    if (result.status === 429) return true;
    if (result.status >= 500) return true;
    return false;
}

function buildQueryString() {
    // NOTA sobre flags (doc do provedor, Mai/2026):
    //  - `base64` foi removida — o /picture/{phone} já devolve JPEG binário; dropada.
    //  - `includeLeakCheckPro` e `reverseImageSearch` NÃO constam mais na doc pública,
    //    mas ainda são honradas e alimentam funcionalidades que lemos:
    //    leakCheckPro = NOSSA fonte de nome (extractDisplayNameFromLeakCheck) e
    //    reverseImageSearch = osint.reverseImageMatches. Removê-las sem teste ao vivo
    //    quebraria a extração de nome — por isso ficam até validarmos via probe.
    // MEDIDO AO VIVO (Jun/2026): o parâmetro `telegram=true` é o que trava o
    // /number — sozinho leva ~11,6s e combinado com leakCheckPro ~25,7s, sempre
    // estourando nosso timeout de 10s (vira timeout/503 e a foto se perdia). Sem
    // ele, o /number responde em ~0,6s já trazendo o nome (leakCheckPro) e o
    // osint básico. Por isso `telegram` (e os demais enrichments pesados) ficam
    // SÓ no modo FULL; no caminho rápido do funil o /number é leve e veloz.
    const qs = new URLSearchParams({
        telegram: 'false',
        google: 'false',
        includeLeakCheckPro: 'true',
        fullAiReport: 'false',
        // Foto do Facebook (leak, em cache) quando o WhatsApp não entrega
        // foto de conta pessoal. Flag oficial da wp-data (Ago/2026).
        fbProfilePic: '1'
    });
    if (process.env.WHATSAPP_DATA_RAPID_FULL === '1' || process.env.WHATSAPP_DATA_RAPID_FULL === 'true') {
        qs.set('fullAiReport', 'true');
        qs.set('google', 'true');
        qs.set('reverseImageSearch', 'true');
        qs.set('telegram', 'true');
    }
    return qs.toString();
}

function getLeakCheckPro(data) {
    if (!data || typeof data !== 'object') return null;
    return data.leakCheckPro ?? data.leak_check_pro ?? data.LeakCheckPro ?? null;
}

/** `result` pode vir como array ou um único objeto */
function leakResultRows(lc) {
    if (!lc || typeof lc !== 'object') return [];
    const r = lc.result;
    if (Array.isArray(r)) return r;
    if (r && typeof r === 'object') return [r];
    return [];
}

function pickNameFromRapidTopLevel(data) {
    if (!data || typeof data !== 'object') return null;
    const c =
        data.name ||
        data.pushName ||
        data.push_name ||
        data.pushname ||        // wp-data DB (bulk-check/full) usa tudo minúsculo
        data.shortName ||
        data.short_name ||
        data.verifiedName ||
        data.verified_name ||
        data.whatsappName ||
        data.profileName;
    return c && String(c).trim() ? String(c).trim() : null;
}

/** LeakCheck pode devolver `fields` como objeto, JSON string ou array de { key/name, value } */
function normalizeLeakFields(fields) {
    if (fields == null) return null;
    if (typeof fields === 'string') {
        const t = fields.trim();
        if (!t) return null;
        try {
            const p = JSON.parse(t);
            if (p && typeof p === 'object' && !Array.isArray(p)) return p;
        } catch {
            return null;
        }
        return null;
    }
    if (Array.isArray(fields)) {
        const out = {};
        for (const item of fields) {
            if (!item || typeof item !== 'object') continue;
            const k = item.name ?? item.key ?? item.field ?? item.id;
            const v = item.value ?? item.val ?? item.data;
            if (k != null && v != null && String(v).trim()) out[String(k)] = v;
        }
        return Object.keys(out).length ? out : null;
    }
    if (typeof fields === 'object') return fields;
    return null;
}

function nameFromFlatLeakRecord(flat) {
    if (!flat || typeof flat !== 'object') return null;
    const fn =
        flat.first_name ?? flat.firstName ?? flat.given_name ?? flat.givenName ?? flat.nome ?? null;
    const ln =
        flat.last_name ??
        flat.lastName ??
        flat.family_name ??
        flat.familyName ??
        flat.sobrenome ??
        null;
    const pf = fn && String(fn).trim();
    const pl = ln && String(ln).trim();
    if (pf && pl) return `${pf} ${pl}`;
    if (pf) return pf;
    if (pl) return pl;
    const single =
        flat.name ??
        flat.full_name ??
        flat.fullName ??
        flat.display_name ??
        flat.displayName ??
        null;
    return single && String(single).trim() ? String(single).trim() : null;
}

/** username do leak (ex. Telegram) — não usar se for só dígitos / o mesmo telefone */
function displayNameFromLeakUsername(row, usernameRaw) {
    if (!usernameRaw || typeof usernameRaw !== 'string') return null;
    let s = usernameRaw.trim().replace(/^@+/, '');
    if (!s) return null;
    const digitsOnly = s.replace(/\D/g, '');
    const phoneDigits = String(row.phone || '').replace(/\D/g, '');
    if (digitsOnly.length >= 8 && /^\d+$/.test(digitsOnly)) return null;
    if (phoneDigits && digitsOnly === phoneDigits) return null;
    if (/[\s]/.test(s)) return s.replace(/\s+/g, ' ').trim();
    if (/[._-]/.test(s)) return s.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length >= 2 && s.length <= 64) return s;
    return null;
}

function extractDisplayNameFromLeakCheck(data) {
    const lc = getLeakCheckPro(data);
    const rows = leakResultRows(lc);
    if (rows.length === 0) return null;
    if (lc.success === false && Number(lc.found) === 0) return null;

    const row = rows[0];
    if (!row || typeof row !== 'object') return null;

    const fromRow = nameFromFlatLeakRecord(row);
    if (fromRow) return fromRow;

    const fromFields = nameFromFlatLeakRecord(normalizeLeakFields(row.fields));
    if (fromFields) return fromFields;

    const fromUser = displayNameFromLeakUsername(row, row.username);
    if (fromUser) return fromUser;

    return null;
}

function cleanDisplayName(raw) {
    if (!raw || typeof raw !== 'string') return raw;
    let s = raw.trim();
    s = s.replace(/^[A-Z]{2,5}_/, '');
    s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    if (s === s.toUpperCase() && s.length > 2) {
        s = s.split(' ').map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
    }
    return s || null;
}

function extractDisplayNameFromRapid(data) {
    const fromLeak = extractDisplayNameFromLeakCheck(data);
    if (fromLeak) return cleanDisplayName(fromLeak);
    const fromTop = pickNameFromRapidTopLevel(data);
    return fromTop ? cleanDisplayName(fromTop) : null;
}

/**
 * Formato do `profilePic` na resposta do `GET /number/{number}`:
 *   - wp-data (atual): URL direta `https://pps.whatsapp.net/...` (string) →
 *     usamos direto (o caller já baixa e serve via /api/avatar).
 *   - whatsapp-data1 v2 (legado): objeto `{ success, image_status }` — quando
 *     `success === true`, a imagem vinha só via `GET /picture/{phone}` (JPEG
 *     binário). Mantido por compat pra não quebrar em rollback via env.
 * O retorno desta função reflete os 3 cenários:
 *   - string → URL pronta (wp-data / formato legado / urlImage / pictureHistory)
 *   - { needsBinary: true } → caller deve chamar `_fetchPictureBinary`
 *   - null → sem foto neste contato
 */
function _httpUrl(v) {
    return (typeof v === 'string' && v.startsWith('http')) ? v : null;
}

/** URL de foto do leak Facebook (fbProfilePic=1), se o provedor devolveu. */
function facebookPhotoUrlFromRapid(data) {
    if (!data || typeof data !== 'object') return null;
    const leak = data.fbLeak;
    return _httpUrl(leak?.facebookPhotoUrl)
        || _httpUrl(leak?.facebookProfile)
        || _httpUrl(leak?.facebookPhoto?.url)
        || _httpUrl(data.facebookPhotoUrl);
}

function pickRapidProfileImage(data) {
    if (!data || typeof data !== 'object') return null;

    const pp = data.profilePic;

    if (pp && typeof pp === 'object' && !Array.isArray(pp)) {
        if (pp.success === true) return { needsBinary: true };
        // success:false = WhatsApp sem foto; ainda pode haver foto do Facebook.
    } else if (typeof pp === 'string' && pp.startsWith('http')) {
        return pp;
    }

    const legacy = data.urlImage || data.pictureHistory?.[0]?.url;
    if (legacy && typeof legacy === 'string' && legacy.startsWith('http')) return legacy;

    return facebookPhotoUrlFromRapid(data);
}

/**
 * Baixa a foto binária de `GET /picture/{phone}` (endpoint introduzido na
 * v2 da API) e devolve como data URL `data:image/jpeg;base64,...`. O caller
 * propaga esse data URL pelo mesmo caminho que uma URL HTTP normal — quem
 * persiste/consome (`_downloadAndCacheAvatar`) detecta o prefixo `data:` e
 * processa o buffer in-memory sem fazer um segundo HTTP fetch.
 */
async function _fetchPictureBinaryOnce(phoneDigits) {
    const r = await _withInflight(RAPID_RL_MAX_WAIT_MS, () => _fetchPictureBinaryOnceInner(phoneDigits));
    if (r && r.__inflightSkip) {
        console.log(`📇 Rapid /picture ${phoneDigits}: inflight-cap skip (>${RAPID_MAX_INFLIGHT} em voo)`);
        return { ok: false, status: null, dataUrl: null, durationMs: 0, error: 'rate_limited' };
    }
    return r;
}

async function _fetchPictureBinaryOnceInner(phoneDigits) {
    if (!consumeRapid('wa')) {
        return { ok: false, status: null, dataUrl: null, durationMs: 0, error: 'budget' };
    }
    const slot = await _rateLimitAcquire();
    if (!slot.ok) {
        console.log(`📇 Rapid /picture ${phoneDigits}: rate-limit skip (fila ~${slot.projectedWaitMs}ms > teto)`);
        return { ok: false, status: null, dataUrl: null, durationMs: 0, error: 'rate_limited' };
    }
    const cfg = getWhatsappDataConfig();
    const url = `${cfg.baseUrl}/picture/${encodeURIComponent(phoneDigits)}`;
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), PICTURE_TIMEOUT_MS);
    try {
        const r = await fetch(url, {
            method: 'GET',
            headers: _waHeaders(cfg),
            signal: ac.signal,
        });
        const durationMs = Date.now() - t0;
        if (!r.ok) {
            const snippet = await r.text().catch(() => '');
            console.log(`📇 Rapid /picture HTTP ${r.status} (${phoneDigits}) ${String(snippet).slice(0, 180)}`);
            return { ok: false, status: r.status, dataUrl: null, durationMs, error: `http_${r.status}` };
        }
        const ctype = (r.headers.get('content-type') || '').toLowerCase();
        // Quando não há foto, alguns gateways respondem 200 + JSON de erro
        if (ctype.includes('application/json') || ctype.includes('text/')) {
            const body = await r.text().catch(() => '');
            console.log(`📇 Rapid /picture sem foto (${phoneDigits}) ctype=${ctype} body=${body.slice(0, 180)}`);
            return { ok: false, status: r.status, dataUrl: null, durationMs, error: 'no_picture_body' };
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 200) {
            return { ok: false, status: r.status, dataUrl: null, durationMs, error: 'picture_too_small' };
        }
        const mime = ctype.includes('image/png') ? 'image/png'
                   : ctype.includes('image/webp') ? 'image/webp'
                   : 'image/jpeg';
        const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
        return { ok: true, status: r.status, dataUrl, durationMs, error: null, bytes: buf.length };
    } catch (e) {
        const durationMs = Date.now() - t0;
        const err = e.name === 'AbortError' ? 'timeout' : e.message;
        console.log(`📇 Rapid /picture erro: ${err} (${phoneDigits})`);
        return { ok: false, status: null, dataUrl: null, durationMs, error: err };
    } finally {
        clearTimeout(timer);
    }
}

function extractOsintData(data, lc) {
    const osint = {
        breachesCount: 0,
        telegramFound: false,
        telegramUsername: null,
        reverseImageMatches: 0,
        aboutHistory: [],
        location: null,
        countryCode: null,
        businessCategory: null,
        googleResultsCount: 0,
        aiReportSummary: null,
        carrier: null,
        riskLevel: null,
    };
    if (!data || typeof data !== 'object') return osint;

    const leakFound = lc?.found ?? lc?.Found ?? 0;
    osint.breachesCount = typeof leakFound === 'number' ? leakFound : parseInt(leakFound) || 0;

    if (data.telegram && typeof data.telegram === 'object' && !data.telegram.error) {
        osint.telegramFound = true;
        osint.telegramUsername = data.telegram.username || data.telegram.first_name || null;
    }

    const ris = data.reverseImageSearch;
    if (ris && typeof ris === 'object' && ris.success) {
        osint.reverseImageMatches = ris.visualMatchesCount || ris.exactMatchesCount || 0;
    }

    if (Array.isArray(data.aboutHistory) && data.aboutHistory.length > 0) {
        osint.aboutHistory = data.aboutHistory.slice(0, 5).map(h => ({
            text: h.about || '',
            date: h.aboutSetAt || h.date || null
        }));
    }

    const bp = data.businessProfile;
    if (bp && typeof bp === 'object' && bp.address) {
        osint.location = bp.address;
    }

    osint.countryCode = data.countryCode || null;

    // wp-data DB (bulk-check/full) traz carrierData estruturado — usa como carrier
    // quando o aiReport (só no modo FULL) não estiver presente.
    if (!osint.carrier && data.carrierData && typeof data.carrierData === 'object' && data.carrierData.carrier) {
        osint.carrier = String(data.carrierData.carrier).trim() || null;
    }

    if (bp?.categories?.[0]?.localized_display_name) {
        osint.businessCategory = bp.categories[0].localized_display_name;
    }

    if (data.google && Array.isArray(data.google.results)) {
        osint.googleResultsCount = data.google.results.length;
    }

    if (data.aiReport && typeof data.aiReport === 'object' && data.aiReport.report) {
        const clean = data.aiReport.report.replace(/\*\*/g, '');
        const summaryMatch = clean.match(/1\.\s*Summary\s*\n([\s\S]*?)(?:\n\s*2\.|$)/i);
        osint.aiReportSummary = summaryMatch ? summaryMatch[1].trim().slice(0, 300) : clean.slice(0, 300);

        const carrierMatch = clean.match(/Carrier\s*:\s*(.+)/i);
        if (carrierMatch) osint.carrier = carrierMatch[1].trim();

        const spamMatch = clean.match(/Spam\s*:\s*(.+)/i);
        const scamMatch = clean.match(/Scam\s*:\s*(.+)/i);
        if (spamMatch || scamMatch) {
            const spam = spamMatch ? spamMatch[1].trim() : 'unknown';
            const scam = scamMatch ? scamMatch[1].trim() : 'unknown';
            osint.riskLevel = (spam === 'no' && scam === 'no') ? 'low' : (spam === 'yes' || scam === 'yes') ? 'high' : 'moderate';
        }
    }

    return osint;
}

async function _fetchRapidJsonOnce(phoneDigits) {
    const r = await _withInflight(RAPID_RL_MAX_WAIT_MS, () => _fetchRapidJsonOnceInner(phoneDigits));
    if (r && r.__inflightSkip) {
        console.log(`📇 Rapid /number ${phoneDigits}: inflight-cap skip (>${RAPID_MAX_INFLIGHT} em voo)`);
        return { ok: false, noKey: false, status: null, data: null, durationMs: 0, error: 'rate_limited', snippet: '' };
    }
    return r;
}

async function _fetchRapidJsonOnceInner(phoneDigits) {
    if (!consumeRapid('wa')) {
        return { ok: false, noKey: false, status: null, data: null, durationMs: 0, error: 'budget', snippet: '' };
    }
    const slot = await _rateLimitAcquire();
    if (!slot.ok) {
        console.log(`📇 Rapid /number ${phoneDigits}: rate-limit skip (fila ~${slot.projectedWaitMs}ms > teto)`);
        return { ok: false, noKey: false, status: null, data: null, durationMs: 0, error: 'rate_limited', snippet: '' };
    }
    const cfg = getWhatsappDataConfig();
    const url = `${cfg.baseUrl}/number/${encodeURIComponent(phoneDigits)}?${buildQueryString()}`;
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
    try {
        const r = await fetch(url, {
            method: 'GET',
            headers: _waHeaders(cfg, { 'Content-Type': 'application/json' }),
            signal: ac.signal
        });
        const durationMs = Date.now() - t0;
        if (!r.ok) {
            const snippet = await r.text().catch(() => '');
            if (r.status === 400) {
                console.log(`\n📇 Rapid HTTP 400 — bad phone: "${phoneDigits}" (len=${phoneDigits.length})\n${String(snippet).slice(0, 200)}\n`);
            } else {
                console.log(`\n📇 Rapid HTTP ${r.status} (${phoneDigits})\n${String(snippet).slice(0, 400)}\n`);
            }
            return { ok: false, noKey: false, status: r.status, data: null, durationMs, error: `http_${r.status}`, snippet: String(snippet).slice(0, 200) };
        }
        const data = await r.json();
        return { ok: true, noKey: false, status: r.status, data, durationMs, error: null, snippet: '' };
    } catch (e) {
        const durationMs = Date.now() - t0;
        const err = e.name === 'AbortError' ? 'timeout' : e.message;
        console.log(`\n📇 Rapid erro: ${err} (${phoneDigits})\n`);
        return { ok: false, noKey: false, status: null, data: null, durationMs, error: err, snippet: '' };
    } finally {
        clearTimeout(timer);
    }
}

// ── Fonte DB: POST /bulk_check (doc atual) com fallback no path legado ───────
// Doc oficial (Ago/2026): POST /bulk_check, números SÓ dígitos, resposta
// `{ success, results: [WhatsAppEntry] }`.
// Path antigo `POST /phone-numbers/bulk-check/full` (E.164 com `+`, results
// aninhados em data.results[].data) ainda existe no OpenAPI direto — se o
// marketplace RapidAPI devolver 404 no path novo, caímos nele e memorizamos.
let _bulkPathMode = 'new'; // 'new' | 'legacy'

function parseBulkCheckBody(body) {
    if (!body || typeof body !== 'object') return null;
    // Ago/2026: o provedor passou a devolver o array na RAIZ
    // (`[{ success, number, hasWhatsapp, error, db }]`), sem o envelope
    // `{ success, results: [...] }`. Aceita os três formatos.
    const nested = Array.isArray(body)
        ? body[0]
        : (Array.isArray(body.results)
            ? body.results[0]
            : (body.data && Array.isArray(body.data.results) ? body.data.results[0] : null));
    if (!nested) return { exists: false, data: null, error: 'no_result_row' };

    // Formato legado: { exists, isValid, data: WhatsAppEntry }
    if (nested.data && typeof nested.data === 'object'
        && (nested.exists === true || nested.exists === false)
        && (nested.data.number || nested.data.profilePic || nested.data.pushname || nested.data.isWAContact !== undefined)) {
        return {
            exists: nested.exists === true,
            isValid: nested.isValid === true,
            data: nested.data,
            error: nested.error || null
        };
    }

    // WhatsAppEntry no topo (POST /bulk_check atual)
    const exists = nested.exists === true
        || nested.isWAContact === true
        || nested.isUser === true
        || nested.hasWhatsapp === true;
    return {
        exists,
        isValid: exists,
        data: nested,
        error: nested.error || null
    };
}

async function _postBulkCheck(sanitizedDigits, { path, withPlus }) {
    const slot = await _rateLimitAcquire();
    if (!slot.ok) {
        console.log(`📇 Rapid DB-full ${sanitizedDigits}: rate-limit skip (fila ~${slot.projectedWaitMs}ms > teto)`);
        return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'rate_limited' };
    }
    const cfg = getWhatsappDataConfig();
    const url = `${cfg.baseUrl}${path}`;
    const number = withPlus ? ('+' + sanitizedDigits) : sanitizedDigits;
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), DB_FULL_TIMEOUT_MS);
    try {
        const r = await fetch(url, {
            method: 'POST',
            headers: _waHeaders(cfg, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ numbers: [number] }),
            signal: ac.signal
        });
        const durationMs = Date.now() - t0;
        if (!r.ok) {
            const snippet = await r.text().catch(() => '');
            console.log(`📇 Rapid DB-full HTTP ${r.status} ${path} (${sanitizedDigits}) ${String(snippet).slice(0, 180)}`);
            return { ok: false, status: r.status, exists: false, data: null, durationMs, error: `http_${r.status}` };
        }
        const body = await r.json().catch(() => null);
        const parsed = parseBulkCheckBody(body);
        if (!parsed) {
            return { ok: true, status: r.status, exists: false, data: null, durationMs, error: 'no_result_row' };
        }
        return {
            ok: true,
            status: r.status,
            exists: parsed.exists,
            isValid: parsed.isValid,
            data: parsed.data,
            durationMs,
            error: parsed.error
        };
    } catch (e) {
        const durationMs = Date.now() - t0;
        const err = e.name === 'AbortError' ? 'timeout' : e.message;
        console.log(`📇 Rapid DB-full erro: ${err} (${sanitizedDigits})`);
        return { ok: false, status: null, exists: false, data: null, durationMs, error: err };
    } finally {
        clearTimeout(timer);
    }
}

async function _fetchDbFullOnce(sanitizedDigits) {
    const r = await _withInflight(RAPID_RL_MAX_WAIT_MS, () => _fetchDbFullOnceInner(sanitizedDigits));
    if (r && r.__inflightSkip) {
        console.log(`📇 Rapid DB-full ${sanitizedDigits}: inflight-cap skip (>${RAPID_MAX_INFLIGHT} em voo)`);
        return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'rate_limited' };
    }
    return r;
}

async function _fetchDbFullOnceInner(sanitizedDigits) {
    if (_bulkPathMode === 'legacy') {
        return _postBulkCheck(sanitizedDigits, {
            path: '/phone-numbers/bulk-check/full',
            withPlus: true
        });
    }
    const fresh = await _postBulkCheck(sanitizedDigits, { path: '/bulk_check', withPlus: false });
    if (fresh.status === 404) {
        _bulkPathMode = 'legacy';
        console.log('📇 Rapid bulk: /bulk_check 404 — usando /phone-numbers/bulk-check/full');
        return _postBulkCheck(sanitizedDigits, {
            path: '/phone-numbers/bulk-check/full',
            withPlus: true
        });
    }
    return fresh;
}

// Wrapper com sanitização + circuit breaker (compartilha o CB da chamada ao vivo:
// se o provedor está fora, a DB-full também não deve insistir).
async function _fetchDbFull(phoneDigits) {
    if (!DB_FIRST) return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'db_first_off' };
    const key = getWhatsappDataConfig().key;
    if (!key) return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'no_rapidapi_key' };
    const sanitized = _sanitizePhoneForRapid(phoneDigits);
    if (!sanitized) return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'invalid_phone' };
    if (!_cbCanRequest()) {
        return { ok: false, status: null, exists: false, data: null, durationMs: 0, error: 'circuit_breaker_open' };
    }
    const r = await _fetchDbFullOnce(sanitized);
    // CB: sucesso HTTP (mesmo exists:false) reabre; só 429/5xx contam como falha.
    if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) {
        _cbRecordSuccess();
    } else if (r.status === 429 || (r.status && r.status >= 500)) {
        _cbRecordFailure();
    }
    return r;
}

function _sanitizePhoneForRapid(phoneDigits) {
    if (!phoneDigits) return null;
    let p = phoneDigits.replace(/\D/g, '');
    if (p.length < 10) return null;
    if (p.length > 15) return null;
    if (/^0+$/.test(p)) return null;
    if (p.startsWith('00')) p = p.slice(2);
    else if (p.startsWith('0') && p.length > 10) p = p.slice(1);
    if (/^(.)\1{8,}$/.test(p)) return null;
    // Padrões óbvios de "número fake" preenchidos por bots/QA/usuários distraídos:
    // sequências crescentes (12345678901), decrescentes (98765432109) ou repetições
    // óbvias (1234123412). Rejeitar antes de gastar quota da API.
    if (/^(?:0123456789|1234567890|9876543210|0987654321)/.test(p)) return null;
    // Mais de 6 zeros consecutivos em qualquer posição (ex.: 5500000001234)
    if (/0{6,}/.test(p)) return null;

    // Mexico: remove old cell prefix "1" after country code (521 → 52)
    // Since 2019 Mexican numbers are 52 + 10 digits = 12 total
    if (p.startsWith('521') && p.length === 13) {
        p = '52' + p.slice(3);
    }
    // Mexico: reject if still too long after normalization
    if (p.startsWith('52') && p.length > 12) return null;

    // Argentina: 549 = cell, normalize to 54 + 10 digits
    // 549 + 10 digits = 13, should become 54 + 10 = 12
    if (p.startsWith('549') && p.length === 13) {
        p = '54' + p.slice(3);
    }
    if (p.startsWith('54') && p.length > 13) return null;

    // Brazilian: ensure 9th digit for mobile
    if (p.startsWith('55') && p.length === 12) {
        p = p.slice(0, 4) + '9' + p.slice(4);
    }

    if (p.length < 10) return null;
    // NANP: prefix 1 + NXX — 555 é frequentemente inválido de teste (evita 400 da API)
    if (p.length === 11 && p.startsWith('1') && p.slice(4, 7) === '555') {
        return null;
    }
    // NANP: 10-digit number without country code — add prefix "1"
    if (p.length === 10 && /^[2-9]/.test(p)) {
        p = '1' + p;
    }
    return p;
}

function _jitterDelay(baseMs, spreadMs) {
    return baseMs + Math.floor(Math.random() * spreadMs);
}

async function _fetchRapidJson(phoneDigits) {
    const key = getWhatsappDataConfig().key;
    if (!key) {
        return { ok: false, noKey: true, status: null, data: null, durationMs: 0, error: 'no_rapidapi_key', snippet: '' };
    }

    const sanitized = _sanitizePhoneForRapid(phoneDigits);
    if (!sanitized) {
        return { ok: false, noKey: false, status: null, data: null, durationMs: 0, error: 'invalid_phone', snippet: '' };
    }

    if (!_cbCanRequest()) {
        const remaining = Math.ceil((_circuitBreaker.openUntil - Date.now()) / 1000);
        console.log(`🔴 Rapid ${sanitized}: Circuit Breaker OPEN — skip (${remaining}s restantes)`);
        return { ok: false, noKey: false, status: null, data: null, durationMs: 0, error: 'circuit_breaker_open', snippet: '' };
    }

    if (RAPID_JITTER_MAX_MS > 0) {
        const jitterMs = Math.floor(Math.random() * RAPID_JITTER_MAX_MS);
        if (jitterMs > 0) await new Promise(r => setTimeout(r, jitterMs));
    }

    const result = await _fetchRapidJsonOnce(sanitized);

    if (result.ok) {
        _cbRecordSuccess();
        return result;
    }

    // 4xx client errors (400, 404, 401) mean the API IS responding — treat as CB success
    if (result.status >= 400 && result.status < 500 && result.status !== 429) {
        _cbRecordSuccess();
        return result;
    }

    if (!_isRapidRetryable(result)) {
        return result;
    }

    // Um único _cbRecordFailure por número processado (não por cada HTTP 503 nas retries —
    // antes contávamos até 3x por check e o CB abria após ~2 números com instabilidade.)
    if (!_cbCanRequest()) {
        result.error = result.error + '+circuit_open';
        _cbRecordFailure();
        return result;
    }

    const delay1 = _jitterDelay(result.status === 429 ? 2500 : 1000, result.status === 429 ? 3000 : 2000);
    console.log(`📇 Rapid retry #1 for ${sanitized} (${result.error}) — wait ${delay1}ms...`);
    await new Promise(r => setTimeout(r, delay1));
    const retry1 = await _fetchRapidJsonOnce(sanitized);
    retry1.durationMs += result.durationMs;

    if (retry1.ok) {
        _cbRecordSuccess();
        return retry1;
    }

    if (_isRapidRetryable(retry1)) {
        if (!_cbCanRequest()) {
            retry1.error = result.error + '+r1_' + (retry1.error || 'ok') + '+circuit_open';
            _cbRecordFailure();
            return retry1;
        }

        const delay2 = _jitterDelay(retry1.status === 429 ? 4000 : 3000, retry1.status === 429 ? 5000 : 4000);
        console.log(`📇 Rapid retry #2 for ${sanitized} (${retry1.error}) — wait ${delay2}ms...`);
        await new Promise(r => setTimeout(r, delay2));
        const retry2 = await _fetchRapidJsonOnce(sanitized);
        retry2.durationMs += retry1.durationMs;
        if (retry2.ok) {
            _cbRecordSuccess();
        } else {
            _cbRecordFailure();
            if (retry2.error) retry2.error = result.error + '+r1_' + (retry1.error || 'ok') + '+r2_' + retry2.error;
        }
        return retry2;
    }

    if (retry1.error) retry1.error = result.error + '+retry_' + retry1.error;
    _cbRecordFailure();
    return retry1;
}

async function fetchWhatsappDataRapid(phoneDigits) {
    const r = await _fetchRapidJson(phoneDigits);
    return r.ok ? r.data : null;
}

/**
 * @param {string} phoneDigits — telefone bruto (será sanitizado internamente).
 * @param {object} [opts]
 * @param {boolean} [opts.skipPictureBinary=false] — quando `true`, pula a 2ª
 *        chamada `/picture/{phone}` mesmo que `profilePic.success === true`.
 *        Útil quando a Z-API/Scraper já forneceram a foto e queremos só nome
 *        + osint, economizando 1 request da quota.
 * @returns {Promise<{ name: string|null, fallbackImage: string|null, diag: object }>}
 */
async function enrichWhatsappProfileFromRapid(phoneDigits, opts = {}) {
    // IMPORTANTE: na wp-data a FOTO vem principalmente do `GET /picture/{phone}`
    // (banco de 200GB de fotos do provedor). O `profilePic` do `/number` quase
    // sempre vem VAZIO por causa do bloqueio do WhatsApp a fotos de não-business,
    // então o /picture é a fonte real de foto (>30% historicamente). Por isso ele
    // fica LIGADO por padrão. Desligue só via WHATSAPP_DATA_RAPID_PICTURE_FETCH=0
    // (ex.: pra poupar cota quando Z-API/Scraper já cobrem a foto).
    const skipPictureBinary = !!opts.skipPictureBinary
        || process.env.WHATSAPP_DATA_RAPID_PICTURE_FETCH === '0';

    const diag = {
        rapid: {
            attempted: false,
            skippedReason: null,
            durationMs: null,
            httpStatus: null,
            hadJsonBody: false,
            topLevelKeys: null,
            leakCheckProPresent: false,
            leakSuccess: null,
            leakFound: null,
            leakResultCount: 0,
            firstLeakRowKeys: null,
            nameExtracted: false,
            fallbackImageUsed: false,
            // Picture binary v2 — diagnóstico da 2ª chamada /picture/{phone}
            profilePicSignal: null,        // 'has_picture' | 'no_picture' | 'legacy_url' | null
            pictureFetchAttempted: false,
            pictureFetchOk: false,
            pictureFetchMs: null,
            pictureFetchStatus: null,
            pictureFetchBytes: null,
            pictureFetchError: null,
            error: null,
            // DB-first (bulk-check/full) — fonte de banco (nome/osint/URL-foto)
            dataSource: null,              // 'db' | 'live'
            dbAttempted: false,
            dbStatus: null,
            dbExists: null,
            dbMs: null,
            dbError: null,
            rapidFullMode:
                process.env.WHATSAPP_DATA_RAPID_FULL === '1' || process.env.WHATSAPP_DATA_RAPID_FULL === 'true'
        }
    };

    // ── FOTO DESACOPLADA DO LOOKUP PESADO ────────────────────────────────────
    // O endpoint LEVE /picture/{phone} é o "banco de dados" de fotos do provedor:
    // rápido (~1s) e confiável mesmo sob carga. O endpoint PESADO /number
    // (telegram + leakCheckPro) é lento (~8s) e, no pico, responde 503/timeout em
    // massa. Antes a foto só era buscada DEPOIS do /number dar certo — então
    // quando o /number 503-ava (a maioria), a foto se perdia mesmo o número tendo
    // foto. Agora disparamos /picture EM PARALELO com /number: a foto vem do
    // /picture (autoridade), e o /number entra só com nome/osint (best-effort,
    // pode falhar sem derrubar a foto). É isto que faz a taxa de foto do Rapid
    // acompanhar a Z-API. Desliga via WHATSAPP_DATA_RAPID_PICTURE_FETCH=0.
    const sanitizedForPic = _sanitizePhoneForRapid(phoneDigits);
    const wantPicture = !skipPictureBinary && !!sanitizedForPic;
    const picturePromise = wantPicture
        ? _fetchPictureBinaryOnce(sanitizedForPic)
        : Promise.resolve(null);

    // ── DB-FIRST ─────────────────────────────────────────────────────────────
    // Dispara a fonte de BANCO (POST /bulk_check) EM PARALELO com a foto. Ela
    // traz nome + osint + URL-de-foto do cache do provedor em ~0,3–0,8s (vs até
    // 10s do /number ao vivo, que estoura sob carga e gera os 429/circuit-breaker).
    // O /number AO VIVO vira fallback: só roda quando o banco dá MISS
    // (número fora do cache). Desligue com WHATSAPP_RAPID_DB_FIRST=0.
    const dbFullPromise = DB_FIRST ? _fetchDbFull(phoneDigits) : null;

    const picBinRaw = await picturePromise;
    const NAME_GRACE_MS = (() => {
        const n = parseInt(process.env.WHATSAPP_RAPID_NAME_GRACE_MS || '0', 10);
        return Number.isFinite(n) && n >= 0 && n <= 15000 ? n : 0;
    })();

    let fetched = null;
    let dataSource = 'live';

    // 1) BANCO primeiro (já em voo, em paralelo com a foto).
    if (dbFullPromise) {
        const db = await dbFullPromise;
        diag.rapid.dbAttempted = true;
        diag.rapid.dbStatus = db.status;
        diag.rapid.dbExists = db.exists;
        diag.rapid.dbMs = db.durationMs;
        diag.rapid.dbError = db.error;
        if (db.ok && db.exists && db.data) {
            // Só é "hit" do banco se a entrada tiver conteúdo útil (nome OU foto).
            // Entrada MAGRA (exists:true, mas sem nome nem foto) cai pro /number ao
            // vivo pra tentar enriquecer via leakCheck. Confie só na existência com
            // WHATSAPP_RAPID_DB_TRUST_EXISTS=1 (menos carga, menos nome).
            const d = db.data;
            const dbHasName = !!(d.pushname || d.shortName || d.name || d.pushName || d.push_name);
            const dbHasPic = (typeof d.profilePic === 'string' && d.profilePic.startsWith('http'))
                || !!facebookPhotoUrlFromRapid(d);
            const trustExists = process.env.WHATSAPP_RAPID_DB_TRUST_EXISTS === '1';
            if (dbHasName || dbHasPic || trustExists) {
                fetched = { ok: true, noKey: false, status: db.status, data: db.data, durationMs: db.durationMs, error: null, snippet: '' };
                dataSource = 'db';
            } else {
                diag.rapid.dbThin = true;
            }
        }
    }

    // 2) MISS/erro do banco (ou DB-first off) → /number AO VIVO (com grace opcional).
    //    O /number é lento e variável; se a foto já chegou, damos só uma JANELA
    //    (grace) pra ele entregar nome/osint — passou disso, seguimos com a foto.
    if (!fetched) {
        const numberPromise = _fetchRapidJson(phoneDigits);
        if (NAME_GRACE_MS > 0 && picBinRaw && picBinRaw.ok && picBinRaw.dataUrl) {
            fetched = await Promise.race([
                numberPromise,
                new Promise((resolve) => setTimeout(() => resolve({
                    ok: false, noKey: false, status: null, data: null,
                    durationMs: NAME_GRACE_MS, error: 'name_grace_expired', snippet: '', _graced: true
                }), NAME_GRACE_MS))
            ]);
            if (fetched && fetched._graced) {
                diag.rapid.nameGraceExpired = true;
                // /number abandonado: evita unhandled rejection do promise pendente.
                Promise.resolve(numberPromise).catch(() => {});
            }
        } else {
            fetched = await numberPromise;
        }
    }
    diag.rapid.dataSource = dataSource;

    if (skipPictureBinary) {
        diag.rapid.pictureFetchAttempted = false;
        diag.rapid.pictureFetchError = 'skipped_by_caller';
    } else if (!sanitizedForPic) {
        diag.rapid.pictureFetchError = 'invalid_phone_for_picture';
    } else if (picBinRaw) {
        diag.rapid.pictureFetchAttempted = true;
        diag.rapid.pictureFetchOk = picBinRaw.ok;
        diag.rapid.pictureFetchMs = picBinRaw.durationMs;
        diag.rapid.pictureFetchStatus = picBinRaw.status;
        diag.rapid.pictureFetchBytes = picBinRaw.bytes || null;
        diag.rapid.pictureFetchError = picBinRaw.error;
    }
    const picBin = picBinRaw && picBinRaw.ok && picBinRaw.dataUrl ? picBinRaw : null;
    if (picBin) {
        console.log(`📇 Rapid /picture OK ${sanitizedForPic} (${picBin.bytes}B em ${picBin.durationMs}ms)`);
    }

    diag.rapid.durationMs = fetched.durationMs;
    diag.rapid.httpStatus = fetched.status;
    diag.rapid.error = fetched.error;
    // Sinal "número confirmado SEM WhatsApp" — derivado do http_404 da chamada principal.
    // Caller pode usar para evitar disparar Scraper redundante em retries do mesmo número.
    diag.rapid.noWhatsApp = !!(fetched.error && /^http_404$/.test(fetched.error));

    const emptyOsint = { breachesCount: 0, telegramFound: false, telegramUsername: null, reverseImageMatches: 0, aboutHistory: [], location: null, countryCode: null, businessCategory: null, googleResultsCount: 0, aiReportSummary: null, carrier: null, riskLevel: null };

    if (fetched.noKey) {
        diag.rapid.skippedReason = 'no_rapidapi_key';
        console.log(`📇 Rapid ${phoneDigits}: busca NÃO executada (sem RAPIDAPI_KEY)`);
        return { name: null, fallbackImage: null, about: null, isBusiness: false, face: null, osint: emptyOsint, diag };
    }

    diag.rapid.attempted = true;

    if (!fetched.ok || !fetched.data) {
        console.log(
            `📇 Rapid ${phoneDigits}: /number falhou (${diag.rapid.error || 'unknown'}) em ${diag.rapid.durationMs}ms` +
            (picBin ? ` — mas /picture trouxe a foto (${picBin.bytes}B)` : '')
        );

        // O /number pesado falhou (503/timeout), mas o /picture LEVE rodou em
        // paralelo e pode ter trazido a foto mesmo assim. É o ganho principal de
        // taxa: recupera a foto de quem tem, apesar do /number estar instável.
        if (picBin) {
            diag.rapid.fallbackImageUsed = true;
            diag.rapid.profilePicSignal = 'picture_only';
            diag.rapid.pictureFallbackReason = String(diag.rapid.error || '');
            return { name: null, fallbackImage: picBin.dataUrl, about: null, isBusiness: false, face: null, osint: emptyOsint, diag };
        }

        return { name: null, fallbackImage: null, about: null, isBusiness: false, face: null, osint: emptyOsint, diag };
    }

    const data = fetched.data;
    diag.rapid.hadJsonBody = true;
    diag.rapid.httpStatus = fetched.status;

    // Flag canônica "este número está no WhatsApp" (provider v2). No proxy
    // DIRETO um "miss" volta como 200 + isWAContact:false (em vez do http_404
    // do gateway RapidAPI), então também derivamos noWhatsApp do CORPO — não só
    // do status HTTP — pra manter negative-cache / skip-scraper corretos.
    if (data && typeof data === 'object') {
        const waFlag = data.isWAContact ?? data.isUser ?? data.isWhatsApp;
        if (waFlag === false) diag.rapid.noWhatsApp = true;
    }

    if (data && typeof data === 'object') {
        diag.rapid.topLevelKeys = Object.keys(data);
        const snap = {};
        for (const k of Object.keys(data)) {
            const v = data[k];
            if (v == null) snap[k] = null;
            else if (typeof v === 'string') snap[k] = v.length > 80 ? v.slice(0, 80) + '…' : v;
            else if (typeof v === 'boolean' || typeof v === 'number') snap[k] = v;
            else if (Array.isArray(v)) snap[k] = `[Array(${v.length})]`;
            else if (typeof v === 'object') snap[k] = `{${Object.keys(v).join(',')}}`;
        }
        diag.rapid.snapshot = snap;
        if (data.google) diag.rapid.googleData = data.google;
        if (data.aiReport) diag.rapid.aiReport = data.aiReport;
        if (data.telegram) diag.rapid.telegramData = data.telegram;
        if (data.fbLeak) diag.rapid.fbLeak = data.fbLeak;
    }

    const lc = getLeakCheckPro(data);
    diag.rapid.leakCheckProPresent = !!lc;
    if (lc && typeof lc === 'object') {
        diag.rapid.leakSuccess = lc.success;
        diag.rapid.leakFound = lc.found;
        const rows = leakResultRows(lc);
        diag.rapid.leakResultCount = rows.length;
        if (rows[0] && typeof rows[0] === 'object') {
            diag.rapid.firstLeakRowKeys = Object.keys(rows[0]);
        }
    }

    const name = extractDisplayNameFromRapid(data);
    const picSignal = pickRapidProfileImage(data);
    let fallbackImage = null;

    // A foto binária já veio do /picture disparado em PARALELO (picBin). Aqui só
    // decidimos a fonte final: binário paralelo > URL legada do /number.
    if (picBin) {
        fallbackImage = picBin.dataUrl;
        diag.rapid.profilePicSignal = 'has_picture';
    } else if (typeof picSignal === 'string') {
        fallbackImage = picSignal;
        diag.rapid.profilePicSignal = facebookPhotoUrlFromRapid(data) === picSignal
            ? 'facebook_leak'
            : 'legacy_url';
    } else if (picSignal && picSignal.needsBinary) {
        // /number diz que tem foto, mas o /picture paralelo não trouxe o binário
        // (404/no_picture_body/erro) — registramos para diagnóstico.
        diag.rapid.profilePicSignal = skipPictureBinary ? 'has_picture_skipped' : 'has_picture_no_bin';
    } else {
        diag.rapid.profilePicSignal = 'no_picture';
    }

    diag.rapid.nameExtracted = !!name;
    diag.rapid.fallbackImageUsed = !!fallbackImage;

    const about = (data.about && typeof data.about === 'string' && data.about.trim()) ? data.about.trim() : null;
    const isBusiness = !!data.isBusiness;
    const facePerson = data.faceAnalysis?.people?.[0];
    const face = facePerson ? {
        age: facePerson.age || null,
        gender: facePerson.gender || null,
        description: data.faceAnalysis.description || null
    } : null;

    const osint = extractOsintData(data, lc);

    const rows = leakResultRows(lc);
    const row0 = rows[0] && typeof rows[0] === 'object' ? rows[0] : null;
    let row0Json = '';
    if (row0) {
        try {
            row0Json = JSON.stringify(row0, null, 2);
        } catch {
            row0Json = util.inspect(row0, { depth: 4, maxStringLength: 300 });
        }
    }
    const picSummary = diag.rapid.profilePicSignal === 'has_picture'
        ? (diag.rapid.pictureFetchOk
            ? `bin(${diag.rapid.pictureFetchBytes}B/${diag.rapid.pictureFetchMs}ms)`
            : `bin_fail(${diag.rapid.pictureFetchError || '—'})`)
        : diag.rapid.profilePicSignal === 'legacy_url'
            ? 'legacy_url'
            : 'sem_foto';

    console.log(
        `\n📇 Rapid OK ${phoneDigits}  ${diag.rapid.durationMs}ms  [${diag.rapid.dataSource || 'live'}]\n` +
            `   leakCheck  rows=${diag.rapid.leakResultCount}  name=${name ? JSON.stringify(name) : 'VAZIO'}  img=${fallbackImage ? 'sim' : 'não'} (${picSummary})\n` +
            `   about=${about ? JSON.stringify(about) : '—'}  business=${isBusiness}  face=${face ? face.gender + '/' + face.age : '—'}\n` +
            `   osint: breaches=${osint.breachesCount}  telegram=${osint.telegramFound}  reverseImg=${osint.reverseImageMatches}  location=${osint.location || '—'}\n` +
            (row0Json
                ? `   leak row[0]:\n${row0Json.split('\n').map((l) => `   ${l}`).join('\n')}\n`
                : '')
    );

    if (diag.rapid.leakCheckProPresent && diag.rapid.leakResultCount === 0) {
        console.log(
            `📇 Rapid ${phoneDigits}: leakCheckPro sem linhas (nome fica vazio).\n`
        );
    }

    return { name, fallbackImage, about, isBusiness, face, osint, diag };
}

module.exports = {
    enrichWhatsappProfileFromRapid,
    fetchWhatsappDataRapid,
    extractDisplayNameFromLeakCheck,
    extractDisplayNameFromRapid,
    pickRapidProfileImage,
    facebookPhotoUrlFromRapid,
    parseBulkCheckBody,
    fetchPictureBinary: _fetchPictureBinaryOnce,
    getCircuitBreakerState,
    resetRapidCircuitBreaker,
    getRateLimiterState,
    isRapidRetryable: _isRapidRetryable
};
