/**
 * Insta Stalker API Routes
 * Proxy para RapidAPI Pro-Social (Instagram data)
 * API key fica no servidor, não exposta no frontend
 */

const express = require('express');
const { AsyncLocalStorage } = require('async_hooks');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { paidApiGuard } = require('../lib/paid-api-guard');
const { consumeRapid } = require('../lib/rapid-budget');
const router = express.Router();

// Rotas que disparam RapidAPI. O resto do /api/insta (config, lead, pixel) passa.
const PAID_INSTA_PATHS = new Set([
    '/userid', '/userinfo', '/userinfo-username', '/userposts', '/userfollowers',
    '/userfollowing', '/userstories', '/userreels', '/userhighlights', '/highlightdetail',
    '/usertagged', '/similarusers', '/search', '/postinfo', '/postcomments', '/postlikers',
    '/geo-locations'
]);
// No localhost o cache de perfil/listas fica desligado: a busca vai na barricada
// (ou na cadeia antiga) em vez de devolver um snapshot gravado no banco.
const instaCallStore = new AsyncLocalStorage();
function localInstaHost(req) {
    const host = String(req.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}
router.use((req, res, next) => {
    instaCallStore.run({ skipCache: localInstaHost(req), ip: getClientIP(req) }, () => next());
});
router.use((req, res, next) => {
    if (!PAID_INSTA_PATHS.has(req.path)) return next();
    return paidApiGuard(req, res, next);
});
const pool = require('../database');
const { getDetailedGeoFromIP, getCountryLocal, getGeoLocal } = require('../services/geolocation');
const { authenticateToken } = require('../middleware');
const { INSTA_PIXELS } = require('../config');
const { sendToFacebookCAPI, enrichUserDataFromLead } = require('../services/facebook-capi');
const net = require('net');
const { logApiCall } = require('../lib/api-usage-log');
const { fetchInstaBarricade, isInstaBarricadeEnabled, reportInstaOrigin } = require('../services/insta-barricade');
const { emailLookalike } = require('../lib/email-lookalike');
const stealthShadow = require('../services/stealth-shadow');
const gestorDomains = require('../services/gestor-domains');

// Pixel dedicado do funil de Instagram ("GRAM SPY - 2026" p/ EN). Definido em
// config.js e sobrescrivel por INSTA_PIXEL_ID_EN/ES + INSTA_PIXEL_TOKEN_EN/ES.
const instaPixel = (lang) => INSTA_PIXELS[lang] || INSTA_PIXELS.en || {};

// RapidAPI Config - usa mesma key do ZapSpy ou key separada
const PRO_SOCIAL_HOST = 'pro-social.p.rapidapi.com';
const getRapidAPIKey = () => process.env.RAPIDAPI_KEY_INSTA || process.env.RAPIDAPI_KEY;

// ── Provider de FALLBACK (anti-apagão) ──
// Se o Pro-Social cair/bloquear (401/403/429/5xx), caímos num 2º provider RapidAPI
// (Instagram Scraper Stable API) via ADAPTADOR — ver fetchViaStable() abaixo.
// Ativa apenas quando RAPIDAPI_KEY_INSTA_FALLBACK está configurada no Render.
// O host pode ser sobrescrito por INSTA_RAPIDAPI_FALLBACK_HOST (padrão: Stable).
const getRapidAPIFallbackKey = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK || null;

// ── Cache de respostas RapidAPI ──
// Perfil/feed/seguidores mudam devagar. Cachear por (endpoint+params) durante
// algumas horas: (1) corta o custo de buscas repetidas do mesmo @ (celebridades,
// re-buscas, rajadas de anúncio) e (2) serve de fallback: se a API cair, ainda
// entregamos o último snapshot bom (mesmo expirado) em vez de derrubar o funil.
const RAPID_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const RAPID_CACHE_MAX = 3000;                  // teto de entradas (evita vazar memória)
const rapidCache = new Map();                  // key -> { json, ts }
const rapidCacheStats = { hits: 0, misses: 0, staleServed: 0, dbHits: 0, dbStale: 0, coalesced: 0, negHits: 0 };

// ── Circuit breaker por provider ──
// Um provider que devolve erro DURO (401 bloqueado, 403, 429 cota estourada) fica
// "aberto" por um cooldown: paramos de bater nele a CADA request (corta latencia
// e para de martelar uma API morta — ex.: Pro-Social bloqueado ou fallback com
// cota zerada). Ele re-testa sozinho quando o cooldown expira: reabre se falhar
// de novo, fecha no 1o sucesso. Se TODOS estiverem abertos, a busca usa a lista
// cheia (ultimo recurso — melhor tentar do que falhar seco).
const PROVIDER_BREAKER_COOLDOWN_MS = (() => {
    const v = parseFloat(process.env.INSTA_BREAKER_COOLDOWN_MIN);
    return (Number.isFinite(v) && v > 0 ? v : 10) * 60 * 1000;
})();
const providerBreaker = new Map(); // tag -> { openUntil, reason }
const breakerOpen = (tag) => { const b = providerBreaker.get(tag); return !!(b && b.openUntil > Date.now()); };
function breakerTrip(tag, reason) {
    providerBreaker.set(tag, { openUntil: Date.now() + PROVIDER_BREAKER_COOLDOWN_MS, reason });
    console.warn(`⛔ Provider breaker ABERTO: ${tag} (${reason}) — pulando por ${Math.round(PROVIDER_BREAKER_COOLDOWN_MS / 60000)} min`);
}
function breakerReset(tag) {
    if (providerBreaker.has(tag)) { providerBreaker.delete(tag); console.log(`✅ Provider breaker fechado: ${tag} voltou a responder`); }
}

// ── Ordem da cadeia de failover (configuravel) ──
// Default preserva o historico (prosocial primeiro). Quando o primario cai/bloqueia
// e um fallback esta mais saudavel/com cota, da pra promove-lo sem deploy via
// INSTA_PROVIDER_ORDER, ex.: "realtime,stable,flash,prosocial". Kinds ausentes na
// lista entram no fim; a lista so reordena o que estiver configurado.
const PROVIDER_ORDER = (process.env.INSTA_PROVIDER_ORDER || 'prosocial,stable,scraper2025,igdl,realtime,flash,insta120')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

// ── Kill-switch por provider (INSTA_PROVIDER_DISABLED) ──
// Desativa providers com QUOTA ESTOURADA (ex.: Flash a 452%, Real-Time a 100%)
// ou assinatura cancelada (insta120) SEM apagar a chave — evita hops mortos e,
// no caso do Flash, para de gerar overage por request numa API que já entrega ~0%.
// Ex.: "flash,realtime,insta120". Reativa na virada do ciclo removendo o nome.
const PROVIDER_DISABLED = new Set((process.env.INSTA_PROVIDER_DISABLED || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

// ── Coalescencia de requisicoes em voo ──
// Se duas buscas IDENTICAS chegam ao mesmo tempo (pico de anuncio, ou o funil
// pedindo perfil+following+posts do mesmo alvo), disparariamos N chamadas de API
// antes da 1a cachear. Aqui a 1a busca vira uma Promise compartilhada; as demais
// aguardam o MESMO resultado em vez de gastar API de novo.
const inflightRequests = new Map();            // cacheKey -> Promise<json>

// ── Cache NEGATIVO (só para "conta nao existe" DEFINITIVO) ──
// Empties/soft-not-found sao INTERMITENTES (perfil real que blipa) e NAO entram
// aqui — se entrassem, um perfil valido ficaria preso em "nao encontrado". So
// cacheamos o not-found quando o fallback afirma explicitamente que a conta nao
// existe (typo real), por um tempo curto, pra nao remartelar a API com o mesmo @.
const NEG_CACHE_TTL_MS = (() => { const v = parseFloat(process.env.INSTA_NEG_CACHE_MIN); return (Number.isFinite(v) && v > 0 ? v : 10) * 60 * 1000; })();
const negativeCache = new Map();               // cacheKey -> ts
const NOT_FOUND_ENVELOPE = { status: 'ok', message: 'User not found' };

// ── Cache PERSISTENTE (Postgres) das respostas do RapidAPI ──
// O cache em memoria acima e por-processo e some no redeploy/scale. Muita gente
// re-entra no funil com o MESMO @ — sem persistencia, cada visita gasta API de
// novo. Este cache grava a resposta crua por (operation+params) e:
//   (1) corta consumo de API em re-visitas (a fonte some no deploy; o banco nao);
//   (2) serve de anti-apagao: se todos os provedores caírem (ex.: cota estourada),
//       devolvemos o ultimo snapshot bom salvo em vez de derrubar o funil.
// Melhor-esforco: qualquer erro de banco e ignorado (nunca quebra a busca).
const DB_CACHE_ENABLED = process.env.INSTA_DBCACHE !== '0';
const HOUR_MS = 3600 * 1000;
function dbCacheTtlMs(operation) {
    const op = String(operation || '').toLowerCase();
    const h = (name, def) => {
        const v = parseFloat(process.env[name]);
        return (Number.isFinite(v) && v > 0 ? v : def) * HOUR_MS;
    };
    // O TETO do TTL nao e "quando o dado envelhece", e quando o ENDERECO da foto
    // morre. As URLs do CDN do Instagram vem assinadas com prazo no parametro `oe=`.
    // Medido em 34.170 URLs do nosso proprio cache: minimo 32h, mediana 105h.
    // Com o TTL antigo (168h nas listas, 336h no perfil) guardavamos o endereco por
    // mais tempo do que ele existia, e o payload seguia "valido" servindo foto morta:
    // 0% mortas ate 24h, 21,6% entre 36h e 48h, 80,3% acima de 96h (18,8% no geral).
    // No fim da linha o /proxy-img devolve 502 e o navegador mostra foto quebrada.
    //
    // 24h fica 8h abaixo do pior caso medido. Custa pouco porque o cache longo quase
    // nao era reaproveitado: 0,27 acesso extra por entrada, ou seja ~+17% de chamada
    // na RapidAPI. Quando o cache de BYTES entrar, isto pode voltar a subir.
    const TTL_TETO_URL_H = 24;

    // `userid` so traduz usuario -> id numerico e nao carrega URL nenhuma
    // (payload de bytes contados), entao nao esta preso a esse teto.
    if (op === 'userid') {
        return h('INSTA_DBCACHE_TTL_ID_H', 24 * 14); // 14 dias
    }
    if (op === 'userinfo_username' || op === 'userinfo') {
        return h('INSTA_DBCACHE_TTL_PROFILE_H', TTL_TETO_URL_H);
    }
    return h('INSTA_DBCACHE_TTL_LIST_H', TTL_TETO_URL_H); // following/followers/posts/similar/...
}
let _apiCacheTableReady = false;
async function ensureApiCacheTable() {
    if (_apiCacheTableReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS insta_api_cache (
            cache_key TEXT PRIMARY KEY,
            operation TEXT,
            payload JSONB,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            expires_at TIMESTAMPTZ,
            hits INTEGER DEFAULT 0
        );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_insta_api_cache_expires ON insta_api_cache (expires_at);').catch(() => {});
    _apiCacheTableReady = true;
}
// Le do cache de banco. allowStale=true devolve mesmo expirado (anti-apagao).
async function dbCacheGet(cacheKey, { allowStale = false } = {}) {
    if (!DB_CACHE_ENABLED) return null;
    try {
        await ensureApiCacheTable();
        const r = await pool.queryRetry(
            'SELECT payload, expires_at FROM insta_api_cache WHERE cache_key = $1',
            [cacheKey]
        );
        if (!r.rows.length) return null;
        const row = r.rows[0];
        const fresh = row.expires_at && new Date(row.expires_at).getTime() > Date.now();
        if (!fresh && !allowStale) return null;
        pool.queryRetry('UPDATE insta_api_cache SET hits = hits + 1 WHERE cache_key = $1', [cacheKey]).catch(() => {});
        return { json: row.payload, stale: !fresh };
    } catch (e) { return null; }
}
// Corta do payload o que ninguem le, ANTES de gravar.
//
// Um payload de `userposts` chega com ~128 KB por post, e 112 KB disso (88%) e o
// `carousel_media` inteiro: ate 20 imagens, cada uma com metadado completo.
// Guardar as 20 e pagar armazenamento por dado que quase ninguem abre: so esta
// operacao ocupava 3.254 MB, 44% do banco inteiro.
//
// O teto e 3, nao 1. O funil do Insta le so `carousel_media[0]` (conferido nos 6
// idiomas), mas o Tinder Spy busca o MESMO `/userposts` e itera ate 3 itens em
// `tinder-core.js` — uma primeira versao com teto 1 reduzia silenciosamente as
// fotos daquele funil. Com 3, os dois consumidores ficam servidos e a economia
// permanece praticamente igual (corta de 20 para 3).
//
// Nao muta o objeto original: ele e a mesma referencia que esta sendo devolvida
// pro visitante neste instante.
// A busca e generica de proposito, em vez de enumerar caminhos: a RapidAPI
// devolve `userposts` em mais de um formato — as vezes o post esta direto em
// `items[]`/`posts[]`, as vezes embrulhado em `items[].node` (estilo GraphQL).
// Uma primeira versao que enumerava caminhos deixou 2 MB passarem justamente
// pelo formato com `node`, entao aqui varremos a arvore e cortamos qualquer
// `carousel_media` que apareca, onde quer que ele esteja.
const PROF_MAX_ENXUGA = 8;
const CARROSSEL_MANTER = 3;

function enxugaParaCache(json) {
    let mexeu = false;

    const anda = (no, prof) => {
        if (prof > PROF_MAX_ENXUGA || !no || typeof no !== 'object') return no;

        if (Array.isArray(no)) {
            let copia = null;
            for (let i = 0; i < no.length; i++) {
                const novo = anda(no[i], prof + 1);
                if (novo !== no[i]) {
                    if (!copia) copia = no.slice();
                    copia[i] = novo;
                }
            }
            return copia || no;
        }

        let copia = null;
        for (const chave of Object.keys(no)) {
            const valor = no[chave];
            let novo = valor;
            if (chave === 'carousel_media' && Array.isArray(valor) && valor.length > CARROSSEL_MANTER) {
                novo = valor.slice(0, CARROSSEL_MANTER);
                mexeu = true;
            } else {
                novo = anda(valor, prof + 1);
            }
            if (novo !== valor) {
                if (!copia) copia = { ...no };
                copia[chave] = novo;
            }
        }
        return copia || no;
    };

    const saida = anda(json, 0);
    return mexeu ? saida : json;
}

// Grava no cache de banco (fire-and-forget: nunca segura a resposta ao usuario).
function dbCacheSet(cacheKey, operation, json) {
    if (!DB_CACHE_ENABLED) return;
    (async () => {
        try {
            await ensureApiCacheTable();
            const ttl = dbCacheTtlMs(operation);
            json = enxugaParaCache(json);
            await pool.queryRetry(`
                INSERT INTO insta_api_cache (cache_key, operation, payload, created_at, expires_at, hits)
                VALUES ($1, $2, $3, NOW(), NOW() + ($4 || ' milliseconds')::interval, 0)
                ON CONFLICT (cache_key) DO UPDATE SET
                    payload = EXCLUDED.payload,
                    operation = EXCLUDED.operation,
                    created_at = NOW(),
                    expires_at = EXCLUDED.expires_at
            `, [cacheKey, operation, JSON.stringify(json), String(ttl)]);
        } catch (e) { /* ignore */ }
    })();
}
// ── Faxina do cache persistente ──
// Sem isso a tabela so cresce (linhas expiradas nunca saem) e fica lenta. A cada
// hora apagamos os expirados; se ainda passar do teto, cortamos os mais antigos.
const DB_CACHE_MAX_ROWS = (() => { const v = parseInt(process.env.INSTA_DBCACHE_MAX_ROWS, 10); return Number.isFinite(v) && v > 0 ? v : 50000; })();
async function cleanupApiCache() {
    if (!DB_CACHE_ENABLED) return;
    try {
        await ensureApiCacheTable();
        const del = await pool.query('DELETE FROM insta_api_cache WHERE expires_at < NOW()');
        const cnt = await pool.query('SELECT COUNT(*)::int AS n FROM insta_api_cache');
        const n = cnt.rows[0] ? cnt.rows[0].n : 0;
        if (n > DB_CACHE_MAX_ROWS) {
            // Remove os mais antigos alem do teto (mantem os mais recentes/quentes).
            await pool.query(
                `DELETE FROM insta_api_cache WHERE cache_key IN (
                    SELECT cache_key FROM insta_api_cache ORDER BY created_at ASC LIMIT $1
                 )`,
                [n - DB_CACHE_MAX_ROWS]
            );
        }
        if ((del.rowCount || 0) > 0) console.log(`🧹 insta_api_cache: ${del.rowCount} expirados removidos (restam ~${n}).`);
    } catch (e) { /* melhor-esforco */ }
}
// Primeira faxina 5 min apos o boot, depois de hora em hora.
setTimeout(() => { cleanupApiCache(); setInterval(cleanupApiCache, 60 * 60 * 1000).unref(); }, 5 * 60 * 1000).unref();

// Última leitura de quota vinda dos headers do RapidAPI (x-ratelimit-*).
let rapidQuota = { limit: null, remaining: null, host: null, updatedAt: null };

// ══════════════════════════════════════════════════════════════
// ADAPTADOR DO PROVIDER DE FALLBACK — "Instagram Scraper Stable API"
// ══════════════════════════════════════════════════════════════
// O Pro-Social usa query params (?username=/?userid=). A Stable usa POST
// x-www-form-urlencoded com `username_or_url` (NÃO aceita ID numérico) e devolve
// um formato próprio. Este adaptador: (1) resolve userid->username via mapa,
// (2) traduz o endpoint/params, (3) normaliza a resposta para o MESMO shape que
// o Pro-Social devolve — assim o front/rotas não mudam nada.
const STABLE_HOST = process.env.INSTA_RAPIDAPI_FALLBACK_HOST || 'instagram-scraper-stable-api.p.rapidapi.com';
const fallbackActive = () => !!getRapidAPIFallbackKey();

// ── 3º provider (anti-apagão nível 2) — "Real-Time Instagram Scraper API" ──
// Fornecedor DIFERENTE dos outros dois (redundância real quando os 2 primeiros
// engasgam juntos). GET + query `username_or_id` (aceita @ OU id numérico, sem
// precisar do mapa id->@). Resposta padrão { data, status, message }.
// Ativa só quando RAPIDAPI_KEY_INSTA_FALLBACK2 estiver configurada no Render.
const getRealtimeKey = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK2 || null;
const REALTIME_HOST = process.env.INSTA_RAPIDAPI_FALLBACK2_HOST || 'real-time-instagram-scraper-api1.p.rapidapi.com';
const realtimeActive = () => !!getRealtimeKey();

// ── 4º provider (anti-apagão nível 3) — "FlashAPI" (for-sharm) ──
// GET /ig/<op>/?id_user=<id> nas listas (following/followers/posts/similar) e
// /ig/info_username/?user=<@> no perfil. Usa id_user NUMERICO (resolvemos @->id
// via /ig/info_username quando preciso). Resposta de perfil vem em { user:{...} }
// (shape nativo do IG). Ativa só quando RAPIDAPI_KEY_INSTA_FALLBACK3 existir.
const getFlashKey = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK3 || null;
const FLASH_HOST = process.env.INSTA_RAPIDAPI_FALLBACK3_HOST || 'flashapi1.p.rapidapi.com';
const flashActive = () => !!getFlashKey();

// Mapa userid -> username (a Stable precisa de @; o funil chama posts/following/
// similar por userid). Populado sempre que resolvemos um perfil (primário OU
// fallback), pois o perfil é buscado por @ ANTES das chamadas secundárias.
const useridToUsername = new Map();
function rememberUser(json) {
    try {
        if (!json || typeof json !== 'object') return;
        const pk = json.pk || json.id || json.user_id || (json.user && (json.user.pk || json.user.id));
        const un = json.username || (json.user && json.user.username);
        if (pk && un) {
            if (useridToUsername.size > 5000) useridToUsername.clear();
            useridToUsername.set(String(pk), String(un).replace(/^@/, ''));
        }
    } catch (e) { /* ignore */ }
}

// Erro de "pular este provider" (pre-flight, sem HTTP): o provider simplesmente
// nao consegue servir esta operacao (ex.: id numerico sem @ mapeado, ou operacao
// que a API nao expoe). NAO e falha de API — o loop de failover pula pro proximo
// SEM registrar erro (mantem as metricas de sucesso/erro do provider honestas).
function skipErr(msg) { const e = new Error(msg); e.skipProvider = true; return e; }

async function stableRequest(method, path, params, key) {
    const isGet = method === 'GET';
    const qsStr = new URLSearchParams(params).toString();
    const url = `https://${STABLE_HOST}${path}${isGet && qsStr ? '?' + qsStr : ''}`;
    const headers = { 'x-rapidapi-key': key, 'x-rapidapi-host': STABLE_HOST };
    if (!isGet) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    // A Stable às vezes devolve "Please try again later" (falha transitória do
    // scraper dela). Como é a última linha de defesa, tentamos até 2x.
    let last = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        const resp = await fetch(url, { method, headers, body: isGet ? undefined : qsStr, timeout: 30000 });
        captureRapidQuota(resp, STABLE_HOST);
        const text = await resp.text();
        let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
        if (!resp.ok) { last = new Error(`stable ${resp.status}: ${text.slice(0, 120)}`); last.statusCode = resp.status; break; }
        if (json && json.error && /try again/i.test(json.error)) { last = new Error('stable: ' + json.error); await new Promise(s => setTimeout(s, 1500)); continue; }
        return json;
    }
    throw last || new Error('stable: empty response');
}

// username-or-URL para a Stable a partir dos params do Pro-Social.
function stableIdentifier(params) {
    if (params.username) return String(params.username).replace(/^@/, '');
    const id = params.userid || params.username_or_id;
    if (id && /^\d+$/.test(String(id))) {
        const un = useridToUsername.get(String(id));
        return un || null; // sem username conhecido -> não dá pra servir na Stable
    }
    return id ? String(id).replace(/^@/, '') : null;
}
function stableUrl(u) { return `https://www.instagram.com/${u}/`; }
// Lista do IG onde ha profile_pic_id em quem tem foto: quem vier SEM a chave
// (o IG omite, nao manda null) e conta sem foto. So da pra inferir em lista.
function listHasPicIds(arr) {
    return Array.isArray(arr) && arr.some((u) => u && u.profile_pic_id);
}
function mapUsers(arr) {
    const picIdKnown = listHasPicIds(arr);
    return (arr || []).map((u) => mapUser(u, picIdKnown));
}
function mapUser(x, picIdKnown) {
    if (!x || typeof x !== 'object') return x;
    // Conta SEM foto: o IG devolve o boneco cinza como profile_pic_url normal
    // (id de arquivo variável — impossível reconhecer pela URL), mas marca
    // has_anonymous_profile_picture ou vem sem profile_pic_id (chave omitida).
    // Repassamos a flag e zeramos a URL p/ o front (direct/chats) descartar.
    const anon = x.has_anonymous_profile_picture === true
        || (picIdKnown === true && !x.profile_pic_id);
    return {
        pk: x.pk || x.id || x.user_id || null,
        username: x.username || '',
        full_name: x.full_name || '',
        profile_pic_url: anon ? '' : ((x.hd_profile_pic_url_info && x.hd_profile_pic_url_info.url) || x.profile_pic_url || x.profile_pic_url_hd || ''),
        is_private: !!x.is_private,
        is_verified: !!x.is_verified,
        has_anonymous_profile_picture: anon
    };
}

// Traduz uma chamada Pro-Social (operation + params) para a Stable e normaliza.
async function fetchViaStable(operation, params, key) {
    const op = operation.toLowerCase();
    const ident = stableIdentifier(params);

    // Perfil por @ (não depende do mapa).
    if (op === 'userinfo_username' || op === 'userinfo' || op === 'userid') {
        const u = op === 'userinfo' ? stableIdentifier(params) : (params.username ? String(params.username).replace(/^@/, '') : ident);
        if (!u) throw skipErr('stable: sem username para perfil');
        const j = await stableRequest('POST', '/ig_get_fb_profile.php', { username_or_url: stableUrl(u) }, key);
        if (j && j.error) throw new Error('stable: ' + j.error);
        rememberUser(j);
        return j; // shape nativo do IG (pk, username, full_name, is_private, hd_profile_pic_url_info, etc.)
    }

    if (!ident) throw skipErr(`stable: userid ${params.userid || params.username_or_id} sem username mapeado`);

    if (op === 'userposts') {
        const j = await stableRequest('POST', '/get_ig_user_posts.php', { username_or_url: stableUrl(ident), amount: '12' }, key);
        // A Stable devolve os posts embrulhados em `node` (estilo GraphQL:
        // items[].node.image_versions2), mas o funil lê image_versions2 no topo
        // (shape nativo do Pro-Social). DESEMBRULHA o node — sem isso o perfil/DMs
        // aparecem mas as FOTOS do feed ficam em branco.
        const raw = (j && j.posts) || [];
        const items = raw.map(function (p) { return (p && p.node) ? p.node : p; });
        return { posts: items, items, pagination_token: (j && j.pagination_token) || null };
    }
    if (op === 'userfollowing' || op === 'userfollowers') {
        const data = op === 'userfollowing' ? 'following' : 'followers';
        const j = await stableRequest('POST', '/get_ig_user_followers_v2.php', { username_or_url: stableUrl(ident), data, amount: '50', pagination_token: params.pagination_token || '' }, key);
        const arr = (j && (j.users || j.data || j.following || j.followers)) || (Array.isArray(j) ? j : []);
        return { users: mapUsers(arr), pagination_token: (j && j.pagination_token) || null };
    }
    if (op === 'similarusers') {
        const j = await stableRequest('GET', '/get_ig_similar_accounts.php', { username_or_url: stableUrl(ident) }, key);
        const arr = Array.isArray(j) ? j : ((j && (j.users || j.data)) || []);
        return { users: mapUsers(arr) };
    }
    if (op === 'usertaggedposts') {
        const j = await stableRequest('POST', '/get_ig_user_tagged_posts.php', { username_or_url: stableUrl(ident), amount: '12' }, key);
        const rawT = (j && (j.tagged_posts || j.items)) || [];
        const items = rawT.map(function (p) { return (p && p.node) ? p.node : p; });
        return { total_count: items.length, items };
    }
    throw skipErr('stable: operação sem adaptador: ' + operation);
}

// ══════════════════════════════════════════════════════════════
// ADAPTADOR DO 3º PROVIDER — "Real-Time Instagram Scraper API"
// ══════════════════════════════════════════════════════════════
// GET /v1/<endpoint>?username_or_id=<@|id>. Resposta { data, status, message }
// (status==='ok' no sucesso; status==='error' + message no erro). Normalizamos
// para o MESMO shape que o Pro-Social/Stable devolvem, então rotas/front não
// mudam. Diferente da Stable, aceita id numérico direto (não precisa do mapa).
async function realtimeRequest(path, params, key) {
    const qsStr = new URLSearchParams(params).toString();
    const url = `https://${REALTIME_HOST}${path}${qsStr ? '?' + qsStr : ''}`;
    const resp = await fetch(url, {
        method: 'GET',
        headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': REALTIME_HOST },
        timeout: 30000
    });
    captureRapidQuota(resp, REALTIME_HOST);
    const text = await resp.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!resp.ok) { const e = new Error(`realtime ${resp.status}: ${text.slice(0, 120)}`); e.statusCode = resp.status; throw e; }
    if (json && json.status === 'error') throw new Error('realtime: ' + (json.message || 'error'));
    // Desembrulha o envelope { data, status } quando presente.
    return json && (json.data !== undefined && json.data !== null) ? json.data : json;
}

async function fetchViaRealtime(operation, params, key) {
    const op = operation.toLowerCase();
    // Comentários (ou likes) de um POST por shortcode/code — não usa identificador
    // de usuário. Fonte dos "engajadores": quem comenta as fotos do alvo.
    if (op === 'postcomments' || op === 'postlikers') {
        const code = params.code || params.shortcode || params.media_id || params.username_or_id;
        if (!code) throw skipErr('realtime: sem code para ' + op);
        const path = op === 'postcomments' ? '/v1/media_comments' : '/v1/media_likes';
        const data = await realtimeRequest(path, { code_or_id_or_url: code }, key) || {};
        const list = data.comments || data.likers || data.users || (Array.isArray(data) ? data : []);
        const users = (list || []).map(function (c) { return (c && c.user) ? c.user : c; }).filter(Boolean);
        return { users: mapUsers(users) };
    }
    const raw = params.username ? String(params.username).replace(/^@/, '')
        : (params.userid || params.username_or_id);
    const ident = raw != null ? String(raw).replace(/^@/, '') : null;
    if (!ident) throw new Error('realtime: sem identificador');

    // Perfil / userid (aceita @ ou id numérico). Resposta { data:{...user flat...} }.
    if (op === 'userinfo_username' || op === 'userinfo' || op === 'userid') {
        const data = await realtimeRequest('/v1/user_info', { username_or_id: ident }, key);
        const u = (data && (data.user || data)) || null;
        if (!u || !(u.username || u.pk || u.id)) throw new Error('realtime: perfil vazio');
        rememberUser(u);
        if (op === 'userid') return u; // proSocialUserId le json.id / json.pk
        // Perfil: devolve o shape flat E tambem embrulhado em `.user`. Cobre os
        // dois jeitos que o front pode ler (campos no topo OU json.user), sem
        // risco no caminho de fallback (proSocialInfo le json.user).
        return Object.assign({}, u, { user: u });
    }
    if (op === 'userposts') {
        const data = await realtimeRequest('/v1/user_posts', { username_or_id: ident, count: '12' }, key) || {};
        const items = data.items || data.posts || (Array.isArray(data) ? data : []);
        return { posts: items, items, pagination_token: data.next_max_id || data.pagination_token || null };
    }
    if (op === 'userfollowing' || op === 'userfollowers') {
        // following: /v1/user_following (data.users). followers: /v1/user_followers_adv
        // (shape GraphQL: data.edge_followed_by.edges[].node).
        const path = op === 'userfollowing' ? '/v1/user_following' : '/v1/user_followers_adv';
        const p = { username_or_id: ident, count: '50' };
        // PAGINAÇÃO: o cliente devolve o cursor como `pagination_token`; a Real-Time
        // pagina por `max_id`. Sem mapear um no outro, toda página voltava os MESMOS
        // 25 -> o funil achava pouquíssima gente do gênero desejado e enchia de acervo.
        var cursor = params.max_id || params.pagination_token;
        if (cursor) p.max_id = cursor;
        const data = await realtimeRequest(path, p, key) || {};
        let arr = data.users || data.following || data.followers || [];
        if ((!arr || !arr.length) && data.edge_followed_by && Array.isArray(data.edge_followed_by.edges)) {
            arr = data.edge_followed_by.edges.map(e => (e && e.node) || e);
        }
        if ((!arr || !arr.length) && data.edge_follow && Array.isArray(data.edge_follow.edges)) {
            arr = data.edge_follow.edges.map(e => (e && e.node) || e);
        }
        if (!Array.isArray(arr)) arr = [];
        const pag = data.next_max_id || data.pagination_token ||
            (data.edge_followed_by && data.edge_followed_by.page_info && data.edge_followed_by.page_info.end_cursor) || null;
        return { users: mapUsers(arr), pagination_token: pag };
    }
    if (op === 'similarusers') {
        const data = await realtimeRequest('/v1/similar_users_v2', { username_or_id: ident }, key) || {};
        const arr = data.users || data.items || (Array.isArray(data) ? data : []);
        return { users: mapUsers(arr) };
    }
    if (op === 'usertaggedposts') {
        const data = await realtimeRequest('/v1/user_tagged_posts', { username_or_id: ident }, key) || {};
        const items = data.items || (Array.isArray(data) ? data : []);
        return { total_count: items.length, items };
    }
    throw skipErr('realtime: operação sem adaptador: ' + operation);
}

// ══════════════════════════════════════════════════════════════
// ADAPTADOR DO 4º PROVIDER — "FlashAPI" (for-sharm)
// ══════════════════════════════════════════════════════════════
// GET https://flashapi1.p.rapidapi.com/ig/<op>/?id_user=<id>&nocors=false
// Perfil por @: /ig/info_username/?user=<@>. Listas exigem id_user NUMERICO,
// entao resolvemos @->id via /ig/info_username quando o identificador nao for
// numerico. Normalizamos tudo para o MESMO shape dos outros providers.
async function flashRequest(pathName, params, key) {
    const qsStr = new URLSearchParams(Object.assign({ nocors: 'false' }, params)).toString();
    const url = `https://${FLASH_HOST}${pathName}?${qsStr}`;
    // O plano da Flash impoe rate-limit POR SEGUNDO: sob concorrencia devolve
    // 429 "Too many requests" mesmo com quota mensal sobrando. Como e o ultimo
    // provider (volume baixo), toleramos com ate 3 tentativas + backoff curto,
    // transformando a maioria dos 429 em sucesso em vez de desistir.
    let last = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        const resp = await fetch(url, {
            method: 'GET',
            headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': FLASH_HOST },
            timeout: 30000
        });
        captureRapidQuota(resp, FLASH_HOST);
        if (resp.status === 429) {
            last = new Error('flash 429: rate limit (too many requests)');
            last.statusCode = 429;
            await new Promise(s => setTimeout(s, 500 * (attempt + 1)));
            continue;
        }
        const text = await resp.text();
        let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
        if (!resp.ok) { const e = new Error(`flash ${resp.status}: ${text.slice(0, 120)}`); e.statusCode = resp.status; throw e; }
        return json;
    }
    throw last || new Error('flash: rate limited (429)');
}

// Objeto de usuario dentro de uma resposta de perfil da Flash.
function flashUserObj(json) {
    return (json && (json.user || (json.data && json.data.user) || json.data || json)) || null;
}

// Resolve @->id numerico (a Flash exige id_user nas listas). Se ja e numerico,
// devolve direto (caso comum: o funil resolve o userId antes das listas).
async function flashResolveId(ident, key) {
    if (ident != null && /^\d+$/.test(String(ident))) return String(ident);
    const j = await flashRequest('/ig/info_username/', { user: String(ident).replace(/^@/, '') }, key);
    const u = flashUserObj(j);
    const pk = u && (u.pk || u.id || u.user_id);
    if (!pk) throw new Error('flash: nao resolveu id do @' + ident);
    rememberUser(u);
    return String(pk);
}

async function fetchViaFlash(operation, params, key) {
    const op = operation.toLowerCase();
    const raw = params.username ? String(params.username).replace(/^@/, '')
        : (params.userid || params.username_or_id);
    const ident = raw != null ? String(raw).replace(/^@/, '') : null;
    if (!ident) throw new Error('flash: sem identificador');

    // Perfil / userid (aceita @ ou id numerico).
    if (op === 'userinfo_username' || op === 'userinfo' || op === 'userid') {
        const isNum = /^\d+$/.test(ident);
        const j = isNum
            ? await flashRequest('/ig/info/', { id_user: ident }, key)
            : await flashRequest('/ig/info_username/', { user: ident }, key);
        const u = flashUserObj(j);
        if (!u || !(u.username || u.pk || u.id)) throw new Error('flash: perfil vazio');
        rememberUser(u);
        if (op === 'userid') return u; // proSocialUserId le json.id / json.pk
        return Object.assign({}, u, { user: u });
    }

    const idUser = await flashResolveId(ident, key);

    if (op === 'userfollowing' || op === 'userfollowers') {
        const pathName = op === 'userfollowing' ? '/ig/following/' : '/ig/followers/';
        const p = { id_user: idUser };
        const cursor = params.pagination_token || params.max_id;
        if (cursor) p.next_max_id = cursor;
        const j = await flashRequest(pathName, p, key) || {};
        let arr = j.users || j.following || j.followers ||
            (j.data && (j.data.users || j.data.items || j.data.following || j.data.followers)) ||
            (Array.isArray(j) ? j : []);
        if (!Array.isArray(arr)) arr = [];
        const pag = j.next_max_id || j.pagination_token ||
            (j.data && (j.data.next_max_id || j.data.pagination_token)) || null;
        return { users: mapUsers(arr), pagination_token: pag };
    }
    if (op === 'userposts') {
        const p = { id_user: idUser };
        if (params.max_id) p.end_cursor = params.max_id;
        const j = await flashRequest('/ig/posts/', p, key) || {};
        const items = j.items || j.posts ||
            (j.data && (j.data.items || j.data.posts)) || (Array.isArray(j) ? j : []);
        return { posts: items, items, pagination_token: j.end_cursor || j.next_max_id || (j.data && j.data.end_cursor) || null };
    }
    if (op === 'similarusers') {
        const j = await flashRequest('/ig/similar_accounts/', { id_user: idUser }, key) || {};
        const u = flashUserObj(j);
        let arr = j.users || j.chaining_results || (u && u.chaining_results) ||
            (j.data && (j.data.users || j.data.chaining_results)) || (Array.isArray(j) ? j : []);
        if (!Array.isArray(arr)) arr = [];
        return { users: mapUsers(arr) };
    }
    throw skipErr('flash: operação sem adaptador: ' + operation);
}

// ══════════════════════════════════════════════════════════════
// ADAPTADOR DO 5º PROVIDER — "Instagram Scraper API" (instagram120)
// ══════════════════════════════════════════════════════════════
// Provedor DIFERENTE dos outros (redundancia real p/ quando os demais caem/
// bloqueiam juntos). POST com corpo JSON { username } em /api/instagram/<op>.
// - perfil:   /api/instagram/profile   -> { result:{ id, username, full_name,
//             biography, is_private, profile_pic_url(_hd), edge_followed_by.count,
//             edge_follow.count, edge_owner_to_timeline_media.count } }  (shape web)
// - posts:    /api/instagram/posts      -> { result:{ edges:[{ node:{...} }] } }
// - following:/api/instagram/followings  -> { result:{ users:[...] } }
// - followers:/api/instagram/followers   -> { result:{ users:[...] } }
// Nao tem similar/tagged (404): essas operacoes caem pro proximo provider.
// So aceita USERNAME no corpo — id numerico e resolvido via useridToUsername.
const getInsta120Key = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK4 || null;
const INSTA120_HOST = process.env.INSTA_RAPIDAPI_FALLBACK4_HOST || 'instagram120.p.rapidapi.com';
const insta120Active = () => !!getInsta120Key();

// ── 6º provider — "IG Downloader API" (apisales) ──
// MESMO formato do instagram120 (POST JSON {username} em /api/instagram/<op>,
// envelope { result: ... }): perfil, posts, followings, followers. Por isso
// reaproveita 100% o adaptador fetchViaInsta120 (via fetchViaIgdl, só troca o
// host). Redundância REAL de fornecedor — entrou no apagão simultâneo dos 5
// primeiros (ago/2026), quando pro_social/stable/flash/realtime/insta120
// caíram juntos e as fotos sumiram do funil. Ativa só com RAPIDAPI_KEY_INSTA_FALLBACK5.
const getIgdlKey = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK5 || null;
const IGDL_HOST = process.env.INSTA_RAPIDAPI_FALLBACK5_HOST || 'ig-downloader-api.p.rapidapi.com';
const igdlActive = () => !!getIgdlKey();

// ── 7º provider — "Instagram Scraper 2025" (DavidGelling) ──
// GET /<op>/?username_or_id=<@ ou id>, envelope { data, pagination_token }.
// Mesmo estilo do Real-Time (data embrulha o payload flat), então o adaptador
// fetchViaScraper2025 espelha o do realtime, só troca host/paths. Perfil/posts/
// following/followers testados 200 com dados reais. Ativa só com FALLBACK6.
const getScraper2025Key = () => process.env.RAPIDAPI_KEY_INSTA_FALLBACK6 || null;
const SCRAPER2025_HOST = process.env.INSTA_RAPIDAPI_FALLBACK6_HOST || 'instagram-scraper-20251.p.rapidapi.com';
const scraper2025Active = () => !!getScraper2025Key();

// ── Planos/custos por provider (para o painel de Quota & Custo) ──
// Fonte: painel de assinaturas da RapidAPI (snapshot manual — a RapidAPI não
// expõe plano/custo por API via chave). `rapidUsagePct` é o uso do CICLO na data
// do snapshot (PROVIDER_PLANS_ASOF); a % AO VIVO, quando o provedor manda os
// headers x-ratelimit-*, é sobreposta no painel. `renewDay` = dia do mês em que
// a assinatura renova (reset da cota). Atualize ao mudar de plano.
const PROVIDER_PLANS_ASOF = '2026-08-26';
const PROVIDER_PLANS = {
    pro_social:         { plan: 'CUSTOM 400k', costMonthly: 397.00, renewDay: 14, rapidUsagePct: 79.5 },
    stable_fallback:    { plan: 'MEGA',        costMonthly: 209.99, renewDay: 31, rapidUsagePct: 98.3 },
    realtime_fallback2: { plan: 'MEGA',        costMonthly: 330.00, renewDay: 2,  rapidUsagePct: 100.0 },
    flash_fallback3:    { plan: 'MEGA',        costMonthly: 75.90,  renewDay: 31, rapidUsagePct: 452.9 },
    insta120_fallback4: { plan: '—',           costMonthly: 0,      renewDay: null, rapidUsagePct: null, note: 'assinatura cancelada' },
    igdl_fallback5:     { plan: 'PRO',         costMonthly: 10.00,  renewDay: 26, rapidUsagePct: 0.14 },
    scraper2025_fallback6: { plan: 'BASIC',    costMonthly: 0,      renewDay: 16, rapidUsagePct: 0.0, note: 'confirmar custo BASIC' },
};
// Próximo reset de cota a partir do dia-do-mês da renovação (+ dias restantes).
function nextResetFromDay(renewDay) {
    if (!renewDay) return null;
    const now = new Date();
    let d = new Date(now.getFullYear(), now.getMonth(), renewDay, 0, 0, 0);
    if (d <= now) d = new Date(now.getFullYear(), now.getMonth() + 1, renewDay, 0, 0, 0);
    return { date: d.toISOString().slice(0, 10), days: Math.max(0, Math.ceil((d - now) / 86400000)) };
}

// host parametrizável: o mesmo formato serve o instagram120 E o ig-downloader-api
// (fetchViaIgdl passa IGDL_HOST). Só muda o host/label no header e no erro.
async function insta120Request(path, bodyObj, key, host = INSTA120_HOST) {
    const payload = JSON.stringify(bodyObj);
    const resp = await fetch(`https://${host}${path}`, {
        method: 'POST',
        headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': host, 'Content-Type': 'application/json' },
        body: payload,
        timeout: 30000
    });
    captureRapidQuota(resp, host);
    const text = await resp.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { json = null; }
    if (!resp.ok) { const e = new Error(`${host === IGDL_HOST ? 'igdl' : 'insta120'} ${resp.status}: ${text.slice(0, 120)}`); e.statusCode = resp.status; throw e; }
    // Desembrulha o envelope { result: ... } quando presente.
    return (json && json.result !== undefined) ? json.result : json;
}

// instagram120 so aceita username no corpo; id numerico -> @ via mapa.
function insta120Username(params) {
    if (params.username) return String(params.username).replace(/^@/, '');
    const id = params.userid || params.username_or_id;
    if (id == null) return null;
    if (/^\d+$/.test(String(id))) return useridToUsername.get(String(id)) || null;
    return String(id).replace(/^@/, '');
}

async function fetchViaInsta120(operation, params, key, host = INSTA120_HOST) {
    const op = operation.toLowerCase();

    if (op === 'userinfo_username' || op === 'userinfo' || op === 'userid') {
        const uu = params.username ? String(params.username).replace(/^@/, '') : insta120Username(params);
        if (!uu) throw skipErr('insta120: sem username para perfil');
        const raw = await insta120Request('/api/instagram/profile', { username: uu }, key, host) || {};
        // A resposta do instagram120 vem aninhada em .user ({ user: { user_id,
        // username, ... } }); alguns shapes trazem os campos no topo. Aceita os
        // dois. O ID vem em "user_id" (nao "id"/"pk"): por nao mapear isso, o
        // userinfo/userid davam 0% ("perfil vazio") e derrubavam a cadeia.
        const r = (raw && typeof raw.user === 'object' && raw.user) ? raw.user : raw;
        const uid = r.user_id || r.id || r.pk || null;
        if (!r || !(r.username || uid)) throw new Error('insta120: perfil vazio');
        // Shape web (edge_*.count) -> normaliza p/ o IG-native que o funil espera
        // (follower_count, etc.), mantendo os campos originais.
        const u = Object.assign({}, r, {
            pk: uid,
            id: uid,
            user_id: uid,
            username: r.username || uu,
            is_verified: !!r.is_verified,
            follower_count: (r.edge_followed_by && r.edge_followed_by.count != null) ? r.edge_followed_by.count : r.follower_count,
            following_count: (r.edge_follow && r.edge_follow.count != null) ? r.edge_follow.count : r.following_count,
            media_count: (r.edge_owner_to_timeline_media && r.edge_owner_to_timeline_media.count != null) ? r.edge_owner_to_timeline_media.count : r.media_count,
            hd_profile_pic_url_info: r.profile_pic_url_hd ? { url: r.profile_pic_url_hd } : (r.profile_pic_url ? { url: r.profile_pic_url } : undefined)
        });
        rememberUser(u);
        if (op === 'userid') return u; // proSocialUserId le json.id / json.pk
        return Object.assign({}, u, { user: u });
    }

    if (op === 'userposts') {
        const uu = insta120Username(params);
        if (!uu) throw skipErr('insta120: userposts sem username mapeado');
        const r = await insta120Request('/api/instagram/posts', { username: uu }, key, host) || {};
        const edges = (r && r.edges) || [];
        const items = edges.map(e => (e && e.node) || e).filter(Boolean);
        return { posts: items, items, pagination_token: (r && (r.next_max_id || (r.page_info && r.page_info.end_cursor))) || null };
    }

    if (op === 'userfollowing' || op === 'userfollowers') {
        const uu = insta120Username(params);
        if (!uu) throw skipErr('insta120: lista sem username mapeado');
        const path = op === 'userfollowing' ? '/api/instagram/followings' : '/api/instagram/followers';
        const r = await insta120Request(path, { username: uu }, key, host) || {};
        const arr = (r && r.users) || [];
        return { users: mapUsers(arr), pagination_token: (r && (r.next_max_id || (r.page_info && r.page_info.end_cursor))) || null };
    }

    // similarusers / usertaggedposts / userstories: instagram120 nao tem -> falha
    // pro proximo provider da cadeia tratar (skip: nao conta como erro de API).
    throw skipErr('insta120: operação sem adaptador: ' + operation);
}

// IG Downloader API (apisales) — mesmo shape do instagram120, só troca o host.
// Reaproveita todo o adaptador acima (perfil/posts/followings/followers).
function fetchViaIgdl(operation, params, key) {
    return fetchViaInsta120(operation, params, key, IGDL_HOST);
}

// ══════════════════════════════════════════════════════════════
// ADAPTADOR DO 7º PROVIDER — "Instagram Scraper 2025" (DavidGelling)
// ══════════════════════════════════════════════════════════════
// GET https://<host>/<op>/?username_or_id=<@ ou id>. Envelope { data, pagination_token }
// onde `data` é o payload flat (perfil) ou { count, items, user } (posts) ou
// { items } (following/followers). Normaliza p/ o MESMO shape dos outros providers.
async function scraper2025Request(path, params, key) {
    const qs = new URLSearchParams(params).toString();
    const resp = await fetch(`https://${SCRAPER2025_HOST}${path}?${qs}`, {
        method: 'GET',
        headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': SCRAPER2025_HOST },
        timeout: 30000
    });
    captureRapidQuota(resp, SCRAPER2025_HOST);
    const text = await resp.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    if (!resp.ok) { const e = new Error(`scraper2025 ${resp.status}: ${text.slice(0, 120)}`); e.statusCode = resp.status; throw e; }
    return json;
}

async function fetchViaScraper2025(operation, params, key) {
    const op = operation.toLowerCase();
    const raw = params.username ? String(params.username).replace(/^@/, '')
        : (params.userid || params.username_or_id);
    const ident = raw != null ? String(raw).replace(/^@/, '') : null;
    if (!ident) throw new Error('scraper2025: sem identificador');

    if (op === 'userinfo_username' || op === 'userinfo' || op === 'userid') {
        const j = await scraper2025Request('/userinfo/', { username_or_id: ident }, key) || {};
        const u = (j.data !== undefined && j.data !== null) ? j.data : j;
        const user = (u && (u.user || u)) || null;
        if (!user || !(user.username || user.pk || user.id)) throw new Error('scraper2025: perfil vazio');
        rememberUser(user);
        if (op === 'userid') return user; // proSocialUserId lê json.id / json.pk
        return Object.assign({}, user, { user });
    }
    if (op === 'userposts') {
        const j = await scraper2025Request('/userposts/', { username_or_id: ident }, key) || {};
        const d = (j.data !== undefined && j.data !== null) ? j.data : j;
        const raw = d.items || d.posts || (Array.isArray(d) ? d : []);
        // A Scraper 2025 usa `image_versions` (sem "2") + `thumbnail_url`, mas o
        // funil lê `image_versions2.candidates[0].url`. Sintetiza esse campo a
        // partir do melhor URL disponível, senão as fotos vêm quebradas.
        const bestUrl = (it) =>
            (it.image_versions2 && it.image_versions2.candidates && it.image_versions2.candidates[0] && it.image_versions2.candidates[0].url) ||
            (it.image_versions && it.image_versions.candidates && it.image_versions.candidates[0] && it.image_versions.candidates[0].url) ||
            it.thumbnail_url || it.display_url || it.image_url || '';
        const normPost = (it) => {
            if (!it || typeof it !== 'object') return it;
            const url = bestUrl(it);
            if (url && !(it.image_versions2 && it.image_versions2.candidates && it.image_versions2.candidates.length)) {
                it.image_versions2 = { candidates: [{ url, width: it.original_width || 0, height: it.original_height || 0 }] };
            }
            if (url && !it.display_url) it.display_url = url;
            if (url && !it.thumbnail_url) it.thumbnail_url = url;
            if (Array.isArray(it.carousel_media)) it.carousel_media.forEach(normPost);
            return it;
        };
        const items = Array.isArray(raw) ? raw.map(normPost) : [];
        return { posts: items, items, pagination_token: j.pagination_token || d.pagination_token || null };
    }
    if (op === 'userfollowing' || op === 'userfollowers') {
        const path = op === 'userfollowing' ? '/userfollowing/' : '/userfollowers/';
        const p = { username_or_id: ident };
        if (params.max_id) p.pagination_token = params.max_id;
        const j = await scraper2025Request(path, p, key) || {};
        const d = (j.data !== undefined && j.data !== null) ? j.data : j;
        let arr = d.items || d.users || d.following || d.followers || (Array.isArray(d) ? d : []);
        if (!Array.isArray(arr)) arr = [];
        return { users: mapUsers(arr), pagination_token: j.pagination_token || d.pagination_token || null };
    }
    throw skipErr('scraper2025: operação sem adaptador: ' + operation);
}

// ── Rate limiting por IP ──
const rateLimitCache = new Map();
const RATE_LIMIT_MAX = 30; // 30 requests per minute
const RATE_LIMIT_WINDOW = 60 * 1000;

function checkRateLimit(ip) {
    const now = Date.now();
    const data = rateLimitCache.get(ip);
    
    if (!data || now - data.firstRequestTime > RATE_LIMIT_WINDOW) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false;
    }
    
    data.count++;
    return data.count > RATE_LIMIT_MAX;
}

// Cleanup rate limit cache periodically
setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of rateLimitCache) {
        if (now - data.firstRequestTime > RATE_LIMIT_WINDOW * 2) {
            rateLimitCache.delete(ip);
        }
    }
}, 5 * 60 * 1000).unref();

// ── Quota por provedor + alertas ──
// captureRapidQuota agora registra a quota de CADA host (nao so a ultima) e
// dispara um alerta quando o uso passa do limiar (padrao 80%). Assim o apagao
// de fim de mes (cota estourada) e avisado ANTES de derrubar o funil.
const rapidQuotaByHost = {};        // host -> { limit, remaining, updatedAt }
const apiQuotaAlerts = [];          // ultimos alertas (ring buffer p/ o admin)
const _quotaAlertedAt = {};         // host -> ts do ultimo alerta (debounce)
const QUOTA_ALERT_PCT = (() => { const v = parseFloat(process.env.INSTA_QUOTA_ALERT_PCT); return Number.isFinite(v) && v > 0 && v < 100 ? v : 80; })();
const QUOTA_ALERT_DEBOUNCE_MS = 6 * 60 * 60 * 1000; // 1 alerta/host a cada 6h
function hostLabel(host) {
    if (host === PRO_SOCIAL_HOST) return 'Pro-Social';
    if (host === STABLE_HOST) return 'Stable';
    if (host === REALTIME_HOST) return 'Real-Time';
    if (host === FLASH_HOST) return 'FlashAPI';
    if (host === INSTA120_HOST) return 'Instagram120';
    if (host === IGDL_HOST) return 'IG-Downloader';
    if (host === SCRAPER2025_HOST) return 'Scraper 2025';
    return host || 'desconhecido';
}
function fireQuotaAlert(host, limit, remaining, usedPct) {
    const now = Date.now();
    if (_quotaAlertedAt[host] && (now - _quotaAlertedAt[host]) < QUOTA_ALERT_DEBOUNCE_MS) return;
    _quotaAlertedAt[host] = now;
    const label = hostLabel(host);
    const alert = { host, label, limit, remaining, usedPct: Math.round(usedPct), at: new Date().toISOString() };
    apiQuotaAlerts.unshift(alert);
    if (apiQuotaAlerts.length > 20) apiQuotaAlerts.pop();
    console.warn(`🚨 QUOTA ALERT · ${label}: ${usedPct.toFixed(1)}% usado (restam ${remaining}/${limit}). Faca upgrade/renove antes do apagao.`);
    // Aviso externo opcional (Discord/Slack/Telegram/webhook proprio).
    const hook = process.env.QUOTA_ALERT_WEBHOOK;
    if (hook) {
        try {
            fetch(hook, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: `🚨 RapidAPI ${label}: ${Math.round(usedPct)}% da cota usada (restam ${remaining}/${limit}). Faça upgrade antes do apagão.`, alert })
            }).catch(() => {});
        } catch (e) { /* ignore */ }
    }
}

// ── Helper: captura quota dos headers padrão do RapidAPI ──
function captureRapidQuota(response, host) {
    try {
        const lim = response.headers.get('x-ratelimit-requests-limit');
        const rem = response.headers.get('x-ratelimit-requests-remaining');
        if (lim != null || rem != null) {
            const limit = lim != null ? parseInt(lim, 10) : (rapidQuotaByHost[host] && rapidQuotaByHost[host].limit) || null;
            const remaining = rem != null ? parseInt(rem, 10) : (rapidQuotaByHost[host] && rapidQuotaByHost[host].remaining) || null;
            const updatedAt = new Date().toISOString();
            rapidQuotaByHost[host] = { limit, remaining, updatedAt };
            // Mantem o campo legado (ultimo host visto) p/ compatibilidade.
            rapidQuota = { limit, remaining, host, updatedAt };
            // Alerta se o uso passou do limiar.
            if (limit && limit > 0 && remaining != null) {
                const usedPct = ((limit - remaining) / limit) * 100;
                if (usedPct >= QUOTA_ALERT_PCT) fireQuotaAlert(host, limit, remaining, usedPct);
            }
        }
    } catch (e) { /* headers ausentes: ignora */ }
}

// Detecta "soft not-found": o provedor respondeu 200 mas SEM dados de perfil
// (ex.: Pro-Social devolve {"status":"ok","message":"User not found"} para
// contas que ele nao consegue raspar no momento, embora existam). Nesses casos
// tratamos como falha e caimos pro provedor de fallback (que usa outro metodo),
// em vez de devolver "perfil nao encontrado" ao usuario.
function isSoftNotFound(operation, json) {
    if (!json || typeof json !== 'object') return true;
    const op = String(operation || '').toLowerCase();
    if (op === 'userinfo_username' || op === 'userinfo') {
        // Um perfil valido sempre traz `user` (ou o shape nativo com pk/username).
        return !(json.user || json.pk || json.username);
    }
    return false;
}

// Tamanho da lista numa resposta de following/followers (cobre os varios
// shapes de provider: {users}, {following}, {followers}, {data:{items}}...).
function extractListLen(json) {
    if (!json || typeof json !== 'object') return 0;
    const arr = json.users || json.following || json.followers ||
        (json.data && (json.data.items || json.data.users || json.data.following || json.data.followers)) ||
        (Array.isArray(json) ? json : []);
    return Array.isArray(arr) ? arr.length : 0;
}

// Tamanho da lista de POSTS/fotos numa resposta (cobre {items}, {posts},
// {data:{items|posts}}). Usado p/ falhar sobre "200 + zero fotos" — o feed de
// ciume depende das FOTOS reais das pessoas que o alvo segue; se o provedor
// primario engasgar e devolver vazio, tentamos os outros antes de aceitar.
function extractPostsLen(json) {
    if (!json || typeof json !== 'object') return 0;
    const arr = json.items || json.posts ||
        (json.data && (json.data.items || json.data.posts)) ||
        (Array.isArray(json) ? json : []);
    return Array.isArray(arr) ? arr.length : 0;
}

// True quando um endpoint de LISTA (following/followers/posts) volta 200 porem
// VAZIO na 1a pagina. O provedor primario as vezes devolve lista vazia +
// pagination_token mesmo com o perfil PUBLICO (ex.: elisabeltramepsi) — sem
// isso o front cai no fallback de "similar users" (perfis que o alvo NAO
// segue) ou fica sem foto. Tratando como "soft", a cadeia tenta os proximos
// provedores antes de aceitar o vazio. So vale na 1a pagina: com cursor,
// vazio pode ser fim/interior legitimo da paginacao daquele provedor.
function isEmptyListResult(operation, json, params = {}) {
    const op = String(operation || '').toLowerCase();
    if (params && (params.pagination_token || params.max_id || params.max_id_str)) return false;
    if (op === 'userfollowing' || op === 'userfollowers' || op === 'similarusers') return extractListLen(json) === 0;
    if (op === 'userposts') return extractPostsLen(json) === 0;
    return false;
}

// Pro-Social (e outros) as vezes respondem 200 com um ENVELOPE DE ERRO no lugar
// dos dados — tipicamente { messages: "...timed out...", info: "Your Client
// (working) ---> Gateway (working) ---> API (took too long...)" }. Isso NAO e
// dado valido: tratamos como falha p/ cair pro proximo provider em QUALQUER
// operacao (perfil, listas, fotos, similares), em vez de servir o envelope.
function isProviderErrorEnvelope(json) {
    if (!json || typeof json !== 'object') return false;
    // Se veio dado util junto, NAO e envelope de erro (evita falso positivo).
    const hasData = !!(json.user || json.users || json.items || json.posts ||
        json.pk || json.username || json.data || json.following || json.followers);
    if (hasData) return false;
    if (typeof json.messages === 'string' && json.messages.trim()) return true;
    if (typeof json.info === 'string' && /gateway|took too long|timed out/i.test(json.info)) return true;
    if (typeof json.error === 'string' && /time.?out|timed out|unavailable|try again|gateway|too long/i.test(json.error)) return true;
    return false;
}

// ── Helper: Proxy request to RapidAPI (com cache + failover) ──
// opts.noCache = true  -> ignora o cache (usado pelo probe de saúde ao vivo).
function instaBarricadeHandle(params) {
    if (params.username) return String(params.username).replace(/^@+/, '');
    const id = params.userid || params.username_or_id;
    if (!id) return '';
    const text = String(id).trim();
    if (/^\d+$/.test(text)) return useridToUsername.get(text) || text;
    return text.replace(/^@+/, '');
}

// falha_total espera a etapa ficar quieta. O navegador repete perfil, seguindo
// e parecidos, e ainda chama /userid e /userinfo no mesmo perfil. Cada uma
// dessas chamadas esgotou barricada e método antigo, mas a próxima pode trazer
// o dado. O aviso sai uma vez, 75s depois da última tentativa, e só se nenhuma
// delas entregou. Sucesso (barricada ou chamada direta) cancela a falha.
const ORIGIN_FAIL_QUIET_MS = 75000;
const ORIGIN_SUCCESS_MS = 2 * 60 * 1000;
const ORIGIN_SLUG = {
    userinfo_username: 'perfil',
    userinfo: 'perfil',
    userid: 'perfil',
    userposts: 'posts',
    userfollowers: 'seguidores',
    userfollowing: 'seguindo',
    similarusers: 'similares',
    usertaggedposts: 'marcacoes'
};
const pendingOriginFailure = new Map();
const originSuccessAt = new Map();
const perfilHandleByIp = new Map();

function originStageKey(operation, params) {
    const slug = ORIGIN_SLUG[operation] || operation;
    const ip = (instaCallStore.getStore() && instaCallStore.getStore().ip) || '';
    let handle = instaBarricadeHandle(params || {});
    if (slug === 'perfil') {
        if (params && params.username) {
            perfilHandleByIp.set(ip, { handle, at: Date.now() });
            if (perfilHandleByIp.size > 4000) perfilHandleByIp.clear();
        } else if (/^\d+$/.test(handle)) {
            const alias = perfilHandleByIp.get(ip);
            if (alias && Date.now() - alias.at < ORIGIN_SUCCESS_MS) handle = alias.handle;
        }
    }
    return ip + '|' + slug + '|' + String(handle || '').toLowerCase();
}

function cancelOriginFailure(key) {
    const pending = pendingOriginFailure.get(key);
    if (!pending) return;
    clearTimeout(pending);
    pendingOriginFailure.delete(key);
}

function originSucceededRecently(key) {
    const at = originSuccessAt.get(key);
    if (!at) return false;
    if (Date.now() - at > ORIGIN_SUCCESS_MS) {
        originSuccessAt.delete(key);
        return false;
    }
    return true;
}

function markOriginSuccess(key) {
    cancelOriginFailure(key);
    originSuccessAt.set(key, Date.now());
    if (originSuccessAt.size > 4000) originSuccessAt.clear();
}

function scheduleOriginFailure(operation, params) {
    const key = originStageKey(operation, params);
    if (originSucceededRecently(key)) return;
    cancelOriginFailure(key);
    const timer = setTimeout(() => {
        pendingOriginFailure.delete(key);
        if (originSucceededRecently(key)) return;
        reportInstaOrigin(operation, 'falha_total');
    }, ORIGIN_FAIL_QUIET_MS);
    if (timer.unref) timer.unref();
    pendingOriginFailure.set(key, timer);
}

function commitInstaOrigin(operation, params, origem, opts) {
    if (opts && opts.skipOrigin) return;
    if (origem === 'falha_total') {
        if (!isInstaBarricadeEnabled() || !instaBarricadeHandle(params || {})) return;
        if (opts && opts.holdFailureOrigin) return;
        scheduleOriginFailure(operation, params);
        return;
    }
    if (origem !== 'barricada' && origem !== 'externo') return;
    markOriginSuccess(originStageKey(operation, params));
    reportInstaOrigin(operation, origem);
    const store = instaCallStore.getStore();
    if (store) store.instaOrigin = origem;
}

function noteOriginAttempt(operation, params) {
    cancelOriginFailure(originStageKey(operation, params));
}

async function proxyToRapidAPI(endpoint, params = {}, opts = {}) {
    const localSkip = !!(instaCallStore.getStore() && instaCallStore.getStore().skipCache);
    const noCache = !!opts.noCache || localSkip;
    const qs = new URLSearchParams(params).toString();
    // operation = nome do endpoint (ex.: 'userinfo_username') p/ o monitor de saúde
    const operation = endpoint.replace(/^\/+|\/+$/g, '') || 'root';
    const cacheKey = operation + '?' + qs;

    // 1) CACHE-FIRST: dedup buscas repetidas do mesmo perfil dentro da TTL.
    if (!noCache) {
        const hit = rapidCache.get(cacheKey);
        if (hit && (Date.now() - hit.ts) < RAPID_CACHE_TTL_MS) {
            rapidCacheStats.hits++;
            rememberUser(hit.json); // perfil do cache tambem alimenta o mapa id->@
            markOriginSuccess(originStageKey(operation, params));
            return hit.json;
        }
    }
    rapidCacheStats.misses++;

    // 1b) CACHE PERSISTENTE (banco): sobrevive a redeploy/scale e e compartilhado
    //     entre instancias. Se a MESMA pessoa (ou outra) re-busca o mesmo @, servimos
    //     do banco sem gastar API. So dados validos entram aqui (empties/erros nao).
    if (!noCache) {
        const dbHit = await dbCacheGet(cacheKey);
        if (dbHit && dbHit.json) {
            rapidCacheStats.dbHits++;
            rapidCache.set(cacheKey, { json: dbHit.json, ts: Date.now() });
            rememberUser(dbHit.json); // cache persistente tambem alimenta o mapa id->@
            markOriginSuccess(originStageKey(operation, params));
            return dbHit.json;
        }
    }

    // 1c) CACHE NEGATIVO: @ que o fallback ja confirmou NAO existir (typo). Evita
    //     remartelar a API com o mesmo @ errado. So vale p/ perfil; empties
    //     intermitentes NUNCA entram aqui (senao perfil real que blipou ficaria
    //     preso em "nao encontrado").
    if (!noCache) {
        const negTs = negativeCache.get(cacheKey);
        if (negTs && (Date.now() - negTs) < NEG_CACHE_TTL_MS) {
            rapidCacheStats.negHits++;
            markOriginSuccess(originStageKey(operation, params));
            return Object.assign({}, NOT_FOUND_ENVELOPE); // copia: evita mutacao por sanitizers
        }
        if (negTs) negativeCache.delete(cacheKey);
    }

    // 1d) COALESCENCIA: se uma busca IDENTICA ja esta em voo, aguarda ELA em vez
    //     de disparar outra chamada de API (corta consumo em rajadas/concorrencia).
    if (!noCache && inflightRequests.has(cacheKey)) {
        rapidCacheStats.coalesced++;
        return inflightRequests.get(cacheKey);
    }

    // A partir daqui, a busca cara (cadeia de providers) roda dentro de uma Promise
    // compartilhada, registrada em inflightRequests para outras buscas identicas.
    const _run = (async () => {
    const barricadeApplicable = isInstaBarricadeEnabled() && !!instaBarricadeHandle(params);
    noteOriginAttempt(operation, params);
    const barricadeHit = await fetchInstaBarricade(operation, instaBarricadeHandle(params), {
        pagination_token: params.pagination_token || params.max_id || ''
    });
    // falha_total só entra na fila quando a barricada foi tentada e o método
    // antigo também não entregou. holdFailureOrigin segura esse aviso para a
    // rota terminar o último recurso (Real-Time direta em seguindo e parecidos).
    // A fila ainda espera as outras tentativas do navegador antes de avisar.
    const reportStageOrigin = (origem) => {
        if (origem === 'falha_total' && !barricadeApplicable) return;
        commitInstaOrigin(operation, params, origem, opts);
    };
    if (barricadeHit) {
        reportStageOrigin('barricada');
        if (barricadeHit.notFound) return Object.assign({}, NOT_FOUND_ENVELOPE);
        const json = barricadeHit.json;
        rememberUser(json);
        logApiCall({ provider: 'barricada', operation, ok: true, statusCode: 200, durationMs: barricadeHit.durationMs || 0 });
        if (!noCache) {
            rapidCache.set(cacheKey, { json, ts: Date.now() });
            if (rapidCache.size > RAPID_CACHE_MAX) {
                const oldest = rapidCache.keys().next().value;
                rapidCache.delete(oldest);
            }
            dbCacheSet(cacheKey, operation, json);
        }
        return json;
    }

    // Uma tentativa contra um provider (host+key).
    const attempt = async (host, key) => {
        const url = `https://${host}${endpoint}${qs ? '?' + qs : ''}`;
        const startedAt = Date.now();
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': host },
            timeout: 30000
        });
        captureRapidQuota(response, host);
        if (!response.ok) {
            const text = await response.text();
            const err = new Error(`RapidAPI error: ${response.status} - ${text.substring(0, 200)}`);
            err.statusCode = response.status;
            err.durationMs = Date.now() - startedAt;
            throw err;
        }
        const json = await response.json();
        return { json, statusCode: response.status, durationMs: Date.now() - startedAt };
    };

    // Providers disponiveis por "kind" (so os que tem chave configurada).
    const availByKind = {};
    const primaryKey = getRapidAPIKey();
    if (primaryKey) availByKind.prosocial = { kind: 'prosocial', host: PRO_SOCIAL_HOST, key: primaryKey, tag: 'pro_social' };
    if (fallbackActive()) availByKind.stable = { kind: 'stable', key: getRapidAPIFallbackKey(), tag: 'stable_fallback' };
    if (realtimeActive()) availByKind.realtime = { kind: 'realtime', key: getRealtimeKey(), tag: 'realtime_fallback2' };
    if (flashActive()) availByKind.flash = { kind: 'flash', key: getFlashKey(), tag: 'flash_fallback3' };
    if (insta120Active()) availByKind.insta120 = { kind: 'insta120', host: INSTA120_HOST, key: getInsta120Key(), tag: 'insta120_fallback4' };
    if (igdlActive()) availByKind.igdl = { kind: 'igdl', host: IGDL_HOST, key: getIgdlKey(), tag: 'igdl_fallback5' };
    if (scraper2025Active()) availByKind.scraper2025 = { kind: 'scraper2025', host: SCRAPER2025_HOST, key: getScraper2025Key(), tag: 'scraper2025_fallback6' };
    // Kill-switch: remove providers desligados por env (quota estourada/cancelada).
    for (const k of PROVIDER_DISABLED) delete availByKind[k];
    // Ordena pela preferencia (INSTA_PROVIDER_ORDER); o que sobrar entra no fim.
    const providers = [];
    for (const k of PROVIDER_ORDER) { if (availByKind[k]) { providers.push(availByKind[k]); delete availByKind[k]; } }
    for (const k of Object.keys(availByKind)) providers.push(availByKind[k]);
    if (providers.length === 0) {
        reportStageOrigin('falha_total');
        throw new Error('RAPIDAPI_KEY not configured');
    }

    // Operacoes de PERFIL sao criticas p/ conversao e os provedores as vezes
    // devolvem vazio de forma INTERMITENTE (funcionam num request e falham no
    // seguinte, mesmo a conta existindo — ex.: gaby). Nesses casos tentamos a
    // cadeia de providers algumas vezes com um pequeno intervalo antes de
    // aceitar o vazio. Typos genuinos custam esse retry (raro); perfis reais
    // passam a resolver de forma confiavel.
    const isUserInfoOp = (operation === 'userinfo_username' || operation === 'userinfo');
    // Seguidores/seguindo (avatares dos contatos/stories) também são críticos:
    // a Stable às vezes responde "try again later" e precisa de retry/failover.
    const isFollowOp = (operation === 'userfollowing' || operation === 'userfollowers');
    const isCriticalOp = isUserInfoOp || isFollowOp;
    const maxRounds = isCriticalOp ? 3 : 1;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    let lastErr = null;
    let softJson = null; // ultimo 200-vazio, devolvido se tudo falhar
    let definitiveNotFound = false; // fallback afirmou "conta nao existe" -> typo, nao re-tenta
    // Circuit breaker: tenta so os providers com breaker FECHADO. Se todos
    // estiverem abertos, cai no "ultimo recurso" (tenta todos, ignorando o breaker).
    let effProviders = providers.filter(p => !breakerOpen(p.tag));
    const allOpen = effProviders.length === 0;
    if (allOpen) effProviders = providers.slice();
    // BLINDAGEM (FUNIL NUNCA PARA): o lookup de PERFIL é a entrada do funil. Se o
    // primário responde vazio e o breaker do provedor saudável está ABERTO, a
    // cadeia ficava presa no vazio e nunca chegava no que funciona. Para essa op
    // crítica, tentamos TODOS os provedores na ordem, ignorando o breaker —
    // confiabilidade acima de eficiência (um hop morto a mais é barato; funil
    // parado não é).
    if (isCriticalOp) effProviders = providers.slice();
    let budgetHit = false;
    for (let round = 1; round <= maxRounds && !budgetHit; round++) {
        for (let i = 0; i < effProviders.length; i++) {
            const p = effProviders[i];
            // Pode ter aberto DURANTE este request (rodada/provider anterior) — pula.
            // No modo "ultimo recurso" (allOpen) tentamos mesmo assim, p/ recuperar.
            if (!allOpen && !isCriticalOp && breakerOpen(p.tag)) continue;
            if (!consumeRapid('insta')) { budgetHit = true; break; }
            const startedAt = Date.now();
            try {
                let json, statusCode = 200;
                if (p.kind === 'stable') {
                    // Adaptador: traduz endpoint/params e normaliza a resposta.
                    json = await fetchViaStable(operation, params, p.key);
                } else if (p.kind === 'realtime') {
                    json = await fetchViaRealtime(operation, params, p.key);
                } else if (p.kind === 'flash') {
                    json = await fetchViaFlash(operation, params, p.key);
                } else if (p.kind === 'insta120') {
                    json = await fetchViaInsta120(operation, params, p.key);
                } else if (p.kind === 'igdl') {
                    json = await fetchViaIgdl(operation, params, p.key);
                } else if (p.kind === 'scraper2025') {
                    json = await fetchViaScraper2025(operation, params, p.key);
                } else {
                    const r = await attempt(p.host, p.key);
                    json = r.json; statusCode = r.statusCode;
                    rememberUser(json); // aprende userid->username p/ o fallback resolver depois
                }
                // Soft not-found (200 sem perfil) OU lista vazia na 1a pagina
                // (following/followers): guarda e tenta o proximo provider; se
                // for o ultimo, devolve o vazio guardado.
                if (isSoftNotFound(operation, json) || isEmptyListResult(operation, json, params) || isProviderErrorEnvelope(json)) {
                    softJson = json;
                    lastErr = new Error(`${p.tag}: soft not-found / lista vazia / envelope de erro (200)`);
                    logApiCall({ provider: p.tag, operation, ok: false, statusCode, durationMs: Date.now() - startedAt, error: 'soft not-found/empty-list/error-envelope' });
                    continue;
                }
                logApiCall({ provider: p.tag, operation, ok: true, statusCode, durationMs: Date.now() - startedAt });
                reportStageOrigin('externo');
                breakerReset(p.tag); // sucesso: fecha o breaker (se estava aberto)
                if (!noCache) {
                    rapidCache.set(cacheKey, { json, ts: Date.now() });
                    if (rapidCache.size > RAPID_CACHE_MAX) {
                        const oldest = rapidCache.keys().next().value;
                        rapidCache.delete(oldest);
                    }
                    // Write-through no cache persistente (fire-and-forget).
                    dbCacheSet(cacheKey, operation, json);
                }
                return json;
            } catch (err) {
                // "skip": provider nao consegue servir esta op (id sem @ mapeado ou
                // op inexistente). Nao e falha de API — nao registra erro e vai pro
                // proximo provider (mantem metricas honestas; sem inflar erros).
                if (err.skipProvider) continue;
                lastErr = err;
                logApiCall({ provider: p.tag, operation, ok: false, statusCode: err.statusCode || null, durationMs: Date.now() - startedAt, error: err.message });
                // Fallback afirmando "conta nao existe" = definitivo (typo). Nao
                // adianta re-tentar; evita segurar o lead ~18s num @ errado.
                if (p.kind === 'stable' && isNotFoundError(err.message)) {
                    definitiveNotFound = true;
                    // Typo confirmado: cacheia negativo (curto) so p/ perfil.
                    if (!noCache && isUserInfoOp) {
                        if (negativeCache.size > 5000) negativeCache.clear();
                        negativeCache.set(cacheKey, Date.now());
                    }
                }
                const code = err.statusCode || 0;
                // Erro DURO (bloqueio/cota) -> abre o breaker: paramos de bater nele
                // nas proximas buscas ate o cooldown expirar (self-healing).
                if (code === 401 || code === 403 || code === 429) breakerTrip(p.tag, 'HTTP ' + code);
                // Só cai pro próximo provider em bloqueio/limite/erro de servidor/rede.
                // Se o fallback ja confirmou "nao existe" (typo), para JA: nao adianta
                // tentar os outros e mascarar o not-found com um erro (500). Tambem
                // poupa 2 chamadas de API por @ errado.
                const canFailover = !definitiveNotFound && (i < effProviders.length - 1) &&
                    (code === 401 || code === 403 || code === 429 || code >= 500 || code === 0);
                if (!canFailover) break;
            }
        }
        // Conta inexistente confirmada pelo fallback: para de re-tentar.
        if (definitiveNotFound || budgetHit) break;
        // Fim da rodada: se e op critica (perfil/seguidores) e ainda deu vazio/erro,
        // espera e re-tenta.
        if (isCriticalOp && round < maxRounds) await sleep(500 * round);
    }

    // Conta inexistente confirmada pelo método antigo: a etapa tem resposta.
    // Orçamento estourado, lista vazia ou erro de todos os provedores: os dois
    // métodos falharam.
    if (definitiveNotFound) {
        reportStageOrigin('externo');
        return Object.assign({}, NOT_FOUND_ENVELOPE);
    }
    if (budgetHit) {
        reportStageOrigin('falha_total');
        return Object.assign({}, NOT_FOUND_ENVELOPE);
    }

    // 2) ANTI-APAGÃO: serve o último snapshot em cache mesmo EXPIRADO, se houver
    //    (e desde que NAO seja um vazio — preferimos um perfil real antigo).
    if (!noCache) {
        const stale = rapidCache.get(cacheKey);
        if (stale && !isSoftNotFound(operation, stale.json)) {
            rapidCacheStats.staleServed++;
            rememberUser(stale.json); // stale tambem alimenta o mapa id->@
            markOriginSuccess(originStageKey(operation, params));
            return stale.json;
        }
        // Sem stale em memoria (ex.: apos redeploy): tenta o cache PERSISTENTE mesmo
        // expirado. Isso mantem o funil de pe quando TODAS as APIs caem (cota/limite).
        const staleDb = await dbCacheGet(cacheKey, { allowStale: true });
        if (staleDb && staleDb.json && !isSoftNotFound(operation, staleDb.json)) {
            rapidCacheStats.dbStale++;
            rapidCacheStats.staleServed++;
            rememberUser(staleDb.json); // stale do banco tambem alimenta o mapa id->@
            markOriginSuccess(originStageKey(operation, params));
            return staleDb.json;
        }
    }
    // Vazio intermitente sem cache bom: devolve o 200-vazio (o front trata como
    // "nao encontrado") em vez de estourar 500.
    if (softJson) {
        reportStageOrigin('falha_total');
        return softJson;
    }
    reportStageOrigin('falha_total');
    throw lastErr || new Error('RapidAPI request failed');
    })();

    // Registra a Promise em voo (so p/ buscas cacheaveis) e garante a limpeza no
    // fim — sucesso OU erro — pra nunca vazar entradas nem prender buscas futuras.
    if (!noCache) inflightRequests.set(cacheKey, _run);
    try {
        return await _run;
    } finally {
        if (!noCache) inflightRequests.delete(cacheKey);
    }
}

// ── Get client IP ──
function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        return forwarded.split(',')[0].trim();
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress;
}

// ══════════════════════════════════════════════════════════════
// API ENDPOINTS
// ══════════════════════════════════════════════════════════════

// Normaliza @: remove @, espacos e coloca em MINUSCULO. Usernames do IG sao
// sempre minusculos; sem isso "NASA" ou "Cristiano" (lead digitando com
// maiuscula) caem em "perfil nao encontrado" e viram venda perdida.
function normUsername(v) {
    return String(v || '').replace(/^@+/, '').trim().toLowerCase();
}
// username_or_id: minusculo se for @, intacto se for id numerico.
function normUserOrId(v) {
    const s = String(v || '').trim();
    return /^\d+$/.test(s) ? s : normUsername(s);
}
// Distingue "a conta nao existe" (permanente -> not-found limpo) de falha
// transitoria do provedor (fora do ar/limite -> 500 de verdade, retentavel).
function isNotFoundError(msg) {
    const m = String(msg || '').toLowerCase();
    return m.indexOf('does not exist') > -1 ||
           m.indexOf('user not found') > -1 ||
           m.indexOf('invalid or missing username') > -1 ||
           m.indexOf('profile not found') > -1;
}
// Resposta padronizada de "usuario nao encontrado" (200, mesmo shape do
// provedor primario) para o front tratar de forma consistente, sem 500.
function sendNotFound(res) {
    return res.json({ status: 'ok', message: 'User not found' });
}
// Distingue "provedores sobrecarregados/limite" (transitorio -> retry) de erro
// real. Quando TODAS as APIs estao em rate limit (ex.: cota estourada) e nao ha
// cache, devolvemos 503 { error:'providers_busy', retry:true } em vez de um 500
// cru — assim o front mostra "tente novamente" em vez de girar pra sempre.
function isBusyError(msg) {
    const m = String(msg || '').toLowerCase();
    return m.indexOf('429') > -1 ||
           m.indexOf('rate limit') > -1 ||
           m.indexOf('too many requests') > -1 ||
           m.indexOf('quota') > -1 ||
           m.indexOf('timed out') > -1 || m.indexOf('timeout') > -1 ||
           m.indexOf('gateway') > -1 ||
           m.indexOf('503') > -1 || m.indexOf('502') > -1;
}
function sendBusy(res) {
    return res.status(503).json({ error: 'providers_busy', retry: true, message: 'Service busy, please try again in a moment.' });
}

function instagramHandle(raw) {
    return String(raw || '').replace(/^@+/, '').trim();
}

/**
 * GET /api/insta/userid
 * Get Instagram user ID from username
 */
router.get('/userid', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username } = req.query;
    if (!username) {
        return res.status(400).json({ error: 'Username required' });
    }
    if (/\s/.test(instagramHandle(username))) {
        return res.status(400).json({ error: 'name_not_username' });
    }

    try {
        const data = await proxyToRapidAPI('/userid/', { username: normUsername(username) });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userid error:', error.message);
        if (isNotFoundError(error.message)) return sendNotFound(res);
        res.status(500).json({ error: error.message });
    }
});


/**
 * Pro Social API sometimes returns a rate-limit/throttle message stuffed into
 * data fields like full_name, public_email, biography. This sanitizes the
 * response by replacing those values with empty strings so the front-end does
 * not display "Access delayed. Only the owner of the page..." as if it were
 * the user's actual name.
 */
const RATE_LIMIT_MESSAGES = [
    'Access delayed. Only the owner of the page can access this information',
    'Acceso retrasado. Solo el propietario',
    'Access denied',
    'Rate limit exceeded'
];

function sanitizeRateLimitFields(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    
    if (Array.isArray(obj)) {
        return obj.map(sanitizeRateLimitFields);
    }
    
    const cleaned = {};
    for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string') {
            const isRateLimitMsg = RATE_LIMIT_MESSAGES.some(msg => value.startsWith(msg));
            cleaned[key] = isRateLimitMsg ? '' : value;
        } else if (value && typeof value === 'object') {
            cleaned[key] = sanitizeRateLimitFields(value);
        } else {
            cleaned[key] = value;
        }
    }
    return cleaned;
}

/**
 * Garante que a resposta de userinfo / userinfo-username tenha SEMPRE a chave
 * `.user` com o objeto do usuario, independente de qual das 4 APIs respondeu.
 *
 * O Pro-Social (primario) passou a devolver "flat" (campos do usuario direto no
 * topo, SEM `.user`), enquanto os adaptadores de fallback (Stable/Realtime/
 * Flash) embrulham em `.user`. Como o cliente lia `json.user`, todo perfil
 * servido pelo Pro-Social caia em "Profile not found" — de forma intermitente,
 * conforme qual provedor atendia. Aqui normalizamos no servidor para devolver
 * flat + `.user` ao mesmo tempo, de modo que QUALQUER cliente (inclusive JS
 * antigo em cache) consiga ler o perfil, com qualquer um dos 4 provedores.
 */
function normalizeUserEnvelope(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
    const wrapped = data.user;
    if (wrapped && typeof wrapped === 'object' && (wrapped.pk || wrapped.id || wrapped.username)) {
        return data; // ja embrulhado (adaptadores de fallback)
    }
    if (data.pk || data.id || data.username) {
        return Object.assign({}, data, { user: data }); // shape flat (Pro-Social)
    }
    const nested = data.data;
    if (nested && typeof nested === 'object' && (nested.pk || nested.id || nested.username)) {
        return Object.assign({}, data, { user: nested }); // aninhado em .data
    }
    return data;
}

/**
 * GET /api/insta/userinfo
 * Get Instagram user info by user ID
 */
router.get('/userinfo', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userinfo/', { userid });
        res.json(normalizeUserEnvelope(sanitizeRateLimitFields(data)));
    } catch (error) {
        console.error('Insta userinfo error:', error.message);
        if (isNotFoundError(error.message)) return sendNotFound(res);
        if (isBusyError(error.message)) return sendBusy(res);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userinfo-username
 * Get Instagram user info by username (with optional safe_url)
 */
router.get('/userinfo-username', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username, safe_url } = req.query;
    if (!username) {
        return res.status(400).json({ error: 'Username required' });
    }
    if (/\s/.test(instagramHandle(username))) {
        return res.status(400).json({ error: 'name_not_username' });
    }

    try {
        const params = { username: normUsername(username) };
        if (safe_url === 'true') params.safe_url = 'true';
        
        const data = await proxyToRapidAPI('/userinfo_username/', params);
        res.json(normalizeUserEnvelope(sanitizeRateLimitFields(data)));
    } catch (error) {
        console.error('Insta userinfo-username error:', error.message);
        if (isNotFoundError(error.message)) return sendNotFound(res);
        if (isBusyError(error.message)) return sendBusy(res);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userposts
 * Get user posts by user ID
 */
// Desembrulha posts no formato GraphQL (items[].node.* / posts[].node.*) para o
// shape nativo (campos no topo) que o funil lê. Idempotente e cobre respostas do
// CACHE (que podem ter sido gravadas embrulhadas antes do fix no adaptador).
function unwrapPostNodes(data) {
    try {
        if (!data || typeof data !== 'object') return data;
        const unwrap = (arr) => Array.isArray(arr) ? arr.map((p) => (p && p.node) ? p.node : p) : arr;
        if (Array.isArray(data.items)) data.items = unwrap(data.items);
        if (Array.isArray(data.posts)) data.posts = unwrap(data.posts);
    } catch (e) {}
    return data;
}

router.get('/userposts', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userposts/', params);
        res.json(sanitizeRateLimitFields(unwrapPostNodes(data)));
    } catch (error) {
        console.error('Insta userposts error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userfollowers
 * Get user followers by username or ID
 */
router.get('/userfollowers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username_or_id, max_id, pagination_token } = req.query;
    if (!username_or_id) {
        return res.status(400).json({ error: 'Username or ID required' });
    }

    try {
        const params = { username_or_id: normUserOrId(username_or_id) };
        if (max_id) params.max_id = max_id;
        if (pagination_token) params.pagination_token = pagination_token;
        
        const data = await proxyToRapidAPI('/userfollowers/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userfollowers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userfollowing
 * Uma página. A barricada Stable entra até 3 vezes. Se as três não trouxerem
 * gente, a cadeia RapidAPI roda. Se essa cadeia estourar ou vier vazia, uma
 * página da Real-Time antiga ainda é tentada.
 */
router.get('/userfollowing', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { username_or_id, max_id, pagination_token } = req.query;
    if (!username_or_id) {
        return res.status(400).json({ error: 'Username or ID required' });
    }

    try {
        const params = { username_or_id: normUserOrId(username_or_id) };
        if (max_id) params.max_id = max_id;
        if (pagination_token) params.pagination_token = pagination_token;

        let data = null;
        let chainError = null;
        let filledByOld = false;
        try {
            data = await proxyToRapidAPI('/userfollowing/', params, { holdFailureOrigin: true });
        } catch (error) {
            chainError = error;
        }
        const firstPage = !params.max_id && !params.pagination_token;
        if ((chainError || firstPage) && extractListLen(data) === 0 && getRealtimeKey() && !PROVIDER_DISABLED.has('realtime')) {
            try {
                const r = await fetchViaRealtime('userfollowing', params, getRealtimeKey());
                if (extractListLen(r) > 0) { data = r; filledByOld = true; }
            } catch (e) { /* método antigo também falhou */ }
        }
        const stage = instaCallStore.getStore();
        if (!(stage && stage.instaOrigin)) {
            if (filledByOld) commitInstaOrigin('userfollowing', params, 'externo');
            else if (extractListLen(data) === 0 && isInstaBarricadeEnabled()) commitInstaOrigin('userfollowing', params, 'falha_total');
        }
        if (!data) {
            const error = chainError || new Error('Following indisponível');
            console.error('Insta userfollowing error:', error.message);
            return res.status(500).json({ error: error.message });
        }
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userfollowing error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userstories
 * Get user stories (if public or available)
 */
router.get('/userstories', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userstories/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userstories error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userreels
 * Get user reels
 */
router.get('/userreels', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/userreels/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userreels error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/userhighlights
 * Get user highlights (story highlights)
 */
router.get('/userhighlights', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userhighlights/', { userid });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta userhighlights error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/highlightdetail
 * Get highlight detail (stories inside a highlight)
 */
router.get('/highlightdetail', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { highlight_id } = req.query;
    if (!highlight_id) {
        return res.status(400).json({ error: 'Highlight ID required' });
    }

    try {
        const data = await proxyToRapidAPI('/userhighlightdetail/', { highlight_id });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta highlightdetail error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/usertagged
 * Get posts where user is tagged
 */
router.get('/usertagged', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid, max_id } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        const params = { userid };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/usertaggedposts/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta usertagged error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/similarusers
 * Get similar users (suggestions based on profile)
 */
router.get('/similarusers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { userid } = req.query;
    if (!userid) {
        return res.status(400).json({ error: 'User ID required' });
    }

    try {
        // A barricada instagram-stable/similares entra até 3 vezes. Se as três
        // vierem vazias ou falharem, o proxy percorre a cadeia RapidAPI. A
        // Real-Time direta só entra se essa cadeia estourar ou devolver lista vazia.
        let users = [];
        let filledByOld = false;
        try {
            const c = await proxyToRapidAPI('/similarusers/', { userid }, { holdFailureOrigin: true });
            const nested = c && c.data && typeof c.data === 'object' && !Array.isArray(c.data) ? c.data : null;
            const cu = (c && (
                c.users ||
                (Array.isArray(c.data) ? c.data : null) ||
                c.items ||
                (nested && (nested.users || nested.items))
            )) || [];
            if (Array.isArray(cu)) users = cu;
        } catch (e) { /* barricada e cadeia falharam */ }
        if (!users.length && getRealtimeKey() && !PROVIDER_DISABLED.has('realtime')) {
            try {
                const ident = (/^\d+$/.test(String(userid)) && useridToUsername.get(String(userid))) || userid;
                const r = await fetchViaRealtime('similarusers', { username_or_id: ident }, getRealtimeKey());
                if (r && Array.isArray(r.users) && r.users.length) { users = r.users; filledByOld = true; }
            } catch (e) { /* método antigo também falhou */ }
        }
        const stage = instaCallStore.getStore();
        if (!(stage && stage.instaOrigin)) {
            if (filledByOld) commitInstaOrigin('similarusers', { userid }, 'externo');
            else if (!users.length && isInstaBarricadeEnabled()) commitInstaOrigin('similarusers', { userid }, 'falha_total');
        }
        res.json(sanitizeRateLimitFields({ users }));
    } catch (error) {
        console.error('Insta similarusers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/search
 * Search for users
 */
router.get('/search', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { query } = req.query;
    if (!query) {
        return res.status(400).json({ error: 'Search query required' });
    }

    try {
        const data = await proxyToRapidAPI('/search/', { query });
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta search error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postinfo
 * Get post/media details by shortcode or ID
 */
router.get('/postinfo', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { shortcode, media_id } = req.query;
    if (!shortcode && !media_id) {
        return res.status(400).json({ error: 'Shortcode or media_id required' });
    }

    try {
        const params = shortcode ? { shortcode } : { media_id };
        const data = await proxyToRapidAPI('/postinfo/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postinfo error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postcomments
 * Get comments on a post
 */
router.get('/postcomments', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { media_id, max_id } = req.query;
    if (!media_id) {
        return res.status(400).json({ error: 'Media ID required' });
    }

    try {
        const params = { media_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/postcomments/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postcomments error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/postlikers
 * Get users who liked a post
 */
router.get('/postlikers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) {
        return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    const { media_id, max_id } = req.query;
    if (!media_id) {
        return res.status(400).json({ error: 'Media ID required' });
    }

    try {
        const params = { media_id };
        if (max_id) params.max_id = max_id;
        
        const data = await proxyToRapidAPI('/postlikers/', params);
        res.json(sanitizeRateLimitFields(data));
    } catch (error) {
        console.error('Insta postlikers error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/engagers?userid=<id>
 * Pessoas REAIS conectadas ao alvo = quem COMENTA as fotos dele. Muitas são do
 * gênero oposto que o "following" recente (25 últimos) não traz. É ADITIVO e
 * best-effort: alvo privado / sem posts / sem comentários -> volta vazio e o
 * funil segue como antes (following + acervo). Nunca quebra o funil.
 */
const engagersCache = new Map(); // userid -> { t, users }
const ENGAGERS_TTL = 12 * 60 * 60 * 1000;
const ENGAGERS_MAX_POSTS = parseInt(process.env.INSTA_ENGAGERS_POSTS || '6', 10);
const ENGAGERS_MAX_USERS = parseInt(process.env.INSTA_ENGAGERS_MAX || '80', 10);

router.get('/engagers', async (req, res) => {
    const ip = getClientIP(req);
    if (checkRateLimit(ip)) return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    const { userid } = req.query;
    if (!userid) return res.status(400).json({ error: 'User ID required' });
    try {
        const cached = engagersCache.get(String(userid));
        if (cached && (Date.now() - cached.t) < ENGAGERS_TTL) {
            return res.json({ users: cached.users, cached: true });
        }
        // Comentários só existem no adaptador realtime (único que suporta).
        if (!getRealtimeKey()) return res.json({ users: [] });

        // 1) Posts do alvo (privado/sem posts -> vazio).
        let posts = null;
        try { posts = await proxyToRapidAPI('/userposts/', { userid }); } catch (e) { posts = null; }
        const items = (posts && (posts.items || posts.posts)) || [];
        const codes = items
            .map(function (it) { const n = (it && it.node) ? it.node : it; return n && n.code; })
            .filter(Boolean).slice(0, ENGAGERS_MAX_POSTS);
        if (!codes.length) { engagersCache.set(String(userid), { t: Date.now(), users: [] }); return res.json({ users: [] }); }

        // 2) Comentaristas de cada post (em paralelo p/ não travar a análise).
        const key = getRealtimeKey();
        const batches = await Promise.all(codes.map(function (code) {
            return fetchViaRealtime('postcomments', { code }, key).catch(function () { return null; });
        }));
        const seen = Object.create(null), users = [];
        seen[String(userid).toLowerCase()] = 1; // nunca inclui o próprio alvo
        batches.forEach(function (r) {
            (r && r.users || []).forEach(function (u) {
                if (users.length >= ENGAGERS_MAX_USERS) return;
                const k = String((u && (u.pk || u.username)) || '').toLowerCase();
                if (k && !seen[k] && u && u.profile_pic_url) { seen[k] = 1; users.push(u); }
            });
        });
        engagersCache.set(String(userid), { t: Date.now(), users });
        res.json({ users });
    } catch (error) {
        console.error('Insta engagers error:', error.message);
        res.json({ users: [] }); // best-effort: nunca quebra o funil
    }
});

/**
 * GET /api/insta/proxy-img?url=<rawIgUrl>[&w=<size>]
 *
 * Proxy de imagem BLINDADO servido do NOSSO dominio. Busca a foto uma unica vez
 * (via weserv -> wsrv -> CDN direto) e a guarda em CACHE DE DISCO; as proximas
 * requisicoes sao servidas do cache, sem tocar em proxy externo. Isso remove o
 * ponto unico de falha do weserv (que limita por IP do visitante) e faz a foto
 * sobreviver a apagoes de proxy depois de cacheada.
 *
 * Em falha TOTAL retorna 502 (nao uma imagem) de proposito, para que o onerror
 * do cliente dispare e ele tente as fontes de fallback (weserv/URL crua/wsrv).
 */

// Cache em disco (efemero por deploy — reconstroi sozinho). TTL de 7 dias.
const IMG_CACHE_DIR = path.join(os.tmpdir(), 'ig-img-cache');
try { fs.mkdirSync(IMG_CACHE_DIR, { recursive: true }); } catch (e) {}
const IMG_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ORCAMENTO DE DISCO + VARREDURA. O TTL acima sozinho NAO limpa nada: ele so era
// conferido na LEITURA (readImgCache) e o arquivo vencido ficava no disco pra
// sempre. Sem varredura nem teto, cada foto proxiada (x cada tamanho `w=`, x2
// arquivos: bytes + .t) acumulava ate o /tmp estourar o limite de 2GB da Render,
// que entao EVICTA a instancia ("Size of temporary storage volume /tmp exceeded
// the limit of 2GB" — 15/09 20:08 BRT, ~41s fora do ar, e repetiria a cada
// enchimento). A varredura apaga o vencido e, se ainda passar do teto, apaga o
// mais antigo primeiro (LRU por mtime) ate voltar a 80% do teto. Roda no boot e
// a cada IMG_CACHE_SWEEP_MIN. Async e best-effort: nunca derruba o processo.
const IMG_CACHE_MAX_BYTES = Math.max(50, Number(process.env.IMG_CACHE_MAX_MB) || 700) * 1024 * 1024;
const IMG_CACHE_SWEEP_MS = Math.max(5, Number(process.env.IMG_CACHE_SWEEP_MIN) || 30) * 60 * 1000;
let imgSweepRunning = false;

async function sweepImgCache() {
    if (imgSweepRunning) return;
    imgSweepRunning = true;
    const t0 = Date.now();
    let removed = 0;
    let total = 0;
    try {
        const names = await fs.promises.readdir(IMG_CACHE_DIR);
        const now = Date.now();
        const live = [];
        for (const name of names) {
            const p = path.join(IMG_CACHE_DIR, name);
            let st;
            try { st = await fs.promises.stat(p); } catch (e) { continue; }
            if (!st.isFile()) continue;
            if (now - st.mtimeMs > IMG_CACHE_TTL_MS) {
                try { await fs.promises.unlink(p); removed++; } catch (e) {}
                continue;
            }
            live.push({ p, size: st.size, mtime: st.mtimeMs });
            total += st.size;
        }
        if (total > IMG_CACHE_MAX_BYTES) {
            live.sort((a, b) => a.mtime - b.mtime); // mais antigo primeiro
            const target = Math.floor(IMG_CACHE_MAX_BYTES * 0.8);
            for (const e of live) {
                if (total <= target) break;
                try { await fs.promises.unlink(e.p); total -= e.size; removed++; } catch (e2) {}
            }
        }
        if (removed > 0) {
            console.log(`🧹 ig-img-cache: removidos ${removed} arquivo(s), restam ${(total / 1048576).toFixed(0)}MB (teto ${(IMG_CACHE_MAX_BYTES / 1048576).toFixed(0)}MB) em ${Date.now() - t0}ms`);
        }
    } catch (e) {
        // diretorio ausente / falha transitoria: ignora, tenta no proximo ciclo
    } finally {
        imgSweepRunning = false;
    }
}
setTimeout(() => { sweepImgCache(); }, 30 * 1000);
const imgSweepTimer = setInterval(sweepImgCache, IMG_CACHE_SWEEP_MS);
if (imgSweepTimer.unref) imgSweepTimer.unref();

const IMG_BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.instagram.com/'
};

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

// Trava anti-SSRF: so imagens do CDN do Instagram/Facebook.
function isAllowedImgHost(u) {
    try {
        const h = new URL(u).hostname.toLowerCase();
        return /(^|\.)cdninstagram\.com$/.test(h) ||
               /(^|\.)fbcdn\.net$/.test(h) ||
               /(^|\.)instagram\.com$/.test(h);
    } catch (e) { return false; }
}

function imgCacheKey(url, size) {
    return crypto.createHash('sha1').update((size || '') + '|' + url).digest('hex');
}

function readImgCache(url, size) {
    try {
        const base = path.join(IMG_CACHE_DIR, imgCacheKey(url, size));
        const st = fs.statSync(base);
        if (Date.now() - st.mtimeMs > IMG_CACHE_TTL_MS) return null;
        const buf = fs.readFileSync(base);
        if (!buf || buf.length < 100) return null;
        let type = 'image/jpeg';
        try { type = fs.readFileSync(base + '.t', 'utf8') || type; } catch (e) {}
        return { buf, type };
    } catch (e) { return null; }
}

function writeImgCache(url, size, buf, type) {
    try {
        const base = path.join(IMG_CACHE_DIR, imgCacheKey(url, size));
        fs.writeFileSync(base, buf);
        fs.writeFileSync(base + '.t', type || 'image/jpeg');
    } catch (e) {}
}

// Tenta varias fontes ate obter os BYTES da imagem. Retorna {buf,type} ou null.
async function fetchImageBuffer(url, size) {
    const cleanUrl = url.replace(/^https?:\/\//, '');
    const sizeParams = size ? `&w=${size}&h=${size}&fit=cover&q=82` : '';
    const attempts = [
        `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}${sizeParams}`,
        `https://wsrv.nl/?url=${encodeURIComponent(cleanUrl)}${sizeParams}`,
        url // CDN direto (funciona quando nosso IP nao esta bloqueado)
    ];
    for (const a of attempts) {
        try {
            const r = await fetchWithTimeout(a, { headers: IMG_BROWSER_HEADERS }, 8000);
            if (!r.ok) continue;
            const type = r.headers.get('content-type') || 'image/jpeg';
            if (type.indexOf('image') === -1) continue; // proxy devolveu erro/html
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.length < 100) continue;             // vazio/1x1 -> tenta a proxima
            return { buf, type };
        } catch (e) { /* tenta a proxima fonte */ }
    }
    return null;
}

router.get('/proxy-img', async (req, res) => {
    const url = req.query.url;
    const size = /^\d{2,4}$/.test(req.query.w || '') ? String(req.query.w) : '';
    if (!url) return res.status(400).send('URL required');

    // CORS liberado (necessario p/ leitura via canvas no face-api.js).
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') return res.status(204).end();

    if (!isAllowedImgHost(url)) return res.status(400).send('host not allowed');

    // 1) Cache em disco — serve na hora, sem tocar em proxy externo.
    const cached = readImgCache(url, size);
    if (cached) {
        res.setHeader('Content-Type', cached.type);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('X-Image-Source', 'disk-cache');
        return res.status(200).end(cached.buf);
    }

    // 2) Busca (weserv -> wsrv -> direto), cacheia e serve.
    const fetched = await fetchImageBuffer(url, size);
    if (fetched) {
        writeImgCache(url, size, fetched.buf, fetched.type);
        res.setHeader('Content-Type', fetched.type);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('X-Image-Source', 'fetched');
        return res.status(200).end(fetched.buf);
    }

    // 3) Falhou tudo: 502 (NAO imagem) para o cliente cair no proprio fallback.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Image-Source', 'failed');
    return res.status(502).end('image unavailable');
});

/**
 * POST /api/insta/lead
 * Capture lead from Insta Stalker funnel
 */
router.post('/lead', async (req, res) => {
    try {
        const {
            username_searched,
            visitor_id,
            fbc,
            fbp,
            user_agent,
            ip_address,
            utm_source,
            utm_medium,
            utm_campaign,
            utm_content,
            utm_term,
            language,
            // Contato do lead (capturado no step lead-capture ANTES do CTA)
            name,
            email,
            phone,
            city,
            state,
            country,
            country_code,
            target_gender
        } = req.body;

        if (!username_searched) {
            return res.status(400).json({ error: 'Username searched required' });
        }

        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || user_agent || '';
        const lang = language || 'es';

        // Modo "contato": o step de lead-capture manda email -> atualiza a linha
        // ja criada (na busca/analise) desse mesmo visitante em vez de duplicar.
        const hasContact = !!(email || phone || name);

        // Valida o e-mail do funil de Instagram em background (popula email_validation
        // na hora → régua de ativação e blasts pulam inválido). Cache-first, fail-open,
        // non-blocking: nunca afeta a captura. É o funil de maior volume de leads.
        if (email) {
            setImmediate(() => {
                try { require('../services/email-verifier').validateOne(email).catch(() => {}); } catch (_) {}
            });
        }

        // Ping de BUSCA (sem contato): index.html -> analyzing.html -> feed.html
        // chamam /lead varias vezes para o MESMO visitante+perfil. Antes cada
        // chamada fazia um INSERT novo (media de 7,6 linhas/visitante, ate 164
        // numa so, poluindo metricas e inflando o banco). Aqui REAPROVEITAMOS a
        // linha existente do mesmo (visitor_id, username_searched) em vez de
        // duplicar; so caimos no INSERT quando e a 1a vez daquele perfil. Bonus:
        // menos linhas com is_private NULL e nao gastamos chamada de geo/API.
        if (!hasContact && visitor_id && username_searched) {
            try {
                const reuse = await pool.query(`
                    UPDATE insta_stalker_leads
                    SET utm_source    = COALESCE(utm_source, $2),
                        utm_medium    = COALESCE(utm_medium, $3),
                        utm_campaign  = COALESCE(utm_campaign, $4),
                        utm_content   = COALESCE(utm_content, $5),
                        utm_term      = COALESCE(utm_term, $6),
                        fbc           = COALESCE(fbc, $7),
                        fbp           = COALESCE(fbp, $8),
                        target_gender = COALESCE(target_gender, $9),
                        created_at    = NOW()
                    WHERE id = (
                        SELECT id FROM insta_stalker_leads
                        WHERE visitor_id = $1 AND LOWER(username_searched) = LOWER($10)
                        ORDER BY created_at DESC
                        LIMIT 1
                    )
                    RETURNING id
                `, [
                    visitor_id, utm_source || null, utm_medium || null,
                    utm_campaign || null, utm_content || null, utm_term || null,
                    fbc || null, fbp || null, target_gender || null, username_searched
                ]);
                if (reuse.rows.length > 0) {
                    return res.json({ success: true, lead_id: reuse.rows[0].id, reused: true });
                }
            } catch (e) {
                console.error('Insta lead reuse error:', e.message);
                // cai no INSERT abaixo (nao perde a linha)
            }
        }

        // Geo do IP (best-effort) p/ enriquecer city/state/country quando o front
        // nao mandar. So roda quando vamos REALMENTE inserir (1a busca) ou gravar
        // contato — nunca nos pings de busca repetidos (reuse acima ja retornou).
        let geoCity = city || null, geoState = state || null;
        let geoCountry = country || null, geoCC = country_code || null;
        if ((!geoCity || !geoCC) && typeof getDetailedGeoFromIP === 'function') {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    geoCity = geoCity || g.city || null;
                    geoState = geoState || g.state || null;
                    geoCountry = geoCountry || g.country || null;
                    geoCC = geoCC || g.country_code || null;
                }
            } catch (e) {}
        }

        // Look-alike determinístico do e-mail (enviado ao checkout do processador).
        // O `email` (real) é preservado; `email_checkout` é o que o processador recebe.
        const emailCheckout = email ? emailLookalike(email) : null;

        // Pixel por BM (px): ?px do anúncio virou cookie cloak_px. Persistimos o id
        // no lead pra o POSTBACK do Purchase (server-side, sem cookie) rotear a
        // compra pro MESMO pixel da BM. Sem isto, o IC ia pro px (cookie) mas a
        // Compra caía no pixel do domínio -> funil rachado entre 2 pixels.
        let adPixel = null;
        try {
            const pxPool = require('../services/cloak-pixel-pool');
            const pxp = pxPool.resolve((req.cookies || {}).cloak_px, 'instagram');
            if (pxp && pxp.id) adPixel = pxp.id;
        } catch (_) {}

        if (hasContact && visitor_id) {
            const upd = await pool.query(`
                UPDATE insta_stalker_leads
                SET name = COALESCE($1, name),
                    email = COALESCE($2, email),
                    phone = COALESCE($3, phone),
                    city = COALESCE($4, city),
                    state = COALESCE($5, state),
                    country = COALESCE($6, country),
                    country_code = COALESCE($7, country_code),
                    target_gender = COALESCE($8, target_gender),
                    fbc = COALESCE($9, fbc),
                    fbp = COALESCE($10, fbp),
                    email_checkout = COALESCE(email_checkout, $12),
                    ad_pixel = COALESCE($13, ad_pixel),
                    contact_captured_at = NOW()
                WHERE id = (
                    SELECT id FROM insta_stalker_leads
                    WHERE visitor_id = $11
                    ORDER BY created_at DESC
                    LIMIT 1
                )
                RETURNING id
            `, [
                name || null, email || null, phone || null,
                geoCity, geoState, geoCountry, geoCC,
                target_gender || null, fbc || null, fbp || null,
                visitor_id, emailCheckout, adPixel
            ]);

            if (upd.rows.length > 0) {
                console.log(`📸 Insta lead CONTACT updated: ${email || phone || name} (@${username_searched}, ${lang})`);
                return res.json({ success: true, lead_id: upd.rows[0].id, updated: true });
            }
            // Sem linha pra atualizar -> cai pro insert abaixo (com PII).
        }

        // Insert lead into database (linha nova: busca inicial OU contato sem match)
        const result = await pool.query(`
            INSERT INTO insta_stalker_leads (
                username_searched, visitor_id, fbc, fbp,
                user_agent, ip_address, country, country_code, city, state,
                utm_source, utm_medium, utm_campaign, utm_content, utm_term, language,
                name, email, phone, target_gender, contact_captured_at,
                email_checkout, ad_pixel, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, NOW())
            RETURNING id
        `, [
            username_searched,
            visitor_id || null,
            fbc || null,
            fbp || null,
            ua,
            ip_address || clientIP,
            geoCountry,
            geoCC,
            geoCity,
            geoState,
            utm_source || null,
            utm_medium || null,
            utm_campaign || null,
            utm_content || null,
            utm_term || null,
            lang,
            name || null,
            email || null,
            phone || null,
            target_gender || null,
            hasContact ? new Date() : null,
            emailCheckout,
            adPixel
        ]);

        console.log(`📸 Insta Stalker lead: @${username_searched}${hasContact ? ' +contact(' + (email || phone) + ')' : ''} (${lang})`);

        res.json({ success: true, lead_id: result.rows[0].id });
    } catch (error) {
        console.error('Insta lead error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * POST /api/insta/step
 * Marca a etapa mais avancada do funil que o visitante alcancou (por visitor_id),
 * alem de gravar se o perfil-alvo era privado/publico e se o fetch teve sucesso.
 * Chamado via sendBeacon em cada pagina. Avanca apenas (nunca regride).
 * Body: { visitor_id, step, is_private?, profile_found? }
 */
// Ordem REAL do funil: a captura de lead (lead-capture.html) acontece ANTES do
// CTA (cta.html redireciona pra la se o lead nao foi capturado). Por isso
// lead_capture=5 e cta=6.
const INSTA_STEP_RANKS = {
    analyzing: 2,
    feed: 3,
    direct: 4,
    lead_capture: 5,
    cta: 6,
    checkout: 7,
};
/**
 * POST /api/insta/landing — chegada de afiliado no funil de Instagram.
 *
 * Grava em funnel_events, com a URL, do mesmo jeito que o WhatsApp e o Tinder
 * já gravam. As etapas do Instagram ficam em insta_stalker_leads, sem URL e sem
 * ref, e por isso o painel do afiliado media 545 visitantes no Instagram inglês
 * numa semana de ~200 vendas. Só aceita URL com ref de afiliado: é pra isso que
 * existe, e não vira mais um lugar pra gravar toda visita.
 */
router.post('/landing', async (req, res) => {
    try {
        const b = req.body || {};
        const visitorId = String(b.visitor_id || '').slice(0, 100);
        const pageUrl = String(b.page_url || '').slice(0, 1000);
        const lang = /^(en|es|fr|pt|it|de)$/.test(b.language) ? b.language : 'en';
        if (!visitorId || !/[?&]ref=PPA[0-9A-Z]{3,}/i.test(pageUrl)) return res.status(204).end();
        await pool.query(`
            INSERT INTO funnel_events (visitor_id, event, page, page_url, funnel, ip_address, user_agent, metadata, created_at)
            VALUES ($1, 'page_view', 'landing', $2, $3, $4, $5, $6, NOW())`,
        [visitorId, pageUrl, `insta-${lang}`, getClientIP(req),
            String(req.headers['user-agent'] || '').slice(0, 500) || null,
            JSON.stringify({ source: 'insta-landing' })]);
        res.status(204).end();
    } catch (error) {
        console.error('Insta landing error:', error.message);
        res.status(204).end();
    }
});

/**
 * POST /api/insta/gender-batch
 * Classifica gênero pelo ROSTO (visão) — híbrido: o funil manda só os que o nome
 * não resolveu. Body: { items: [{ pk, pic_url }] }. Resposta: { genders: {pk: g} }.
 * Cache por pk no banco (cada rosto é classificado 1x globalmente).
 */
router.post('/gender-batch', async (req, res) => {
    try {
        const items = (req.body && req.body.items) || [];
        if (!Array.isArray(items) || !items.length) return res.json({ genders: {} });
        const gv = require('../services/gender-vision');
        if (!gv.enabled()) return res.json({ genders: {}, disabled: true });
        // OpenAI busca a imagem por URL pública -> usamos o nosso proxy (public + cache).
        const base = process.env.PUBLIC_IMG_BASE || (req.protocol + '://' + req.get('host'));
        const built = items
            .filter((x) => x && x.pk && x.pic_url)
            .slice(0, 60)
            .map((x) => ({ pk: String(x.pk), url: base + '/api/insta/proxy-img?url=' + encodeURIComponent(x.pic_url) }));
        const genders = await gv.classifyGenders(built);
        res.json({ genders });
    } catch (e) {
        console.error('gender-batch error:', e.message);
        res.status(500).json({ error: e.message, genders: {} });
    }
});

router.post('/step', async (req, res) => {
    try {
        const { visitor_id, step } = req.body || {};
        const rank = INSTA_STEP_RANKS[String(step || '').toLowerCase()];
        if (!visitor_id || !rank) {
            return res.status(400).json({ error: 'visitor_id and valid step required' });
        }
        // Normaliza flags (podem vir ausentes; so grava quando enviadas).
        const isPrivate = (req.body.is_private === true || req.body.is_private === false)
            ? req.body.is_private : null;
        const profileFound = (req.body.profile_found === true || req.body.profile_found === false)
            ? req.body.profile_found : null;

        const upd = await pool.query(`
            UPDATE insta_stalker_leads
            SET furthest_step = CASE WHEN $2 > COALESCE(furthest_step_rank, 1) THEN $3 ELSE furthest_step END,
                furthest_step_rank = GREATEST(COALESCE(furthest_step_rank, 1), $2),
                is_private = COALESCE($4, is_private),
                profile_found = COALESCE($5, profile_found),
                reached_analyzing_at    = CASE WHEN $2 >= 2 THEN COALESCE(reached_analyzing_at, NOW())    ELSE reached_analyzing_at END,
                reached_feed_at         = CASE WHEN $2 >= 3 THEN COALESCE(reached_feed_at, NOW())         ELSE reached_feed_at END,
                reached_direct_at       = CASE WHEN $2 >= 4 THEN COALESCE(reached_direct_at, NOW())       ELSE reached_direct_at END,
                reached_lead_capture_at = CASE WHEN $2 >= 5 THEN COALESCE(reached_lead_capture_at, NOW()) ELSE reached_lead_capture_at END,
                reached_cta_at          = CASE WHEN $2 >= 6 THEN COALESCE(reached_cta_at, NOW())          ELSE reached_cta_at END,
                reached_checkout_at     = CASE WHEN $2 >= 7 THEN COALESCE(reached_checkout_at, NOW())     ELSE reached_checkout_at END
            WHERE id = (
                SELECT id FROM insta_stalker_leads
                WHERE visitor_id = $1
                ORDER BY created_at DESC
                LIMIT 1
            )
            RETURNING id
        `, [visitor_id, rank, String(step).toLowerCase(), isPrivate, profileFound]);

        if (upd.rows.length === 0) {
            // Sem linha ainda (ex.: beacon chegou antes do /lead). Nao e erro.
            return res.json({ success: true, updated: false });
        }
        res.json({ success: true, updated: true, lead_id: upd.rows[0].id });
    } catch (error) {
        console.error('Insta step error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/config
 * Public frontend config: pixel IDs (already public) + checkout URLs + prices.
 * PUBLIC on purpose — the pixel-loader and checkout run for anonymous visitors,
 * so this must NOT require auth. Never expose CAPI access tokens here.
 *
 * Two-tier pricing (Basic $37 / Complete $67). Each tier has its own PerfectPay
 * product. Falls back to the legacy single URL, then a placeholder, so the
 * front-end degrades gracefully until the real products are created.
 */
router.get('/config', async (req, res) => {
    const legacyEn = process.env.INSTA_CHECKOUT_URL_EN;
    const legacyEs = process.env.INSTA_CHECKOUT_URL_ES;

    // O produto do FRONT EN é escolhido pelo CAMINHO: o /aff (tráfego de
    // afiliado) vende o produto novo; o funil do produtor (/, /instagram/us,
    // /insta-en, /vw...) fica no antigo, para a troca não mexer no que já
    // converte. O referer é a única pista do caminho que a página manda.
    const _peloAff = (() => {
        if (req.query.aff) return true;
        const ref = String(req.headers.referer || '');
        const origem = String(req.headers.origin || '');
        return /\/aff\//.test(ref) || /\/aff\//.test(origem);
    })();
    const FRONT_EN_AFF = 'https://go.centerpag.com/PPU38CQIEB9?upsell=true';
    const FRONT_EN_PRODUTOR = 'https://go.centerpag.com/PPU38CQIEB9?upsell=true';
    // A resposta muda pelo caminho de origem, então cache/CDN tem de variar.
    res.set('Vary', 'Referer, Origin');

    // Situação do checkout por idioma, já considerando a plataforma do código
    // do afiliado: quando o idioma tem o gateway da plataforma dele, o código
    // vai cru; quando só tem o outro, o código vai traduzido.
    const resolver = (idioma) => {
        const svc = require('../services/checkout-por-funil');
        return svc.resolver('instagram', idioma, req.query.aff);
    };

    const gatewayDoFunil = (idioma) => {
        try {
            return require('../services/checkout-por-funil').gatewayPara('instagram', idioma, req.query.aff).gateway;
        } catch (_e) { return ''; }
    };

    // URL cadastrada no painel para o plano (vence as do código quando existe).
    const gwUrlDoFunil = (idioma, slot) => {
        try {
            return require('../services/checkout-por-funil').urlDe('instagram', idioma, gatewayDoFunil(idioma), slot);
        } catch (_e) { return ''; }
    };

    // País do visitante pelo IP (grátis): header do Cloudflare primeiro, depois
    // geoip-lite offline. Usado p/ pré-selecionar o DDI no WhatsApp do lead gate.
    let geoCC = null;
    try {
        const cf = String(req.headers['cf-ipcountry'] || '').trim().toUpperCase();
        if (/^[A-Z]{2}$/.test(cf) && cf !== 'XX' && cf !== 'T1') geoCC = cf;
        if (!geoCC) {
            const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.headers['x-real-ip'] || req.ip;
            const lc = getCountryLocal(ip);
            if (lc) geoCC = String(lc).toUpperCase();
        }
    } catch (_e) {}

    // Gateway e código de afiliado por idioma, resolvidos uma vez só (o
    // checkout.js lê `gateway_<lang>` e `aff_<lang>`).
    const idio = ['en', 'es', 'pt', 'fr', 'it', 'de'];
    const situacao = {};
    for (const l of idio) situacao[l] = await resolver(l);

    const cfg = {
        geo_country: geoCC || null,
        // Pixel: ES reaproveita o mesmo pixel do EN (GRAM SPY) quando um pixel ES
        // dedicado nao esta configurado -> tracking consolidado num so lugar.
        pixel_id_es: process.env.INSTA_PIXEL_ID_ES || process.env.INSTA_PIXEL_ID_EN || instaPixel('es').id || instaPixel('en').id || 'YOUR_PIXEL_ID_ES',
        pixel_id_fr: process.env.INSTA_PIXEL_ID_FR || process.env.INSTA_PIXEL_ID_EN || instaPixel('en').id || 'YOUR_PIXEL_ID_FR',
        pixel_id_pt: process.env.INSTA_PIXEL_ID_PT || process.env.INSTA_PIXEL_ID_EN || instaPixel('en').id || 'YOUR_PIXEL_ID_PT',
        pixel_id_it: process.env.INSTA_PIXEL_ID_IT || process.env.INSTA_PIXEL_ID_EN || instaPixel('en').id || 'YOUR_PIXEL_ID_IT',
        pixel_id_de: process.env.INSTA_PIXEL_ID_DE || process.env.INSTA_PIXEL_ID_EN || instaPixel('en').id || 'YOUR_PIXEL_ID_DE',
        pixel_id_en: process.env.INSTA_PIXEL_ID_EN || instaPixel('en').id || 'YOUR_PIXEL_ID_EN',

        // Gateway do funil/idioma ('' = default do build). Já ajustado à
        // plataforma do código do afiliado: se ele é Paggins, o idioma sai por
        // Paggins, mesmo que o painel tenha escolhido PerfectPay.
        gateway_en: situacao.en.gateway,
        gateway_es: situacao.es.gateway,
        gateway_pt: situacao.pt.gateway,
        gateway_fr: situacao.fr.gateway,
        gateway_it: situacao.it.gateway,
        gateway_de: situacao.de.gateway,

        // URL do painel para o plano (`gw_url_<lang>_<plano>`). O checkout.js só
        // usa quando o gateway do idioma foi forçado ali.
        gw_url_en_basic: gwUrlDoFunil('en', 'basic'),
        gw_url_en_complete: gwUrlDoFunil('en', 'complete'),
        gw_url_es_basic: gwUrlDoFunil('es', 'basic'),
        gw_url_es_complete: gwUrlDoFunil('es', 'complete'),
        gw_url_pt_basic: gwUrlDoFunil('pt', 'basic'),
        gw_url_pt_complete: gwUrlDoFunil('pt', 'complete'),
        gw_url_fr_basic: gwUrlDoFunil('fr', 'basic'),
        gw_url_fr_complete: gwUrlDoFunil('fr', 'complete'),
        gw_url_it_basic: gwUrlDoFunil('it', 'basic'),
        gw_url_it_complete: gwUrlDoFunil('it', 'complete'),
        gw_url_de_basic: gwUrlDoFunil('de', 'basic'),
        gw_url_de_complete: gwUrlDoFunil('de', 'complete'),

        // Afiliado por idioma: o código da jornada, cru quando o idioma tem o
        // gateway da plataforma dele, traduzido quando não tem. '' = usa o
        // código da sessão como antes.
        aff_en: situacao.en.aff,
        aff_es: situacao.es.aff,
        aff_pt: situacao.pt.aff,
        aff_fr: situacao.fr.aff,
        aff_it: situacao.it.aff,
        aff_de: situacao.de.aff,
        // English — front migrado para Paggins (produto unico $47). O botao da
        // cta.html usa data-plan="basic", entao basic e o que vale; complete
        // aponta pro mesmo link por seguranca (back-compat).
        // Produto diferente no /aff x funil do produtor (ver FRONT_EN_* acima).
        checkout_url_en_basic: process.env.INSTA_CHECKOUT_URL_EN_BASIC || legacyEn || (_peloAff ? FRONT_EN_AFF : FRONT_EN_PRODUTOR),
        checkout_url_en_complete: process.env.INSTA_CHECKOUT_URL_EN_COMPLETE || legacyEn || (_peloAff ? FRONT_EN_AFF : FRONT_EN_PRODUTOR),
        // PerfectPay (afiliados PPA e escolha forçada no painel) — por idioma,
        // mesmo produto dos links PerfectPay acima. É a rota que o seletor do
        // painel usa quando o gateway do funil é 'perfectpay'.
        pp_checkout_url_en_basic: 'https://go.centerpag.com/PPU38CQIEB9?upsell=true',
        pp_checkout_url_en_complete: 'https://go.centerpag.com/PPU38CQIEB9?upsell=true',
        pp_checkout_url_es_basic: 'https://go.centerpag.com/PPU38CQEEPN?upsell=true',
        pp_checkout_url_es_complete: 'https://go.centerpag.com/PPU38CQEEPO?upsell=true',
        pp_checkout_url_fr_basic: 'https://go.centerpag.com/PPU38CQEF7J?upsell=true',
        pp_checkout_url_fr_complete: 'https://go.centerpag.com/PPU38CQEF7K?upsell=true',
        pp_checkout_url_pt_basic: 'https://go.perfectpay.com.br/PPU38CQEIUL?upsell=true',
        pp_checkout_url_pt_complete: 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true',
        pp_checkout_url_it_basic: 'https://go.centerpag.com/PPU38CQEINQ?upsell=true',
        pp_checkout_url_it_complete: 'https://go.centerpag.com/PPU38CQEINR?upsell=true',
        pp_checkout_url_de_basic: 'https://go.centerpag.com/PPU38CQEIOE?upsell=true',
        pp_checkout_url_de_complete: 'https://go.centerpag.com/PPU38CQEIOF?upsell=true',

        // Spanish — produtos ES dedicados (Gram Espia): Basic PPU38CQEEPN / Complete PPU38CQEEPO.
        // ?upsell=true habilita o 1-click upsell (cartao salvo) na cadeia up1..up7.
        checkout_url_es_basic: process.env.INSTA_CHECKOUT_URL_ES_BASIC || 'https://go.centerpag.com/PPU38CQEEPN?upsell=true',
        checkout_url_es_complete: process.env.INSTA_CHECKOUT_URL_ES_COMPLETE || 'https://go.centerpag.com/PPU38CQEEPO?upsell=true',

        // French — produtos FR dedicados (Gram Espion): Basic PPU38CQEF7J / Complete PPU38CQEF7K.
        // ?upsell=true habilita o 1-click upsell (cartao salvo) na cadeia up1..up7.
        checkout_url_fr_basic: process.env.INSTA_CHECKOUT_URL_FR_BASIC || 'https://go.centerpag.com/PPU38CQEF7J?upsell=true',
        checkout_url_fr_complete: process.env.INSTA_CHECKOUT_URL_FR_COMPLETE || 'https://go.centerpag.com/PPU38CQEF7K?upsell=true',

        // Portuguese — 2 planos (Gram Espiao): Basico R$47 PPU38CQEIUL / Completo R$97 PPU38CQF1EA.
        // ?upsell=true habilita o 1-click upsell (cartao salvo) na cadeia up1..up7 (PT: IUP..J0E).
        checkout_url_pt_basic: process.env.INSTA_CHECKOUT_URL_PT_BASIC || 'https://go.perfectpay.com.br/PPU38CQEIUL?upsell=true',
        checkout_url_pt_complete: process.env.INSTA_CHECKOUT_URL_PT_COMPLETE || 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true',

        // Italian — produtos IT dedicados (Gram Spia): Basic PPU38CQEINQ / Complete PPU38CQEINR.
        // ?upsell=true habilita o 1-click upsell (cartao salvo) na cadeia up1..up7 (IT: IO0..IOC).
        checkout_url_it_basic: process.env.INSTA_CHECKOUT_URL_IT_BASIC || 'https://go.centerpag.com/PPU38CQEINQ?upsell=true',
        checkout_url_it_complete: process.env.INSTA_CHECKOUT_URL_IT_COMPLETE || 'https://go.centerpag.com/PPU38CQEINR?upsell=true',

        // German — produtos DE dedicados (Gram Spaher): Basic PPU38CQEIOE / Complete PPU38CQEIOF.
        // ?upsell=true habilita o 1-click upsell (cartao salvo) na cadeia up1..up7 (DE: IOJ..IP0).
        checkout_url_de_basic: process.env.INSTA_CHECKOUT_URL_DE_BASIC || 'https://go.centerpag.com/PPU38CQEIOE?upsell=true',
        checkout_url_de_complete: process.env.INSTA_CHECKOUT_URL_DE_COMPLETE || 'https://go.centerpag.com/PPU38CQEIOF?upsell=true',

        // Back-compat single URL (older pages)
        checkout_url_en: legacyEn || process.env.INSTA_CHECKOUT_URL_EN_COMPLETE || (_peloAff ? FRONT_EN_AFF : FRONT_EN_PRODUTOR),
        checkout_url_es: legacyEs || process.env.INSTA_CHECKOUT_URL_ES_COMPLETE || 'https://go.centerpag.com/PPU38CQEEPO?upsell=true',
        checkout_url_fr: process.env.INSTA_CHECKOUT_URL_FR || process.env.INSTA_CHECKOUT_URL_FR_COMPLETE || 'https://go.centerpag.com/PPU38CQEF7K?upsell=true',
        checkout_url_pt: process.env.INSTA_CHECKOUT_URL_PT || process.env.INSTA_CHECKOUT_URL_PT_COMPLETE || 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true',
        checkout_url_it: process.env.INSTA_CHECKOUT_URL_IT || process.env.INSTA_CHECKOUT_URL_IT_COMPLETE || 'https://go.centerpag.com/PPU38CQEINR?upsell=true',
        checkout_url_de: process.env.INSTA_CHECKOUT_URL_DE || process.env.INSTA_CHECKOUT_URL_DE_COMPLETE || 'https://go.centerpag.com/PPU38CQEIOF?upsell=true',

        price_basic: parseFloat(process.env.INSTA_PRICE_BASIC || '49'),
        price_complete: parseFloat(process.env.INSTA_PRICE_COMPLETE || '49'),
        currency: process.env.INSTA_CURRENCY || 'USD',

        // Preço/moeda por idioma (o checkout.js resolve price_*_<lang> antes do global).
        // PT vende em BRL: Básico R$47 / Completo R$97.
        price_basic_pt: parseFloat(process.env.INSTA_PRICE_BASIC_PT || '47.90'),
        price_complete_pt: parseFloat(process.env.INSTA_PRICE_COMPLETE_PT || '97'),
        currency_pt: process.env.INSTA_CURRENCY_PT || 'BRL',

        // FR/IT/DE vendem em EUR, mesmos valores do EN: Básico €37 / Completo €67 (upsells €47).
        // ES permanece em USD (mercado internacional) — usa o global.
        price_basic_fr: parseFloat(process.env.INSTA_PRICE_BASIC_FR || '37'),
        price_complete_fr: parseFloat(process.env.INSTA_PRICE_COMPLETE_FR || '67'),
        currency_fr: process.env.INSTA_CURRENCY_FR || 'EUR',
        price_basic_it: parseFloat(process.env.INSTA_PRICE_BASIC_IT || '37'),
        price_complete_it: parseFloat(process.env.INSTA_PRICE_COMPLETE_IT || '67'),
        currency_it: process.env.INSTA_CURRENCY_IT || 'EUR',
        price_basic_de: parseFloat(process.env.INSTA_PRICE_BASIC_DE || '37'),
        price_complete_de: parseFloat(process.env.INSTA_PRICE_COMPLETE_DE || '67'),
        currency_de: process.env.INSTA_CURRENCY_DE || 'EUR',

        // CAPI ligado por padrao (o pixel dedicado ja tem token). So desliga se
        // INSTA_CAPI_ENABLED for explicitamente "false".
        capi_enabled: (process.env.INSTA_CAPI_ENABLED || 'true') !== 'false'
    };

    // Domínio de gestor: o checkout do front do Insta vem daqui, não do HTML,
    // então o middleware gestorCheckout (que pula /api/) não alcança. O
    // checkout.js chama esta rota pelo próprio domínio, então o host identifica
    // o gestor e a rota dele (/instagram/<lang>) diz quais idiomas trocar.
    if (gestorDomains.swapConfigByLang(req.hostname, 'instagram', cfg)) {
        res.set('Cache-Control', 'no-store');
    }
    // Pixel próprio do domínio (navegador): resolve o idioma do funil pelo Referer
    // (ex.: /instagram/en) e troca o pixel_id daquele idioma pelo do gestor.
    try {
        // Slugs alternativas servem a MESMA pasta de um idioma (ex.: /instagram/us =
        // pasta `en`, criada porque o Meta bloqueou a string /instagram/en). O
        // pixel-loader de lá usa LANGUAGE='en', então o idioma do funil precisa
        // resolver pra 'en' — senão o pixel do gestor cai em pixel_id_us e o
        // navegador fica no pixel global antigo.
        const INSTA_SLUG_ALIAS = { us: 'en', ue: 'es' };
        let lang = 'en';
        // ?lang= explícito (pixel-loader manda). Fallback: Referer (navegação direta).
        const qLang = (req.query.lang || '').toLowerCase().replace(/[^a-z]/g, '');
        if (qLang && /^[a-z]{2}$/.test(qLang)) {
            lang = INSTA_SLUG_ALIAS[qLang] || qLang;
        } else {
            const ref = req.get('referer') || '';
            if (ref) { const m = new URL(ref).pathname.match(/\/instagram\/([a-z]{2})\b/); if (m) lang = INSTA_SLUG_ALIAS[m[1]] || m[1]; }
        }
        const px = gestorDomains.pixelForRequest(req.hostname, '/instagram/' + lang);
        if (px && px.id) { cfg['pixel_id_' + lang] = px.id; res.set('Cache-Control', 'no-store'); }
        // Pixel por BM (escopado): ?px no anúncio virou cookie cloak_px; se o host
        // está na allowlist e o px é válido no pool, ele VENCE (navegador da BM).
        try {
            const pool = require('../services/cloak-pixel-pool');
            if (pool.isPxHost(req.hostname)) {
                const pxp = pool.resolve((req.cookies || {}).cloak_px, 'instagram');
                if (pxp && pxp.id) { cfg['pixel_id_' + lang] = pxp.id; res.set('Cache-Control', 'no-store'); }
            }
        } catch (_e) {}
    } catch (_e) { /* fail-open: mantém pixel padrão */ }

    // Swap checkout codes para domínios gestor (2027 products).
    // swapConfigByLang detecta o host e troca PPU... antigos → PPU... novos.
    try { gestorDomains.swapConfigByLang(req.hostname, 'instagram', cfg); } catch (_e) {}

    // AFILIADO: no host de afiliado (tryfidelo), o navegador dispara os pixels
    // GRAM ANTIGOS por idioma (os que os afiliados usam), não o 1419 do produtor.
    // Gated por host — zapstalker/produtor e domínios de gestor NÃO são tocados.
    // Vem por ÚLTIMO de propósito: o afiliado manda no funil de afiliado.
    try {
        const affPix = require('../services/affiliate-pixel');
        let affHost = req.headers['x-forwarded-host'] || req.hostname || '';
        if (!affPix.isAffiliateHost(affHost)) {
            try { const ref = req.get('referer') || ''; if (ref) affHost = new URL(ref).hostname; } catch (_e) {}
        }
        if (affPix.isAffiliateHost(affHost)) {
            ['en', 'es', 'pt', 'fr', 'it', 'de'].forEach(l => {
                const ap = affPix.affiliatePixel(l);
                if (ap && ap.id) cfg['pixel_id_' + l] = ap.id;
            });
            res.set('Cache-Control', 'no-store');
        }
    } catch (_e) { /* fail-open: mantém pixel do produtor */ }

    // LoveTrack Zap (skin WhatsApp): no tryfidelo o /api/insta/config devolveria
    // o pixel GRAM do afiliado. Esta pele vende o produto de WhatsApp, então o
    // navegador e o CAPI da landing usam o pixel WA EN — até um domínio próprio
    // com pixel cadastrado sobrescrever abaixo.
    try {
        const refZap = req.get('referer') || '';
        const qPath = String(req.query.path || req.query.lang || '');
        let isZap = /\/aff\/lovetrack-zap(\/|$)/.test(refZap);
        if (!isZap) {
            try { isZap = /lovetrack-zap/.test(new URL(refZap).pathname); } catch (_e) {}
        }
        if (isZap) {
            const waPx = require('../config').FB_PIXELS_BY_LANGUAGE;
            const waId = (waPx && waPx.en && waPx.en[0] && waPx.en[0].id) || '726299943423075';
            ['en', 'es', 'pt', 'fr', 'it', 'de'].forEach(l => { cfg['pixel_id_' + l] = waId; });
            res.set('Cache-Control', 'no-store');
        }
    } catch (_e) { /* fail-open */ }

    // Domínio próprio do afiliado com pixel cadastrado: um id para todos os
    // idiomas desse host. Sem id, fica o pixel que o config já montou.
    try {
        const domPix = require('../services/afiliado-dominio');
        const hostDom = String(req.headers['x-forwarded-host'] || req.hostname || '').split(',')[0].trim();
        const ap = domPix.pixelPara(hostDom);
        if (ap && ap.id) {
            ['en', 'es', 'pt', 'fr', 'it', 'de'].forEach(l => { cfg['pixel_id_' + l] = ap.id; });
            res.set('Cache-Control', 'no-store');
        }
    } catch (_e) { /* fail-open: mantém o pixel já resolvido */ }

    res.json(cfg);
});

/**
 * POST /api/insta/stealth  — MODO SOMBRA (só mede, nunca bloqueia)
 *
 * O probe JS da página black manda os sinais de automação/headless que coletou
 * no browser do visitante. Guardamos em memória pra saber quantos dos que HOJE
 * veem a oferta pareceriam robô. Público (roda pra visitante anônimo) e à prova
 * de erro: qualquer payload ruim só é ignorado.
 */
router.post('/stealth', (req, res) => {
    try {
        const body = req.body || {};
        stealthShadow.record(
            { bot: body.bot === true, score: body.score, reasons: body.reasons },
            { ip: getClientIP(req), ua: req.get('user-agent') || '', path: (body.path || '').substring(0, 120) }
        );
    } catch (e) {}
    // 204 seco: nada a devolver pro cliente (fire-and-forget).
    res.status(204).end();
});

/**
 * GET /api/insta/stealth-stats  — PROTEGIDO (admin). Leitura do modo sombra.
 */
router.get('/stealth-stats', authenticateToken, (req, res) => {
    res.json(stealthShadow.getStats());
});

/**
 * POST /api/insta/stealth-stats/reset  — PROTEGIDO (admin).
 */
router.post('/stealth-stats/reset', authenticateToken, (req, res) => {
    stealthShadow.reset();
    res.json({ ok: true });
});

/**
 * POST /api/insta/capi
 * Send event to Facebook Conversions API (Server-side tracking)
 */
router.post('/capi', async (req, res) => {
    const { event_name, event_time, event_id, event_source_url, user_data, custom_data, language, test_event_code } = req.body;

    if (!event_name) {
        return res.status(400).json({ error: 'event_name required' });
    }

    // Pixel dedicado do funil de Instagram (GRAM SPY - 2026 p/ EN).
    // ES reaproveita o pixel/token do EN quando nao houver um dedicado -> tracking
    // consolidado (o admin ainda separa EN x ES por insta_stalker_leads.language).
    // Qualquer idioma nao-EN reaproveita o pixel/token do EN (GRAM SPY) quando nao
    // houver um dedicado -> tracking consolidado. O admin ainda separa por
    // insta_stalker_leads.language. Basta setar INSTA_PIXEL_ID_<LANG>/TOKEN_<LANG>.
    const lang = /^[a-z]{2}$/.test(language || '') ? language : 'en';
    const LANG = lang.toUpperCase();
    let pixelId = process.env['INSTA_PIXEL_ID_' + LANG] || process.env.INSTA_PIXEL_ID_EN
        || instaPixel(lang).id || instaPixel('en').id;
    let accessToken = process.env['INSTA_PIXEL_TOKEN_' + LANG] || process.env.INSTA_PIXEL_TOKEN_EN
        || instaPixel(lang).token || instaPixel('en').token;

    let extraPixels = [];
    // Pixel próprio do DOMÍNIO (cadastrado no painel): o navegador já dispara nele
    // via /api/insta/config, então o CAPI tem que ir pro MESMO pixel — senão não
    // deduplica com o evento do navegador e os dados se dividem entre dois pixels.
    try {
        // O event_source_url do funil é neutro (go.zappdetect.com) de propósito.
        // Ele não pode escolher o pixel: o token daquele host não alcança o pixel
        // do zapstalker e a Meta recusa o evento. O pixel segue o domínio da página
        // (Referer), o mesmo em que o pixel do navegador disparou.
        let host = req.hostname;
        try {
            const ref = req.headers.referer || req.headers.origin || '';
            if (ref) host = new URL(ref).hostname || host;
        } catch (_e) {}

        // AFILIADO: no host de afiliado (tryfidelo) o CAPI vai pro pixel GRAM
        // ANTIGO do idioma — o mesmo que o navegador dispara lá — pra deduplicar.
        // Gated por host; produtor/gestor não entram aqui. Se o token legado não
        // estiver em env, cai no pixel/token padrão (navegador já marcou o antigo).
        const affPix = require('../services/affiliate-pixel');
        if (affPix.isAffiliateHost(host)) {
            const ap = affPix.affiliatePixel(lang);
            if (ap && ap.id && ap.token) { pixelId = ap.id; accessToken = ap.token; }
        } else {
            const px = gestorDomains.pixelForRequest(host, '/instagram/' + lang);
            extraPixels = gestorDomains.extraPixelsForRequest(host, '/instagram/' + lang);
            if (px && px.id && px.token) {
                pixelId = px.id; accessToken = px.token;
                // Gestor apontando pro MESMO pixel da casa (env): o token da env
                // vence o gravado no painel — deploy-controlled, sempre mais novo.
                // (O token velho do painel derrubou a CAPI do kidshield quando a
                // Meta invalidou o antigo.)
                const envTok = process.env['INSTA_PIXEL_TOKEN_' + LANG] || process.env.INSTA_PIXEL_TOKEN_EN;
                const houseId = process.env['INSTA_PIXEL_ID_' + LANG] || process.env.INSTA_PIXEL_ID_EN
                    || (instaPixel('en') || {}).id;
                if (envTok && houseId && String(px.id) === String(houseId)) accessToken = envTok;
            }
            // Pixel por BM (escopado): cookie cloak_px vence se host na allowlist.
            const pool = require('../services/cloak-pixel-pool');
            if (pool.isPxHost(host)) {
                const pxp = pool.resolve((req.cookies || {}).cloak_px, 'instagram');
                if (pxp && pxp.id && pxp.token) { pixelId = pxp.id; accessToken = pxp.token; }
            }
            // Domínio do afiliado com id e token: o CAPI acompanha o navegador.
            // Sem token, o evento do servidor fica no pixel padrão.
            const capiAlvo = { pixelIds: [pixelId], accessToken };
            const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiAlvo, host);
            if (domId) { pixelId = capiAlvo.pixelIds[0]; accessToken = capiAlvo.accessToken; }
        }
    } catch (_e) { /* fail-open: mantém o pixel padrão */ }

    if (!pixelId || !accessToken || pixelId.includes('YOUR_')) {
        console.log('⚠️ Insta Stalker CAPI: Pixel not configured for', language);
        return res.json({ success: false, message: 'Pixel not configured' });
    }

    try {
        // IPv6 do aparelho (descoberto no navegador) bate com o que o Pixel vê;
        // o domínio no Render só enxerga IPv4.
        const clientIpV6 = String(req.body.client_ip || '').trim();
        const clientIP = net.isIPv6(clientIpV6) ? clientIpV6 : getClientIP(req);
        const ua = req.headers['user-agent'] || '';
        const ud = user_data || {};

        // Enriquece geo pelo IP quando o front nao mandar city/state/country.
        // Boost real de match quality (ct/st/country) mesmo sem lead capturado.
        let city = ud.city || null, state = ud.state || null;
        let country = ud.country || ud.country_code || null, zip = ud.zip || null;
        // País/cidade/estado saem do banco offline. Não segura o PageView numa API paga.
        try {
            const gl = getGeoLocal(clientIP);
            if (gl) {
                city = city || gl.city || null;
                state = state || gl.state || null;
                country = country || gl.country_code || null;
            }
        } catch (e) {}
        // CEP só na compra e no checkout. A Meta marca esses dois como o ganho que falta.
        const wantZip = !zip && /^(InitiateCheckout|AddToCart|Purchase|Lead|CompleteRegistration)$/.test(String(event_name || ''));
        if (wantZip) {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    city = city || g.city || null;
                    state = state || g.state || null;
                    country = country || g.country_code || null;
                    zip = zip || g.zip || null;
                }
            } catch (e) {}
        }

        // user_data completo (email/phone/nome sao hasheados dentro do helper).
        // event_id (quando enviado pelo front) permite ao Meta DEDUPLICAR com o
        // evento do Pixel de mesmo nome -> sem contagem dupla.
        let fbUserData = {
            email: ud.email || null,
            phone: ud.phone || null,
            firstName: ud.name || ud.firstName || null,
            city, state, country, zip,
            ip: clientIP,
            userAgent: ua,
            fbc: ud.fbc || null,
            fbp: ud.fbp || null,
            externalId: ud.external_id || null
        };
        try { fbUserData = await enrichUserDataFromLead(fbUserData); } catch (_e) {}

        const results = await sendToFacebookCAPI(
            event_name,
            fbUserData,
            custom_data || {},
            event_source_url || req.headers.referer || req.headers.origin,
            event_id || null,
            {
                language: lang,
                pixelIds: [pixelId],
                accessToken: accessToken,
                extraPixels,
                eventTime: event_time ? event_time * 1000 : null,
                // test_event_code (opcional): quando enviado, o evento vai pra aba
                // "Eventos de teste" do Events Manager e NÃO conta como real — serve
                // pra validar o funil sem poluir o pixel. Produção nunca manda isso.
                testEventCode: test_event_code || null
            }
        );

        const ok = Array.isArray(results) && results.some(r => r && r.success);
        if (ok) {
            console.log(`✅ CAPI [Insta ${lang.toUpperCase()}] ${event_name}: success`);
            res.json({ success: true, results });
        } else {
            console.error(`❌ CAPI [Insta ${lang.toUpperCase()}] ${event_name}: failed`, results);
            res.json({ success: false, error: results });
        }
    } catch (error) {
        console.error('CAPI error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/api-health
 * Monitor de saude da API que puxa dados do Instagram (RapidAPI Pro-Social).
 * PROTEGIDO: admin. Faz um probe ao vivo (username publico) + agrega os logs
 * de external_api_logs (provider='pro_social') gravados por proxyToRapidAPI.
 * Use ?probe=0 para pular o teste ao vivo (so métricas historicas).
 */
router.get('/api-health', authenticateToken, async (req, res) => {
    const key = getRapidAPIKey();
    const keySource = process.env.RAPIDAPI_KEY_INSTA ? 'RAPIDAPI_KEY_INSTA'
        : (process.env.RAPIDAPI_KEY ? 'RAPIDAPI_KEY' : null);

    const out = {
        success: true,
        host: PRO_SOCIAL_HOST,
        keyConfigured: !!key,
        keySource,
        probe: null,
        fallbackProbe: null,
        realtimeProbe: null,
        flashProbe: null,
        stats24h: null,
        stats7d: null,
        byOperation: [],
        recentErrors: [],
        lastSuccessAt: null,
        lastErrorAt: null,
        cache: null,
        quota: null,
        respCache: null,
        fallbackConfigured: fallbackActive(),
        fallbackHost: fallbackActive() ? STABLE_HOST : null,
        funnel24h: null,
        status: 'unknown'
    };

    // 1) Probe ao vivo (perfil publico fixo). Reusa o proxy -> tb registra no log.
    const doProbe = req.query.probe !== '0';
    if (doProbe && key) {
        const probeUser = 'instagram';
        const t0 = Date.now();
        try {
            const data = await proxyToRapidAPI('/userinfo_username/', { username: probeUser }, { noCache: true });
            const sample = data && (data.username || (data.user && data.user.username) || (data.data && data.data.username)) || null;
            const pk = data && (data.pk || data.id || (data.user && (data.user.pk || data.user.id)) || (data.data && data.data.pk)) || null;
            // Testa TAMBEM following + fotos ao vivo — sao o que o feed do funil
            // realmente usa (quem o alvo segue + as fotos). Assim o "Testar agora"
            // responde: perfil OK? following veio? fotos vieram?
            let following = null, photos = null;
            try {
                const f = await proxyToRapidAPI('/userfollowing/', { username_or_id: probeUser }, { noCache: true });
                following = extractListLen(f);
            } catch (e) { following = null; }
            if (pk) {
                try {
                    const p = await proxyToRapidAPI('/userposts/', { userid: String(pk) }, { noCache: true });
                    photos = extractPostsLen(p);
                } catch (e) { photos = null; }
            }
            out.probe = { ok: true, durationMs: Date.now() - t0, username: probeUser, sample, following, photos };
        } catch (e) {
            out.probe = { ok: false, durationMs: Date.now() - t0, error: e.message };
        }
    } else if (!key) {
        out.probe = { ok: false, error: 'Chave RapidAPI nao configurada (RAPIDAPI_KEY_INSTA / RAPIDAPI_KEY)' };
    }

    // 1b) Probe INDEPENDENTE do fallback (Stable). Sem isso so testamos o
    // fallback quando o primario ja caiu — e um fallback quebrado (chave
    // expirada / endpoint alterado pelo fornecedor) passaria despercebido ate a
    // hora do aperto. Aqui exercitamos os dois provedores separadamente.
    if (doProbe && fallbackActive()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaStable('userinfo_username', { username: 'instagram' }, getRapidAPIFallbackKey());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.fallbackProbe = { ok: !!sample, durationMs: Date.now() - t0, host: STABLE_HOST, sample };
        } catch (e) {
            out.fallbackProbe = { ok: false, durationMs: Date.now() - t0, host: STABLE_HOST, error: e.message };
        }
    } else if (!fallbackActive()) {
        out.fallbackProbe = { ok: false, error: 'Fallback nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK ausente)' };
    }

    // 1c) Probe INDEPENDENTE do 3º provider (Real-Time).
    if (doProbe && realtimeActive()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaRealtime('userinfo_username', { username: 'instagram' }, getRealtimeKey());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.realtimeProbe = { ok: !!sample, durationMs: Date.now() - t0, host: REALTIME_HOST, sample };
        } catch (e) {
            out.realtimeProbe = { ok: false, durationMs: Date.now() - t0, host: REALTIME_HOST, error: e.message };
        }
    } else if (!realtimeActive()) {
        out.realtimeProbe = { ok: false, configured: false, error: '3o provider nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK2 ausente)' };
    }

    // 1d) Probe INDEPENDENTE do 4º provider (FlashAPI).
    if (doProbe && flashActive()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaFlash('userinfo_username', { username: 'instagram' }, getFlashKey());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.flashProbe = { ok: !!sample, durationMs: Date.now() - t0, host: FLASH_HOST, sample };
        } catch (e) {
            out.flashProbe = { ok: false, durationMs: Date.now() - t0, host: FLASH_HOST, error: e.message };
        }
    } else if (!flashActive()) {
        out.flashProbe = { ok: false, configured: false, error: '4o provider nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK3 ausente)' };
    }

    // 1e) Probe INDEPENDENTE do 5º provider (Instagram120).
    if (doProbe && insta120Active()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaInsta120('userinfo_username', { username: 'instagram' }, getInsta120Key());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.insta120Probe = { ok: !!sample, durationMs: Date.now() - t0, host: INSTA120_HOST, sample };
        } catch (e) {
            out.insta120Probe = { ok: false, durationMs: Date.now() - t0, host: INSTA120_HOST, error: e.message };
        }
    } else if (!insta120Active()) {
        out.insta120Probe = { ok: false, configured: false, error: '5o provider nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK4 ausente)' };
    }

    // 1f) Probe INDEPENDENTE do 6º provider (IG-Downloader).
    if (doProbe && igdlActive()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaIgdl('userinfo_username', { username: 'instagram' }, getIgdlKey());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.igdlProbe = { ok: !!sample, durationMs: Date.now() - t0, host: IGDL_HOST, sample };
        } catch (e) {
            out.igdlProbe = { ok: false, durationMs: Date.now() - t0, host: IGDL_HOST, error: e.message };
        }
    } else if (!igdlActive()) {
        out.igdlProbe = { ok: false, configured: false, error: '6o provider nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK5 ausente)' };
    }

    // 1g) Probe INDEPENDENTE do 7º provider (Instagram Scraper 2025).
    if (doProbe && scraper2025Active()) {
        const t0 = Date.now();
        try {
            const data = await fetchViaScraper2025('userinfo_username', { username: 'instagram' }, getScraper2025Key());
            const sample = (data && (data.username || (data.user && data.user.username))) || null;
            out.scraper2025Probe = { ok: !!sample, durationMs: Date.now() - t0, host: SCRAPER2025_HOST, sample };
        } catch (e) {
            out.scraper2025Probe = { ok: false, durationMs: Date.now() - t0, host: SCRAPER2025_HOST, error: e.message };
        }
    } else if (!scraper2025Active()) {
        out.scraper2025Probe = { ok: false, configured: false, error: '7o provider nao configurado (RAPIDAPI_KEY_INSTA_FALLBACK6 ausente)' };
    }

    // 2) Metricas historicas (external_api_logs, provider pro_social)
    try {
        const agg = async (interval) => {
            const r = await pool.query(`
                SELECT COUNT(*)::int AS calls,
                       SUM(CASE WHEN success THEN 1 ELSE 0 END)::int AS ok,
                       ROUND(AVG(duration_ms)) AS avg_ms,
                       ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)) AS p95_ms
                FROM external_api_logs
                WHERE provider = 'pro_social' AND created_at > NOW() - INTERVAL '${interval}'
            `);
            const row = r.rows[0] || {};
            const calls = row.calls || 0, ok = row.ok || 0;
            return {
                calls, ok, fail: calls - ok,
                successRate: calls ? Math.round((ok * 1000) / calls) / 10 : null,
                avgMs: row.avg_ms != null ? Number(row.avg_ms) : null,
                p95Ms: row.p95_ms != null ? Number(row.p95_ms) : null
            };
        };
        out.stats24h = await agg('24 hours');
        out.stats7d = await agg('7 days');

        const le = await pool.query(`
            SELECT MAX(created_at) FILTER (WHERE success) AS last_ok,
                   MAX(created_at) FILTER (WHERE NOT success) AS last_err
            FROM external_api_logs WHERE provider='pro_social'
        `);
        out.lastSuccessAt = le.rows[0] ? le.rows[0].last_ok : null;
        out.lastErrorAt = le.rows[0] ? le.rows[0].last_err : null;

        const errs = await pool.query(`
            SELECT COALESCE(error,'unknown') AS error, COUNT(*)::int AS count, MAX(created_at) AS last_at
            FROM external_api_logs
            WHERE provider='pro_social' AND success=false AND created_at > NOW() - INTERVAL '24 hours'
            GROUP BY COALESCE(error,'unknown') ORDER BY count DESC LIMIT 5
        `);
        out.recentErrors = errs.rows;

        const ops = await pool.query(`
            SELECT COALESCE(operation,'?') AS operation, COUNT(*)::int AS calls,
                   SUM(CASE WHEN success THEN 1 ELSE 0 END)::int AS ok,
                   ROUND(AVG(duration_ms)) AS avg_ms
            FROM external_api_logs
            WHERE provider='pro_social' AND created_at > NOW() - INTERVAL '24 hours'
            GROUP BY COALESCE(operation,'?') ORDER BY calls DESC LIMIT 20
        `);
        out.byOperation = ops.rows.map(o => ({
            operation: o.operation, calls: o.calls, ok: o.ok, fail: o.calls - o.ok,
            avgMs: o.avg_ms != null ? Number(o.avg_ms) : null,
            successRate: o.calls ? Math.round((o.ok * 1000) / o.calls) / 10 : null
        }));
    } catch (e) {
        out.statsError = e.message;
    }

    // 2b) Metricas POR PROVEDOR (todos os 4): uso, sucesso, latencia, erros e
    // saude ao vivo — pra enxergar cada API separadamente no painel.
    try {
        const PROVIDER_DEFS = [
            { tag: 'pro_social', kind: 'prosocial', label: 'Pro-Social', role: 'primário', host: PRO_SOCIAL_HOST, configured: !!getRapidAPIKey(), probe: out.probe, env: 'RAPIDAPI_KEY_INSTA' },
            { tag: 'stable_fallback', kind: 'stable', label: 'Stable', role: 'fallback 1', host: STABLE_HOST, configured: fallbackActive(), probe: out.fallbackProbe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK' },
            { tag: 'realtime_fallback2', kind: 'realtime', label: 'Real-Time', role: 'fallback 2', host: REALTIME_HOST, configured: realtimeActive(), probe: out.realtimeProbe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK2' },
            { tag: 'flash_fallback3', kind: 'flash', label: 'FlashAPI', role: 'fallback 3', host: FLASH_HOST, configured: flashActive(), probe: out.flashProbe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK3' },
            { tag: 'insta120_fallback4', kind: 'insta120', label: 'Instagram120', role: 'fallback 4', host: INSTA120_HOST, configured: insta120Active(), probe: out.insta120Probe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK4' },
            { tag: 'igdl_fallback5', kind: 'igdl', label: 'IG-Downloader', role: 'fallback 5', host: IGDL_HOST, configured: igdlActive(), probe: out.igdlProbe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK5' },
            { tag: 'scraper2025_fallback6', kind: 'scraper2025', label: 'Scraper 2025', role: 'fallback 6', host: SCRAPER2025_HOST, configured: scraper2025Active(), probe: out.scraper2025Probe, env: 'RAPIDAPI_KEY_INSTA_FALLBACK6' }
        ];
        // Ordem EFETIVA da cadeia (mesma lógica do proxy): configurados − desligados,
        // reordenados por PROVIDER_ORDER. Serve pro painel numerar #1, #2, #3…
        const _availKinds = new Set(PROVIDER_DEFS.filter(p => p.configured).map(p => p.kind));
        for (const k of PROVIDER_DISABLED) _availKinds.delete(k);
        const chainOrder = [];
        for (const k of PROVIDER_ORDER) if (_availKinds.has(k)) { chainOrder.push(k); _availKinds.delete(k); }
        for (const k of _availKinds) chainOrder.push(k);
        out.chainOrder = chainOrder;
        out.disabledKinds = Array.from(PROVIDER_DISABLED);
        out.plansAsOf = PROVIDER_PLANS_ASOF;
        out.totalMonthlyCost = Object.values(PROVIDER_PLANS).reduce((s, p) => s + (p.costMonthly || 0), 0);
        const provAgg = async (tag, interval) => {
            const r = await pool.query(
                `SELECT COUNT(*)::int AS calls,
                        SUM(CASE WHEN success THEN 1 ELSE 0 END)::int AS ok,
                        ROUND(AVG(duration_ms)) AS avg_ms,
                        ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)) AS p95_ms
                 FROM external_api_logs
                 WHERE provider = $1 AND created_at > NOW() - INTERVAL '${interval}'`, [tag]);
            const row = r.rows[0] || {};
            const calls = row.calls || 0, ok = row.ok || 0;
            return {
                calls, ok, fail: calls - ok,
                successRate: calls ? Math.round((ok * 1000) / calls) / 10 : null,
                avgMs: row.avg_ms != null ? Number(row.avg_ms) : null,
                p95Ms: row.p95_ms != null ? Number(row.p95_ms) : null
            };
        };
        out.providers = [];
        for (const pd of PROVIDER_DEFS) {
            const q = rapidQuotaByHost[pd.host] || null;
            const brk = providerBreaker.get(pd.tag);
            const plan = PROVIDER_PLANS[pd.tag] || null;
            const prov = { tag: pd.tag, kind: pd.kind, label: pd.label, role: pd.role, host: pd.host, configured: pd.configured, env: pd.env, probe: pd.probe || null,
                disabled: PROVIDER_DISABLED.has(pd.kind),
                orderPos: chainOrder.indexOf(pd.kind) >= 0 ? chainOrder.indexOf(pd.kind) + 1 : null,
                plan: plan ? { ...plan, reset: nextResetFromDay(plan.renewDay) } : null,
                breaker: (brk && brk.openUntil > Date.now()) ? { open: true, reason: brk.reason, openUntil: brk.openUntil } : { open: false },
                quota: q ? { limit: q.limit, remaining: q.remaining, usedPct: (q.limit && q.remaining != null) ? Math.round(((q.limit - q.remaining) / q.limit) * 1000) / 10 : null, updatedAt: q.updatedAt } : null };
            try {
                prov.stats24h = await provAgg(pd.tag, '24 hours');
                prov.stats7d = await provAgg(pd.tag, '7 days');
                const le = await pool.query(
                    `SELECT MAX(created_at) FILTER (WHERE success) AS last_ok,
                            MAX(created_at) FILTER (WHERE NOT success) AS last_err
                     FROM external_api_logs WHERE provider = $1`, [pd.tag]);
                prov.lastSuccessAt = le.rows[0] ? le.rows[0].last_ok : null;
                prov.lastErrorAt = le.rows[0] ? le.rows[0].last_err : null;
                const errs = await pool.query(
                    `SELECT COALESCE(error,'unknown') AS error, COUNT(*)::int AS count, MAX(created_at) AS last_at
                     FROM external_api_logs
                     WHERE provider = $1 AND success=false AND created_at > NOW() - INTERVAL '24 hours'
                     GROUP BY COALESCE(error,'unknown') ORDER BY count DESC LIMIT 4`, [pd.tag]);
                prov.recentErrors = errs.rows;
            } catch (e) { prov.statsError = e.message; }
            out.providers.push(prov);
        }
    } catch (e) {
        out.providersError = e.message;
    }

    // 3) Cache de perfis (indicador indireto de "API funcionou recentemente")
    try {
        const c = await pool.query(`SELECT COUNT(*)::int AS count, MAX(updated_at) AS last FROM insta_profile_cache`);
        out.cache = { count: c.rows[0] ? c.rows[0].count : 0, lastUpdatedAt: c.rows[0] ? c.rows[0].last : null };
    } catch (e) {
        out.cache = { count: 0, lastUpdatedAt: null, note: 'cache ainda nao inicializado' };
    }

    // 3b) Quota do plano Pro-Social (CUSTOM 400k/mês). Fonte primária: headers x-ratelimit-*
    // do RapidAPI (quota real restante). Fonte secundária: contagem dos nossos
    // logs no mês corrente (proxy do consumo, caso os headers não venham).
    try {
        const monthCalls = await pool.query(`
            SELECT COUNT(*)::int AS calls
            FROM external_api_logs
            WHERE provider IN ('pro_social','pro_social_fallback')
              AND created_at >= date_trunc('month', NOW())
        `);
        const usedThisMonth = monthCalls.rows[0] ? monthCalls.rows[0].calls : 0;
        const planLimit = parseInt(process.env.INSTA_RAPIDAPI_MONTHLY_QUOTA || '400000', 10);
        const headerLimit = rapidQuota.limit;
        const headerRemaining = rapidQuota.remaining;
        // % usado: prioriza o header (limit/remaining); senão usa nossos logs vs plano.
        let usedPct = null;
        if (headerLimit && headerRemaining != null) {
            usedPct = Math.round(((headerLimit - headerRemaining) / headerLimit) * 1000) / 10;
        } else if (planLimit) {
            usedPct = Math.round((usedThisMonth / planLimit) * 1000) / 10;
        }
        out.quota = {
            planLimit,
            headerLimit,
            headerRemaining,
            headerUpdatedAt: rapidQuota.updatedAt,
            usedThisMonth,
            usedPct,
            source: (headerLimit && headerRemaining != null) ? 'headers' : 'logs'
        };
    } catch (e) {
        out.quota = { note: 'quota indisponível: ' + e.message };
    }

    // 3b') Alertas de cota (uso >= limiar) — o admin ve o aviso ANTES do apagao.
    out.quotaAlertPct = QUOTA_ALERT_PCT;
    out.quotaAlerts = apiQuotaAlerts;
    out.quotaByHost = Object.keys(rapidQuotaByHost).map(h => ({
        host: h, label: hostLabel(h),
        limit: rapidQuotaByHost[h].limit, remaining: rapidQuotaByHost[h].remaining,
        usedPct: (rapidQuotaByHost[h].limit && rapidQuotaByHost[h].remaining != null)
            ? Math.round(((rapidQuotaByHost[h].limit - rapidQuotaByHost[h].remaining) / rapidQuotaByHost[h].limit) * 1000) / 10 : null,
        updatedAt: rapidQuotaByHost[h].updatedAt
    }));

    // 3c) Cache de respostas (economia de chamadas + fallback anti-apagão)
    const totalCacheLookups = rapidCacheStats.hits + rapidCacheStats.misses;
    let dbCacheCount = null;
    try {
        const dc = await pool.query('SELECT COUNT(*)::int AS n FROM insta_api_cache');
        dbCacheCount = dc.rows[0] ? dc.rows[0].n : null;
    } catch (e) { /* tabela ainda nao criada */ }
    out.respCache = {
        entries: rapidCache.size,
        max: RAPID_CACHE_MAX,
        ttlHours: RAPID_CACHE_TTL_MS / 3600000,
        hits: rapidCacheStats.hits,
        misses: rapidCacheStats.misses,
        staleServed: rapidCacheStats.staleServed,
        hitRate: totalCacheLookups ? Math.round((rapidCacheStats.hits * 1000) / totalCacheLookups) / 10 : null,
        // Cache persistente (Postgres): economia entre visitas/redeploys.
        db: { enabled: DB_CACHE_ENABLED, entries: dbCacheCount, hits: rapidCacheStats.dbHits, staleServed: rapidCacheStats.dbStale },
        // Coalescencia (buscas identicas em voo) + cache negativo (typos).
        coalesced: rapidCacheStats.coalesced,
        inflight: inflightRequests.size,
        negHits: rapidCacheStats.negHits,
        negEntries: negativeCache.size
    };

    // 4) Saude do funil nas ultimas 24h (taxa de perfil encontrado)
    try {
        const f = await pool.query(`
            SELECT COUNT(*)::int AS total,
                   SUM(CASE WHEN profile_found THEN 1 ELSE 0 END)::int AS found,
                   SUM(CASE WHEN is_private THEN 1 ELSE 0 END)::int AS priv
            FROM insta_stalker_leads
            WHERE created_at > NOW() - INTERVAL '24 hours'
        `);
        const row = f.rows[0] || {};
        const total = row.total || 0;
        out.funnel24h = {
            searches: total,
            profileFound: row.found || 0,
            privateCount: row.priv || 0,
            foundRate: total ? Math.round(((row.found || 0) * 1000) / total) / 10 : null
        };
    } catch (e) { /* ignore */ }

    // 5) Status consolidado
    let level = 'ok';
    if (!key) level = 'down';
    else if (out.probe && out.probe.ok === false) level = 'down';
    else if (out.stats24h && out.stats24h.calls >= 5 && out.stats24h.successRate != null && out.stats24h.successRate < 80) level = 'degraded';
    else if (out.stats24h && out.stats24h.calls >= 5 && out.stats24h.successRate != null && out.stats24h.successRate < 95) level = 'degraded';
    // Primario de pe mas uma rede de seguranca CONFIGURADA quebrou: avisa
    // (durationMs presente = o probe rodou de verdade, nao é "nao configurado").
    const probeDown = (pr) => pr && pr.ok === false && pr.durationMs != null;
    if (level === 'ok' && (probeDown(out.fallbackProbe) || probeDown(out.realtimeProbe))) level = 'degraded';
    out.status = level;

    res.json(out);
});

/**
 * GET /api/insta/provider-diag  — PROTECTED: admin.
 * Diagnostico BRUTO dos fallbacks (Real-Time e FlashAPI): faz chamadas raw
 * de userinfo + following para @instagram e devolve status HTTP + inicio do
 * corpo. Serve para descobrir por que um provider esta zerado (assinatura
 * expirada, endpoint alterado pelo fornecedor, param renomeado, etc.), sem
 * depender das mensagens sanitizadas dos adaptadores.
 */
router.get('/provider-diag', authenticateToken, async (req, res) => {
    const user = String(req.query.username || 'instagram').replace(/^@+/, '').trim() || 'instagram';
    const out = { at: new Date().toISOString(), username: user, tests: [] };

    async function rawGet(host, path, params, key) {
        const qs = new URLSearchParams(params).toString();
        const url = `https://${host}${path}${qs ? '?' + qs : ''}`;
        const t0 = Date.now();
        try {
            const r = await fetch(url, {
                method: 'GET',
                headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': host },
                timeout: 20000
            });
            const text = await r.text();
            let parsed = null; try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
            // Sinaliza se veio objeto de usuario util no corpo.
            const hasUser = !!(parsed && (parsed.username || parsed.pk || parsed.id ||
                (parsed.user && (parsed.user.username || parsed.user.pk)) ||
                (parsed.data && (parsed.data.username || parsed.data.user || parsed.data.users)) ||
                parsed.users || parsed.following));
            return { path, status: r.status, ok: r.ok, ms: Date.now() - t0, hasUser, body: text.slice(0, 600) };
        } catch (e) {
            return { path, error: e.message, ms: Date.now() - t0 };
        }
    }

    // Real-Time (fallback 2)
    if (realtimeActive()) {
        const k = getRealtimeKey();
        out.tests.push({
            provider: 'realtime', label: 'Real-Time', host: REALTIME_HOST,
            userinfo: await rawGet(REALTIME_HOST, '/v1/user_info', { username_or_id: user }, k),
            following: await rawGet(REALTIME_HOST, '/v1/user_following', { username_or_id: user, count: '50' }, k)
        });
    } else {
        out.tests.push({ provider: 'realtime', label: 'Real-Time', configured: false, note: 'RAPIDAPI_KEY_INSTA_FALLBACK2 nao definido' });
    }

    // FlashAPI (fallback 3)
    if (flashActive()) {
        const k = getFlashKey();
        out.tests.push({
            provider: 'flash', label: 'FlashAPI', host: FLASH_HOST,
            userinfo: await rawGet(FLASH_HOST, '/ig/info_username/', { user }, k)
        });
    } else {
        out.tests.push({ provider: 'flash', label: 'FlashAPI', configured: false, note: 'RAPIDAPI_KEY_INSTA_FALLBACK3 nao definido' });
    }

    // Instagram120 (fallback 4) — POST + corpo JSON { username }.
    async function rawPost120(path, bodyObj, key, host = INSTA120_HOST) {
        const t0 = Date.now();
        try {
            const payload = JSON.stringify(bodyObj);
            const r = await fetch(`https://${host}${path}`, {
                method: 'POST',
                headers: { 'x-rapidapi-key': key, 'x-rapidapi-host': host, 'Content-Type': 'application/json' },
                body: payload, timeout: 20000
            });
            const text = await r.text();
            let parsed = null; try { parsed = JSON.parse(text); } catch (e) { parsed = null; }
            const rr = parsed && parsed.result;
            const hasUser = !!(rr && (rr.username || rr.id || rr.users || (Array.isArray(rr.edges))));
            return { path, status: r.status, ok: r.ok, ms: Date.now() - t0, hasUser, body: text.slice(0, 600) };
        } catch (e) {
            return { path, error: e.message, ms: Date.now() - t0 };
        }
    }
    if (insta120Active()) {
        const k = getInsta120Key();
        out.tests.push({
            provider: 'insta120', label: 'Instagram120', host: INSTA120_HOST,
            userinfo: await rawPost120('/api/instagram/profile', { username: user }, k),
            following: await rawPost120('/api/instagram/followings', { username: user }, k)
        });
    } else {
        out.tests.push({ provider: 'insta120', label: 'Instagram120', configured: false, note: 'RAPIDAPI_KEY_INSTA_FALLBACK4 nao definido' });
    }

    // IG-Downloader (fallback 5) — mesmo formato do instagram120, host diferente.
    if (igdlActive()) {
        const k = getIgdlKey();
        out.tests.push({
            provider: 'igdl', label: 'IG-Downloader', host: IGDL_HOST,
            userinfo: await rawPost120('/api/instagram/profile', { username: user }, k, IGDL_HOST),
            following: await rawPost120('/api/instagram/followings', { username: user }, k, IGDL_HOST)
        });
    } else {
        out.tests.push({ provider: 'igdl', label: 'IG-Downloader', configured: false, note: 'RAPIDAPI_KEY_INSTA_FALLBACK5 nao definido' });
    }

    // Instagram Scraper 2025 (fallback 6) — GET ?username_or_id=, envelope {data}.
    if (scraper2025Active()) {
        const k = getScraper2025Key();
        out.tests.push({
            provider: 'scraper2025', label: 'Scraper 2025', host: SCRAPER2025_HOST,
            userinfo: await rawGet(SCRAPER2025_HOST, '/userinfo/', { username_or_id: user }, k),
            following: await rawGet(SCRAPER2025_HOST, '/userfollowing/', { username_or_id: user }, k)
        });
    } else {
        out.tests.push({ provider: 'scraper2025', label: 'Scraper 2025', configured: false, note: 'RAPIDAPI_KEY_INSTA_FALLBACK6 nao definido' });
    }

    res.json(out);
});

/**
 * GET /api/insta/stats
 * Get Insta Stalker stats for admin panel - PROTECTED: Admin only
 */
// Filtro de periodo reutilizavel: aceita ?from=YYYY-MM-DD(&to=YYYY-MM-DD) para
// um DIA especifico (from=to) ou intervalo; na ausencia, cai em ?days=N (janela
// movel). from/to sao validados por regex estrito -> seguro interpolar.
function instaDateWhere(req, col) {
    col = col || 'created_at';
    const rx = /^\d{4}-\d{2}-\d{2}$/;
    const from = rx.test(req.query.from || '') ? req.query.from : null;
    const to = rx.test(req.query.to || '') ? req.query.to : null;
    if (from && to) return `${col} >= '${from}'::date AND ${col} < ('${to}'::date + INTERVAL '1 day')`;
    if (from) return `${col} >= '${from}'::date AND ${col} < ('${from}'::date + INTERVAL '1 day')`;
    const days = parseInt(req.query.days || 30, 10) || 30;
    return `${col} >= NOW() - INTERVAL '${days} days'`;
}

router.get('/stats', authenticateToken, async (req, res) => {
    try {
        const { days = 30 } = req.query;
        const dateWhere = instaDateWhere(req);
        // Filtro de idioma (EN/ES). Vazio = todos. Aplica aos cards; o breakdown
        // by_language fica SEM filtro de propósito (sempre mostra o split completo).
        const language = (req.query.language || '').trim().toLowerCase();
        // Aceita QUALQUER idioma de 2 letras (en, es, pt, fr, it, de...). Vazio = todos.
        const langClause = /^[a-z]{2}$/.test(language) ? ` AND language = '${language}'` : '';

        // IMPORTANTE: contamos VISITANTES DISTINTOS, nao linhas. Cada busca gera
        // uma linha (e ha duplicacao historica ~4x/visitante, anterior ao fix de
        // dedup), entao COUNT(*) inflava o card "Total leads" e fazia a razao
        // contatos/leads parecer absurda. COUNT(DISTINCT visitante) alinha o card
        // com o funil (mesma chave COALESCE(visitor_id, 'id:'||id)).
        const uid = `COUNT(DISTINCT COALESCE(visitor_id, 'id:' || id::text))`;

        // Total leads (visitantes distintos)
        const totalLeads = await pool.query(`
            SELECT ${uid} as total FROM insta_stalker_leads
            WHERE ${dateWhere}${langClause}
        `);

        // Leads by language
        const byLanguage = await pool.query(`
            SELECT language, ${uid} as count
            FROM insta_stalker_leads
            WHERE ${dateWhere}
            GROUP BY language
        `);

        // Daily trend
        const dailyTrend = await pool.query(`
            SELECT DATE(created_at) as date, ${uid} as count
            FROM insta_stalker_leads
            WHERE ${dateWhere}${langClause}
            GROUP BY DATE(created_at)
            ORDER BY date DESC
        `);

        // Top searched usernames
        const topSearched = await pool.query(`
            SELECT username_searched, ${uid} as count
            FROM insta_stalker_leads
            WHERE ${dateWhere}${langClause}
            GROUP BY username_searched
            ORDER BY count DESC
            LIMIT 20
        `);

        // Contatos capturados (com email/telefone) — novo funil de lead-capture
        const withContact = await pool.query(`
            SELECT ${uid} as total FROM insta_stalker_leads
            WHERE email IS NOT NULL
              AND ${dateWhere}${langClause}
        `);

        res.json({
            total_leads: parseInt(totalLeads.rows[0]?.total || 0),
            leads_with_contact: parseInt(withContact.rows[0]?.total || 0),
            by_language: byLanguage.rows,
            daily_trend: dailyTrend.rows,
            top_searched: topSearched.rows
        });
    } catch (error) {
        console.error('Insta stats error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/funnel
 * Funil de conversao por etapa + privado/publico + conversao.
 * Query: days (default 30), source ('', 'blast', 'organic').
 * Conta visitantes distintos (por visitor_id) por etapa alcancada.
 */
router.get('/funnel', authenticateToken, async (req, res) => {
    try {
        const days = parseInt(req.query.days || 30, 10);
        const source = (req.query.source || '').trim();
        // Filtro de idioma do funil (EN vs ES). Vazio = todos. Valida estrito
        // (whitelist) -> seguro interpolar.
        const language = (req.query.language || '').trim().toLowerCase();
        const conds = [instaDateWhere(req)];
        if (source === 'blast') {
            conds.push(`(utm_campaign = 'insta_launch' OR utm_source ILIKE 'email_blast%')`);
        } else if (source === 'organic') {
            conds.push(`(utm_campaign IS DISTINCT FROM 'insta_launch' AND (utm_source IS NULL OR utm_source NOT ILIKE 'email_blast%'))`);
        }
        // Aceita QUALQUER idioma de 2 letras (en, es, pt, fr, it, de...). Vazio = todos.
        if (/^[a-z]{2}$/.test(language)) {
            conds.push(`language = '${language}'`);
        }
        const where = 'WHERE ' + conds.join(' AND ');
        // Chave de visitante distinto (fallback p/ id quando visitor_id nulo).
        const uid = `COALESCE(visitor_id, 'id:' || id::text)`;

        // Contagem por etapa usa furthest_step_rank (etapa mais avancada alcancada),
        // garantindo funil monotonico: quem chega numa etapa necessariamente passou
        // pelas anteriores (o /step faz backfill dos timestamps anteriores).
        // "contacts" (email preenchido) e uma metrica separada, NAO uma etapa.
        // IMPORTANTE: um visitante gera VARIAS linhas (cada busca faz INSERT novo;
        // lookup que falha e leads de afiliado ficam com is_private NULL). Se
        // contarmos "DISTINCT visitante FILTER (is_private IS NULL)" direto, o
        // mesmo visitante entra em privado E em "sem info" ao mesmo tempo (baldes
        // se somam a mais que o total). Por isso COLAPSAMOS para 1 status por
        // visitante primeiro (CTE per_visitor) e so entao contamos — assim
        // privado + publico + sem-info = total, de verdade.
        const q = await pool.query(`
            WITH per_visitor AS (
                SELECT ${uid} AS v,
                       MAX(COALESCE(furthest_step_rank, 1))       AS max_rank,
                       BOOL_OR(is_private = true)                 AS any_private,
                       BOOL_OR(is_private = false)                AS any_public,
                       BOOL_OR(is_private IS NOT NULL)            AS has_privacy,
                       BOOL_OR(profile_found = true)              AS any_found,
                       BOOL_OR(profile_found = false)             AS any_not_found,
                       BOOL_OR(email IS NOT NULL)                 AS has_email,
                       BOOL_OR(converted = true)                  AS conv
                FROM insta_stalker_leads ${where}
                GROUP BY ${uid}
            )
            SELECT
              COUNT(*)                                                          AS searches,
              COUNT(*) FILTER (WHERE max_rank >= 2)                             AS analyzing,
              COUNT(*) FILTER (WHERE max_rank >= 3)                             AS feed,
              COUNT(*) FILTER (WHERE max_rank >= 4)                             AS direct,
              COUNT(*) FILTER (WHERE max_rank >= 5)                             AS lead_capture,
              COUNT(*) FILTER (WHERE max_rank >= 6)                             AS cta,
              COUNT(*) FILTER (WHERE max_rank >= 7)                             AS checkout,
              COUNT(*) FILTER (WHERE has_email)                                 AS contacts,
              COUNT(*) FILTER (WHERE conv)                                      AS conversions,
              COUNT(*) FILTER (WHERE any_found)                                 AS profile_found,
              COUNT(*) FILTER (WHERE any_not_found AND NOT any_found)           AS profile_not_found,
              COUNT(*) FILTER (WHERE any_private)                               AS private_count,
              COUNT(*) FILTER (WHERE any_public AND NOT any_private)            AS public_count,
              COUNT(*) FILTER (WHERE NOT has_privacy)                           AS privacy_unknown,
              COUNT(*) FILTER (WHERE conv AND any_private)                      AS conv_private,
              COUNT(*) FILTER (WHERE conv AND any_public AND NOT any_private)   AS conv_public
            FROM per_visitor
        `);
        const r = q.rows[0] || {};
        const n = (k) => parseInt(r[k] || 0, 10);

        const steps = [
            { key: 'searches',     label: 'Buscas (@)',        count: n('searches') },
            { key: 'analyzing',    label: 'Análise (penetração)', count: n('analyzing') },
            { key: 'feed',         label: 'Feed',              count: n('feed') },
            { key: 'direct',       label: 'Direct',            count: n('direct') },
            { key: 'lead_capture', label: 'Lead-capture',      count: n('lead_capture') },
            { key: 'cta',          label: 'CTA (oferta)',      count: n('cta') },
            { key: 'checkout',     label: 'Checkout',          count: n('checkout') },
            { key: 'conversions',  label: 'Compra',            count: n('conversions') },
        ];

        res.json({
            success: true,
            days, source, language,
            steps,
            contacts: n('contacts'),
            profile: {
                found: n('profile_found'),
                not_found: n('profile_not_found'),
                private: n('private_count'),
                public: n('public_count'),
                unknown: n('privacy_unknown'),
            },
            conversion_by_privacy: {
                private_conversions: n('conv_private'),
                public_conversions: n('conv_public'),
                private_rate: n('private_count') ? +((n('conv_private') / n('private_count')) * 100).toFixed(2) : 0,
                public_rate: n('public_count') ? +((n('conv_public') / n('public_count')) * 100).toFixed(2) : 0,
            },
        });
    } catch (error) {
        console.error('Insta funnel error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/campaigns
 * Desempenho do trafego PAGO (Meta Ads) agrupado por campanha / conjunto / anuncio.
 * As UTMs dos anuncios vem no formato "nome|id" (utm_campaign, utm_medium=adset,
 * utm_content=ad; utm_term=placement). Parseamos nome e id p/ exibir no painel.
 * PROTEGIDO: admin only.
 */
router.get('/campaigns', authenticateToken, async (req, res) => {
    try {
        const days = parseInt(req.query.days || 30, 10);
        const level = ({ campaign: 'utm_campaign', adset: 'utm_medium', ad: 'utm_content', placement: 'utm_term' })[req.query.level] || 'utm_campaign';
        const uid = `COALESCE(visitor_id, 'id:' || id::text)`;

        // So trafego pago e nao-disparo, com o nivel escolhido preenchido.
        const q = await pool.query(`
            SELECT
              COALESCE(NULLIF(split_part(${level}, '|', 1), ''), '(sem nome)')             AS name,
              NULLIF(split_part(${level}, '|', 2), '')                                     AS ref_id,
              COUNT(DISTINCT ${uid})                                                       AS visitors,
              COUNT(DISTINCT ${uid}) FILTER (WHERE COALESCE(furthest_step_rank,1) >= 6)    AS cta,
              COUNT(DISTINCT ${uid}) FILTER (WHERE COALESCE(furthest_step_rank,1) >= 7)    AS checkout,
              COUNT(DISTINCT ${uid}) FILTER (WHERE email IS NOT NULL)                       AS contacts,
              COUNT(DISTINCT ${uid}) FILTER (WHERE converted = true)                        AS conversions,
              COUNT(DISTINCT ${uid}) FILTER (WHERE is_private = true)                       AS private_count,
              COUNT(DISTINCT ${uid}) FILTER (WHERE is_private = false)                      AS public_count
            FROM insta_stalker_leads
            WHERE ${instaDateWhere(req)}
              AND (utm_campaign IS DISTINCT FROM 'insta_launch' AND (utm_source IS NULL OR utm_source NOT ILIKE 'email_blast%'))
              AND (fbc IS NOT NULL OR utm_medium ~* '(cpc|ppc|paid)' OR utm_source ~* '(facebook|instagram|meta|^fb$|^ig$|fb_|ig_)')
              AND ${level} IS NOT NULL AND ${level} <> ''
            GROUP BY ${level}
            ORDER BY visitors DESC
            LIMIT 300
        `);

        const rows = q.rows.map((r) => {
            const visitors = parseInt(r.visitors || 0, 10);
            const conversions = parseInt(r.conversions || 0, 10);
            return {
                name: r.name,
                ref_id: r.ref_id || null,
                visitors,
                cta: parseInt(r.cta || 0, 10),
                checkout: parseInt(r.checkout || 0, 10),
                contacts: parseInt(r.contacts || 0, 10),
                conversions,
                private_count: parseInt(r.private_count || 0, 10),
                public_count: parseInt(r.public_count || 0, 10),
                conv_rate: visitors ? +((conversions / visitors) * 100).toFixed(2) : 0,
            };
        });

        const totals = rows.reduce((a, r) => {
            a.visitors += r.visitors; a.cta += r.cta; a.checkout += r.checkout;
            a.contacts += r.contacts; a.conversions += r.conversions;
            return a;
        }, { visitors: 0, cta: 0, checkout: 0, contacts: 0, conversions: 0 });
        totals.conv_rate = totals.visitors ? +((totals.conversions / totals.visitors) * 100).toFixed(2) : 0;

        res.json({ success: true, days, level: req.query.level || 'campaign', rows, totals });
    } catch (error) {
        console.error('Insta campaigns error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/leads
 * Lista paginada de leads do funil de Instagram COM contato (name/email/phone)
 * para o painel admin. PROTEGIDO: admin only. Separado dos leads do ZapSpy.
 */
router.get('/leads', authenticateToken, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
        const offset = (page - 1) * limit;
        const search = (req.query.search || '').trim();
        const onlyContact = req.query.only_contact === '1' || req.query.only_contact === 'true';

        const source = (req.query.source || '').trim(); // '', 'blast', 'organic'

        const where = [];
        const params = [];
        if (onlyContact) where.push(`email IS NOT NULL`);
        // Origem do lead:
        //  - blast   : veio do disparo de email (insta_launch / email_blast*)
        //  - paid     : nao-blast + sinal de trafego pago (fbc/fbclid ou utm de Meta)
        //  - organic  : nao-blast e sem sinal de pago
        // fbc so e setado quando ha fbclid na URL -> forte sinal de clique de anuncio Meta.
        const NOT_BLAST = `(utm_campaign IS DISTINCT FROM 'insta_launch' AND (utm_source IS NULL OR utm_source NOT ILIKE 'email_blast%'))`;
        const IS_PAID = `(fbc IS NOT NULL OR utm_medium ~* '(cpc|ppc|paid)' OR utm_source ~* '(facebook|instagram|meta|^fb$|^ig$|fb_|ig_)')`;
        if (source === 'blast') {
            where.push(`(utm_campaign = 'insta_launch' OR utm_source ILIKE 'email_blast%')`);
        } else if (source === 'paid') {
            where.push(`${NOT_BLAST} AND ${IS_PAID}`);
        } else if (source === 'organic') {
            where.push(`${NOT_BLAST} AND NOT ${IS_PAID}`);
        }
        // Idioma do funil (isola por público): en, es, pt, fr, it, de... Vazio = todos.
        const langF = (req.query.language || '').trim().toLowerCase();
        if (/^[a-z]{2}$/.test(langF)) where.push(`language = '${langF}'`);
        if (search) {
            params.push(`%${search}%`);
            const p = `$${params.length}`;
            where.push(`(email ILIKE ${p} OR name ILIKE ${p} OR phone ILIKE ${p} OR username_searched ILIKE ${p})`);
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

        const totalQ = await pool.query(`SELECT COUNT(*) AS total FROM insta_stalker_leads ${whereSql}`, params);
        const total = parseInt(totalQ.rows[0]?.total || 0);

        const listParams = params.slice();
        listParams.push(limit); listParams.push(offset);
        const rows = await pool.query(`
            SELECT id, username_searched, name, email, phone, target_gender,
                   country, country_code, city, state, language,
                   converted, converted_at, contact_captured_at, created_at,
                   utm_source, utm_medium, utm_campaign, utm_content, fbc,
                   is_private, profile_found
            FROM insta_stalker_leads
            ${whereSql}
            ORDER BY created_at DESC
            LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
        `, listParams);

        res.json({
            leads: rows.rows,
            pagination: { page, limit, total, pages: Math.ceil(total / limit) }
        });
    } catch (error) {
        console.error('Insta leads list error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/insta/leads/export
 * Exporta os leads do funil de Instagram em CSV. PROTEGIDO: admin only.
 */
router.get('/leads/export', authenticateToken, async (req, res) => {
    try {
        const onlyContact = req.query.only_contact === '1' || req.query.only_contact === 'true';
        const source = (req.query.source || '').trim();
        const conds = [];
        if (onlyContact) conds.push('email IS NOT NULL');
        const _NOT_BLAST = `(utm_campaign IS DISTINCT FROM 'insta_launch' AND (utm_source IS NULL OR utm_source NOT ILIKE 'email_blast%'))`;
        const _IS_PAID = `(fbc IS NOT NULL OR utm_medium ~* '(cpc|ppc|paid)' OR utm_source ~* '(facebook|instagram|meta|^fb$|^ig$|fb_|ig_)')`;
        if (source === 'blast') conds.push(`(utm_campaign = 'insta_launch' OR utm_source ILIKE 'email_blast%')`);
        else if (source === 'paid') conds.push(`${_NOT_BLAST} AND ${_IS_PAID}`);
        else if (source === 'organic') conds.push(`${_NOT_BLAST} AND NOT ${_IS_PAID}`);
        const _langF = (req.query.language || '').trim().toLowerCase();
        if (/^[a-z]{2}$/.test(_langF)) conds.push(`language = '${_langF}'`);
        const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const rows = await pool.query(`
            SELECT created_at, name, email, phone, username_searched, target_gender,
                   country, city, state, language, converted, utm_source, utm_medium, utm_campaign
            FROM insta_stalker_leads ${whereSql}
            ORDER BY created_at DESC
            LIMIT 10000
        `);
        const headers = ['created_at', 'name', 'email', 'phone', 'username_searched', 'target_gender', 'country', 'city', 'state', 'language', 'converted', 'utm_source', 'utm_medium', 'utm_campaign'];
        const esc = (v) => {
            if (v === null || v === undefined) return '';
            const s = String(v).replace(/"/g, '""');
            return /[",\n]/.test(s) ? `"${s}"` : s;
        };
        const csv = [headers.join(',')]
            .concat(rows.rows.map(r => headers.map(h => esc(r[h])).join(',')))
            .join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="insta-leads-${Date.now()}.csv"`);
        res.send(csv);
    } catch (error) {
        console.error('Insta leads export error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

/**
 * POST /api/insta/leads/reset
 * Limpa dados inflados do funil (testes internos). PROTEGIDO: admin only.
 * NAO mexe em email_dispatch_log/assets do disparo (pra nao reenviar).
 *   mode 'test' (default): apaga tudo que NAO veio atribuido ao disparo
 *                          (mantem os leads reais com utm do email_blast).
 *   mode 'all'           : apaga TODOS os leads do funil.
 */
router.post('/leads/reset', authenticateToken, async (req, res) => {
    try {
        const mode = (req.body?.mode || 'test').toLowerCase();
        let result;
        // Limpeza pontual por username (ex.: linhas de teste 'dedup_probe').
        // So apaga o(s) username(s) exato(s) informado(s) — nunca leads reais.
        if (mode === 'username') {
            const names = Array.isArray(req.body?.usernames) ? req.body.usernames : [req.body?.username];
            const clean = names.filter(Boolean).map(String);
            if (clean.length === 0) {
                return res.status(400).json({ success: false, error: 'username(s) required' });
            }
            result = await pool.query(
                `DELETE FROM insta_stalker_leads WHERE username_searched = ANY($1) AND email IS NULL AND converted IS NOT TRUE`,
                [clean]
            );
            const deleted = result.rowCount || 0;
            console.log(`🧹 Insta leads reset (mode=username): ${deleted} linhas removidas (${clean.join(', ')})`);
            return res.json({ success: true, mode, deleted });
        }
        if (mode === 'all') {
            result = await pool.query(`DELETE FROM insta_stalker_leads`);
        } else {
            // NULL-safe: linhas sem utm (testes internos) tambem entram.
            result = await pool.query(`
                DELETE FROM insta_stalker_leads
                WHERE utm_campaign IS DISTINCT FROM 'insta_launch'
                  AND (utm_source IS NULL OR utm_source NOT ILIKE 'email_blast%')
            `);
        }
        const deleted = result.rowCount || 0;
        console.log(`🧹 Insta leads reset (mode=${mode}): ${deleted} linhas removidas`);
        res.json({ success: true, mode, deleted });
    } catch (error) {
        console.error('Insta leads reset error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

/**
 * GET /api/insta/geo-locations
 * Generate suspicious locations near the visitor's real city.
 *
 * Each location has a plausible name (hotel/bar/lounge/motel) localized to the
 * user's language and a lat/lon offset within ~1-12 km of the visitor's IP geo,
 * so a real map can render pins near them. The set is deterministic per
 * (city + searched_username) so reloads show the same pins.
 *
 * Query params:
 *   - lang        : 'en' | 'es' (defaults to 'en')
 *   - target      : Instagram @ being investigated (used as deterministic seed)
 *   - count       : 4-12 (default 7)
 *   - target_gender : 'male' | 'female' (optional, biases place vibe)
 */
router.get('/geo-locations', async (req, res) => {
    try {
        const ip = getClientIP(req);
        const _rawLang = (req.query.lang || 'en').toLowerCase();
        const lang = _rawLang.startsWith('es') ? 'es'
            : _rawLang.startsWith('pt') ? 'pt'
            : _rawLang.startsWith('fr') ? 'fr'
            : _rawLang.startsWith('it') ? 'it'
            : _rawLang.startsWith('de') ? 'de'
            : 'en';
        const target = String(req.query.target || '').replace(/[^\w._-]/g, '').slice(0, 50) || 'anon';
        const count = Math.max(4, Math.min(12, parseInt(req.query.count, 10) || 7));

        const geo = await getDetailedGeoFromIP(ip);
        const fallbackCity = { es: 'Tu ciudad', pt: 'Sua cidade', fr: 'Votre ville', it: 'La tua città', de: 'Deine Stadt' }[lang] || 'Your area';
        const city = (geo && geo.city) || fallbackCity;
        const state = (geo && geo.state) || '';
        const country = (geo && geo.country_code) || '';
        const userLat = (geo && geo.latitude) || null;
        const userLon = (geo && geo.longitude) || null;
        const tz = (geo && geo.timezone) || null;

        // ── Deterministic PRNG (mulberry32) seeded by city + target ──
        const seedStr = `${city}|${target}|${country}`;
        let seed = 0;
        for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
        function rand() {
            seed = (seed + 0x6D2B79F5) >>> 0;
            let t = seed;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        }
        const pick = (arr) => arr[Math.floor(rand() * arr.length)];

        const PLACE_TEMPLATES = {
            en: [
                { type: 'hotel', icons: ['🏨'], names: ['Royal {city} Hotel', 'Sunset Plaza Hotel', '{city} Boutique Hotel', 'Grand Imperial Suites', 'Crystal {city} Inn'] },
                { type: 'motel', icons: ['🏩'], names: ['{city} Motor Inn', 'Roadside Express Motel', 'Sunset Motel', 'Downtown Motor Lodge'] },
                { type: 'bar', icons: ['🍸'], names: ['Sunset Lounge', 'Midnight Bar', 'The Velvet Room', '{city} Speakeasy', 'Skyline Rooftop'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['The Hidden Bistro', 'Downtown Grill', 'Riverside Kitchen', 'Old Harbor Tavern'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Neon Nightclub', 'Pulse {city}', 'After Hours Lounge'] },
                { type: 'address', icons: ['📍'], names: ['Unknown Address', 'Private Residence', 'Apt. Building'] }
            ],
            es: [
                { type: 'hotel', icons: ['🏨'], names: ['Hotel Real {city}', 'Hotel Plaza Sol', 'Hotel Boutique {city}', 'Suites Imperiales', 'Hotel Crystal {city}'] },
                { type: 'motel', icons: ['🏩'], names: ['Auto Hotel {city}', 'Motel Express', 'Motel Sol', 'Motel del Centro'] },
                { type: 'bar', icons: ['🍸'], names: ['Lounge Sol', 'Bar Medianoche', 'La Sala Privada', 'Speakeasy {city}', 'Terraza Skyline'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['Bistró Secreto', 'Parrilla del Centro', 'Cocina del Río', 'Taberna del Puerto'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Discoteca Neón', 'Pulse {city}', 'Lounge After Hours'] },
                { type: 'address', icons: ['📍'], names: ['Dirección Desconocida', 'Residencia Privada', 'Edificio Apt.'] }
            ],
            pt: [
                { type: 'hotel', icons: ['🏨'], names: ['Hotel Real {city}', 'Hotel Plaza Sol', 'Hotel Boutique {city}', 'Suítes Imperiais', 'Hotel Crystal {city}'] },
                { type: 'motel', icons: ['🏩'], names: ['Motel {city}', 'Motel Express', 'Motel Sol', 'Motel do Centro'] },
                { type: 'bar', icons: ['🍸'], names: ['Lounge Sol', 'Bar Meia-Noite', 'A Sala Privê', 'Speakeasy {city}', 'Terraço Skyline'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['Bistrô Secreto', 'Grill do Centro', 'Cozinha à Beira-Rio', 'Taberna do Porto'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Balada Neon', 'Pulse {city}', 'Lounge After Hours'] },
                { type: 'address', icons: ['📍'], names: ['Endereço Desconhecido', 'Residência Privada', 'Prédio Res.'] }
            ],
            fr: [
                { type: 'hotel', icons: ['🏨'], names: ['Hôtel Royal {city}', 'Hôtel Plaza Sunset', 'Hôtel Boutique {city}', 'Suites Impériales', 'Hôtel Crystal {city}'] },
                { type: 'motel', icons: ['🏩'], names: ['Motel {city}', 'Motel Express', 'Motel Sunset', 'Motel du Centre'] },
                { type: 'bar', icons: ['🍸'], names: ['Lounge Sunset', 'Bar Minuit', 'Le Salon Privé', 'Speakeasy {city}', 'Terrasse Skyline'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['Le Bistro Caché', 'Grill du Centre', 'Cuisine au Bord de l\'Eau', 'Taverne du Port'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Boîte Néon', 'Pulse {city}', 'Lounge After Hours'] },
                { type: 'address', icons: ['📍'], names: ['Adresse Inconnue', 'Résidence Privée', 'Immeuble Rés.'] }
            ],
            it: [
                { type: 'hotel', icons: ['🏨'], names: ['Hotel Reale {city}', 'Hotel Plaza Sole', 'Hotel Boutique {city}', 'Suite Imperiali', 'Hotel Crystal {city}'] },
                { type: 'motel', icons: ['🏩'], names: ['Motel {city}', 'Motel Express', 'Motel Sole', 'Motel del Centro'] },
                { type: 'bar', icons: ['🍸'], names: ['Lounge Tramonto', 'Bar Mezzanotte', 'La Sala Privé', 'Speakeasy {city}', 'Terrazza Skyline'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['Il Bistrò Nascosto', 'Grill del Centro', 'Cucina sul Fiume', 'Taverna del Porto'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Discoteca Neon', 'Pulse {city}', 'Lounge After Hours'] },
                { type: 'address', icons: ['📍'], names: ['Indirizzo Sconosciuto', 'Residenza Privata', 'Edificio Res.'] }
            ],
            de: [
                { type: 'hotel', icons: ['🏨'], names: ['Hotel Royal {city}', 'Hotel Plaza Sonne', 'Boutique-Hotel {city}', 'Imperial Suites', 'Crystal Hotel {city}'] },
                { type: 'motel', icons: ['🏩'], names: ['Motel {city}', 'Motel Express', 'Motel Sonne', 'Motel Zentrum'] },
                { type: 'bar', icons: ['🍸'], names: ['Lounge Sunset', 'Mitternachtsbar', 'Der Private Salon', 'Speakeasy {city}', 'Skyline-Terrasse'] },
                { type: 'restaurant', icons: ['🍽️'], names: ['Das Versteckte Bistro', 'Grill im Zentrum', 'Küche am Fluss', 'Hafentaverne'] },
                { type: 'club', icons: ['🎶'], names: ['Club Eclipse', 'Neon-Nachtclub', 'Pulse {city}', 'After-Hours-Lounge'] },
                { type: 'address', icons: ['📍'], names: ['Unbekannte Adresse', 'Privatwohnung', 'Wohngebäude'] }
            ]
        };

        const TAGS = {
            en: { latenight: '🌙 LATE NIGHT', frequent: '🔥 FREQUENT', hidden: '👻 HIDDEN', weekend: '🍷 WEEKEND', recent: '⚡ RECENT' },
            es: { latenight: '🌙 NOCHE', frequent: '🔥 FRECUENTE', hidden: '👻 OCULTO', weekend: '🍷 FIN DE SEMANA', recent: '⚡ RECIENTE' },
            pt: { latenight: '🌙 MADRUGADA', frequent: '🔥 FREQUENTE', hidden: '👻 OCULTO', weekend: '🍷 FIM DE SEMANA', recent: '⚡ RECENTE' },
            fr: { latenight: '🌙 NUIT', frequent: '🔥 FRÉQUENT', hidden: '👻 CACHÉ', weekend: '🍷 WEEK-END', recent: '⚡ RÉCENT' },
            it: { latenight: '🌙 NOTTE', frequent: '🔥 FREQUENTE', hidden: '👻 NASCOSTO', weekend: '🍷 WEEKEND', recent: '⚡ RECENTE' },
            de: { latenight: '🌙 NACHTS', frequent: '🔥 HÄUFIG', hidden: '👻 VERBORGEN', weekend: '🍷 WOCHENENDE', recent: '⚡ AKTUELL' }
        };
        // Recencia VAGA de proposito: nunca fixamos dia exato ("hoje"/"ontem"/
        // "fim de semana passado"). O alvo pode ter estado com o lead nesse dia
        // exato -> quebraria a credibilidade. Usamos janelas amplas e padroes.
        const LAST_SEEN = {
            en: ['Seen recently', 'Seen in recent weeks', 'Recurring activity', 'Frequent visits', 'Seen this month', 'Recurring pattern'],
            es: ['Visto recientemente', 'Visto en las últimas semanas', 'Actividad recurrente', 'Visitas frecuentes', 'Visto este mes', 'Patrón recurrente'],
            pt: ['Visto recentemente', 'Visto nas últimas semanas', 'Atividade recorrente', 'Visitas frequentes', 'Visto este mês', 'Padrão recorrente'],
            fr: ['Vu récemment', 'Vu ces dernières semaines', 'Activité récurrente', 'Visites fréquentes', 'Vu ce mois-ci', 'Schéma récurrent'],
            it: ['Visto di recente', 'Visto nelle ultime settimane', 'Attività ricorrente', 'Visite frequenti', 'Visto questo mese', 'Schema ricorrente'],
            de: ['Kürzlich gesehen', 'In den letzten Wochen gesehen', 'Wiederkehrende Aktivität', 'Häufige Besuche', 'Diesen Monat gesehen', 'Wiederkehrendes Muster']
        };

        const templates = PLACE_TEMPLATES[lang];
        const tagSet = TAGS[lang];
        const lastSeenSet = LAST_SEEN[lang];

        // Distribution: 1 hotel, 1 motel, 1 bar, 1 club, 1 restaurant, 1 address, then random
        const distribution = ['hotel', 'motel', 'bar', 'club', 'restaurant', 'address'];
        const usedNames = new Set();
        const locations = [];

        for (let i = 0; i < count; i++) {
            const typeWanted = distribution[i] || pick(distribution);
            const tpl = templates.find(t => t.type === typeWanted) || pick(templates);

            let name;
            for (let attempt = 0; attempt < 5; attempt++) {
                name = pick(tpl.names).replace('{city}', city);
                if (!usedNames.has(name)) break;
            }
            usedNames.add(name);

            // Random angle (0-2π) and distance (0.4 km - 12 km)
            const angle = rand() * Math.PI * 2;
            const distanceKm = 0.4 + rand() * 11.6;
            let lat = null, lon = null, distanceLabel = null;
            if (userLat != null && userLon != null) {
                const dLat = (distanceKm / 111) * Math.sin(angle);
                const dLon = (distanceKm / (111 * Math.cos(userLat * Math.PI / 180))) * Math.cos(angle);
                lat = +(userLat + dLat).toFixed(6);
                lon = +(userLon + dLon).toFixed(6);
                distanceLabel = distanceKm < 1
                    ? `${Math.round(distanceKm * 1000)}m`
                    : `${distanceKm.toFixed(1)} km`;
            }

            // Visit hour: 60% late-night (00-04), 25% evening (21-23), 15% afternoon
            const r = rand();
            let hour;
            if (r < 0.60) hour = Math.floor(rand() * 5);
            else if (r < 0.85) hour = 21 + Math.floor(rand() * 3);
            else hour = 14 + Math.floor(rand() * 6);
            const minute = Math.floor(rand() * 60);
            const timeLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

            const visits = 1 + Math.floor(rand() * 11);
            const tagPool = [];
            if (hour < 5) tagPool.push(tagSet.latenight);
            if (visits >= 6) tagPool.push(tagSet.frequent);
            if (typeWanted === 'address') tagPool.push(tagSet.hidden);
            if (rand() < 0.20) tagPool.push(tagSet.weekend);
            if (lastSeenSet[0] && rand() < 0.15) tagPool.push(tagSet.recent);

            locations.push({
                id: `loc_${i}_${Math.floor(rand() * 100000)}`,
                type: typeWanted,
                icon: pick(tpl.icons),
                name,
                lat, lon,
                visits,
                last_seen: pick(lastSeenSet),
                time_seen: timeLabel,
                distance_label: distanceLabel,
                tags: tagPool,
                blurred: i >= 2
            });
        }

        res.json({
            success: true,
            geo: {
                city,
                state,
                country_code: country,
                lat: userLat,
                lon: userLon,
                timezone: tz,
                has_real_geo: userLat != null && userLon != null
            },
            locations
        });
    } catch (error) {
        console.error('Insta geo-locations error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// CACHE PROPRIO DE PERFIS PUBLICOS
// Quando um perfil e buscado enquanto PUBLICO, guardamos um snapshot
// (following/followers/posts). Se o mesmo perfil for buscado depois ja
// PRIVADO (a API bloqueia), servimos o snapshot. So armazena dado publico
// que ja vimos — nada de "furar" perfil privado. Melhor esforco: nunca
// derruba o funil se o banco falhar.
// ══════════════════════════════════════════════════════════════
let _instaCacheTableReady = false;
async function ensureInstaCacheTable() {
    if (_instaCacheTableReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS insta_profile_cache (
            username VARCHAR(255) PRIMARY KEY,
            userid VARCHAR(64),
            is_private BOOLEAN DEFAULT false,
            data JSONB,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
    `);
    _instaCacheTableReady = true;
}

/**
 * GET /api/insta/cache-profile?username=...
 * Retorna o snapshot publico salvo (se existir).
 */
router.get('/cache-profile', async (req, res) => {
    try {
        const username = String(req.query.username || '').replace(/^@+/, '').trim().toLowerCase();
        if (!username) return res.status(400).json({ found: false, error: 'username required' });
        await ensureInstaCacheTable();
        const r = await pool.queryRetry(
            'SELECT data, updated_at FROM insta_profile_cache WHERE username = $1',
            [username]
        );
        if (!r.rows.length) return res.json({ found: false });
        return res.json({ found: true, data: r.rows[0].data, updated_at: r.rows[0].updated_at });
    } catch (e) {
        console.error('cache-profile GET error:', e.message);
        return res.json({ found: false });
    }
});

/**
 * POST /api/insta/cache-profile
 * Salva/atualiza snapshot de um perfil PUBLICO (com conteudo real).
 */
router.post('/cache-profile', async (req, res) => {
    try {
        const b = req.body || {};
        const username = String(b.username || '').replace(/^@+/, '').trim().toLowerCase();
        if (!username) return res.status(400).json({ saved: false, error: 'username required' });

        const following = Array.isArray(b.following) ? b.following : [];
        const followers = Array.isArray(b.followers) ? b.followers : [];
        const posts = Array.isArray(b.posts) ? b.posts : [];

        // So guarda snapshot com conteudo REAL (perfil publico). Nunca sobrescreve
        // um snapshot bom com um vazio.
        if (!following.length && !followers.length && !posts.length) {
            return res.json({ saved: false, reason: 'empty' });
        }

        const data = {
            following: following.slice(0, 80),
            followers: followers.slice(0, 80),
            posts: posts.slice(0, 24),
            tagged_count: parseInt(b.tagged_count || 0, 10) || 0,
            profile: b.profile || null
        };

        await ensureInstaCacheTable();
        await pool.queryRetry(`
            INSERT INTO insta_profile_cache (username, userid, is_private, data, updated_at)
            VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
            ON CONFLICT (username) DO UPDATE SET
                userid = EXCLUDED.userid,
                is_private = EXCLUDED.is_private,
                data = EXCLUDED.data,
                updated_at = CURRENT_TIMESTAMP
        `, [username, String(b.userid || ''), !!b.is_private, JSON.stringify(data)]);

        return res.json({ saved: true });
    } catch (e) {
        console.error('cache-profile POST error:', e.message);
        return res.json({ saved: false, error: e.message });
    }
});

module.exports = router;
