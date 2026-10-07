/**
 * Admin routes for cloaking system monitoring and control
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');
const { checkVPNProxy } = require('../services/geolocation');
const appSettings = require('../services/app-settings');
const https = require('https');

let cloakingMiddleware = null;

function setCloakingMiddleware(mw) {
    cloakingMiddleware = mw;
}

// GET /api/admin/cloaking — view status & stats
//
// Returns BOTH:
//   - in-memory session counters (allowed/blocked/byReason/recent*) — these
//     reset on every server restart and are useful as a "live tail"
//   - today: persisted totals from cloaking_daily_stats for CURRENT_DATE,
//     after a forced flush so the in-memory pending delta is included.
//     The admin UI uses "today" for the big top cards so they don't reset
//     to 0 every time we redeploy.
router.get('/', authenticateToken, requireAdmin, async (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }
    const base = cloakingMiddleware.getStats();
    let today = null;
    try {
        if (typeof cloakingMiddleware.flushNow === 'function') {
            try { await cloakingMiddleware.flushNow(); } catch {}
        }
        const r = await pool.query(`
            SELECT
                COALESCE(allowed, 0)::int        AS allowed,
                COALESCE(blocked, 0)::int        AS blocked,
                COALESCE(bot_count, 0)::int      AS bot_count,
                COALESCE(desktop_count, 0)::int  AS desktop_count,
                COALESCE(country_count, 0)::int  AS country_count,
                COALESCE(lost_signal, 0)::int    AS lost_signal,
                COALESCE(fp_offer_headless, 0)::int AS fp_offer_headless,
                COALESCE(fp_offer_clean, 0)::int    AS fp_offer_clean,
                COALESCE(by_reason, '{}'::jsonb) AS by_reason,
                COALESCE(lost_by_reason, '{}'::jsonb) AS lost_by_reason,
                updated_at
            FROM cloaking_daily_stats
            WHERE date = (now() AT TIME ZONE 'America/Sao_Paulo')::date
        `);
        const row = r.rows[0] || { allowed: 0, blocked: 0, bot_count: 0, desktop_count: 0, country_count: 0, lost_signal: 0, fp_offer_headless: 0, fp_offer_clean: 0, by_reason: {}, lost_by_reason: {}, updated_at: null };
        // by_reason tem o mapa completo desde 4/set. Antes disso só existiam as
        // três colunas, então dias antigos caem no fallback e ficam incompletos —
        // é isso que fazia "blocked" não fechar com a soma dos motivos.
        const mapa = row.by_reason && Object.keys(row.by_reason).length
            ? row.by_reason
            : { bot: row.bot_count, desktop: row.desktop_count, country: row.country_count };
        const somaMotivos = Object.values(mapa).reduce((a, n) => a + Number(n || 0), 0);
        today = {
            allowed: row.allowed,
            blocked: row.blocked,
            lostSignal: row.lost_signal,
            lostByReason: row.lost_by_reason || {},
            fpOffer: { headless: row.fp_offer_headless, clean: row.fp_offer_clean },
            byReason: mapa,
            // Quanto do bloqueio do dia ainda está sem motivo atribuído.
            semMotivo: Math.max(0, row.blocked - somaMotivos),
            updated_at: row.updated_at,
        };
    } catch (err) {
        console.error('cloaking/today error:', err.message);
    }
    res.json({ ...base, today });
});

// GET /api/admin/cloaking/dims?days=30 — breakdown por domínio/funil/país
// agregado no período (datas em fuso BRT). Persistido em cloaking_daily_dims.
router.get('/dims', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    try {
        if (cloakingMiddleware && typeof cloakingMiddleware.flushNow === 'function') {
            try { await cloakingMiddleware.flushNow(); } catch {}
        }
        const r = await pool.query(`
            SELECT dim, dim_key,
                   SUM(allowed)::bigint AS allowed,
                   SUM(blocked)::bigint AS blocked
              FROM cloaking_daily_dims
             WHERE date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - ($1::int - 1)
             GROUP BY dim, dim_key
        `, [days]);
        const out = { domain: [], funnel: [], country: [] };
        for (const row of r.rows) {
            if (!out[row.dim]) continue;
            out[row.dim].push({ key: row.dim_key, allowed: Number(row.allowed), blocked: Number(row.blocked) });
        }
        for (const k of Object.keys(out)) out[k].sort((a, b) => (b.allowed + b.blocked) - (a.allowed + a.blocked));
        res.json({ days, dims: out });
    } catch (err) {
        // tabela ainda não existe (sem tráfego pós-deploy) → devolve vazio
        res.json({ days, dims: { domain: [], funnel: [], country: [] } });
    }
});

// GET /api/admin/cloaking/health-check — bate em cada domínio de anúncio como o
// crawler do Meta (facebookexternalhit) e confirma que a white responde: HTTP 200
// + contém "CyberShield" + canonical do próprio host (coerência domínio<->white).
function fetchWhite(host) {
    return new Promise((resolve) => {
        const started = Date.now();
        const req = https.request({
            host, port: 443, path: '/whatsapp/en/', method: 'GET',
            headers: {
                'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
                'Accept': 'text/html'
            },
            timeout: 8000
        }, (r) => {
            let body = '';
            r.on('data', (c) => { if (body.length < 120000) body += c; });
            r.on('end', () => {
                const ms = Date.now() - started;
                const cyber = /CyberShield/i.test(body);
                const canonical = new RegExp('rel=["\']canonical["\'][^>]*' + host.replace(/[.]/g, '\\.')).test(body)
                    || body.indexOf('https://' + host + '/cybershield') !== -1;
                const familyguard = /fg-stage|familyguard/i.test(body);
                resolve({ host, status: r.statusCode, ms, cyber, canonical, familyguard, size: body.length,
                    ok: r.statusCode === 200 && cyber && !familyguard });
            });
        });
        req.on('timeout', () => { req.destroy(); resolve({ host, status: 0, ms: Date.now() - started, ok: false, error: 'timeout' }); });
        req.on('error', (e) => resolve({ host, status: 0, ms: Date.now() - started, ok: false, error: e.message }));
        req.end();
    });
}

// GET /api/admin/cloaking/ml-shadow?days=7 — cloaker que aprende (modo sombra):
// compara a decisão do modelo vs a do cloaker e mostra rótulos (venda/bot).
router.get('/ml-shadow', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
    try {
        const cloakML = require('../services/cloak-ml');
        try { await cloakML.flush(); } catch (_) {}
        const stats = await cloakML.shadowStats(days);
        res.json({ days, stats });
    } catch (err) {
        res.json({ days, stats: null, error: err.message });
    }
});

router.get('/health-check', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const set = new Set();
        try {
            const base = cloakingMiddleware ? cloakingMiddleware.getStats() : {};
            (base.cloakDomains || []).forEach((d) => { if (d && d.includes('.')) set.add(String(d).toLowerCase().replace(/^www\./, '')); });
        } catch (_) {}
        try {
            const gd = require('../services/gestor-domains');
            if (gd && typeof gd.list === 'function') {
                gd.list().forEach((e) => (e.hosts || []).forEach((h) => set.add(String(h).toLowerCase().replace(/^www\./, ''))));
            }
        } catch (_) {}
        // remove hosts internos/gestores que não são domínio de anúncio
        const hosts = [...set].filter((h) => h && !h.startsWith('go.') && h.includes('.'));
        if (!hosts.length) return res.json({ results: [] });
        const results = await Promise.all(hosts.map(fetchWhite));
        res.json({ checkedAt: new Date().toISOString(), results });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/cloaking/toggle — enable/disable
router.post('/toggle', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }

    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'Body must include { enabled: true|false }' });
    }

    cloakingMiddleware.toggle(enabled);
    console.log(`🛡️ Cloaking ${enabled ? 'ENABLED' : 'DISABLED'} by admin`);
    res.json({ success: true, enabled });
});

// POST /api/admin/cloaking/reset — reset session stats (in-memory only)
router.post('/reset', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }

    cloakingMiddleware.resetStats();
    console.log('🛡️ Cloaking session stats reset by admin');
    res.json({ success: true, message: 'Session stats reset' });
});

// GET /api/admin/cloaking/filters — get current filter states
router.get('/filters', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware || !cloakingMiddleware.getFilters) {
        return res.json({ error: 'Cloaking filters not initialized' });
    }
    res.json({ filters: cloakingMiddleware.getFilters() });
});

// POST /api/admin/cloaking/filters — toggle individual filters
// Body: { filter: 'adspy'|'referrer'|'ratelimit'|'datacenter'|'vpn', enabled: true|false }
router.post('/filters', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware || !cloakingMiddleware.setFilter) {
        return res.json({ error: 'Cloaking filters not initialized' });
    }

    const { filter, enabled } = req.body;
    const validFilters = ['adspy', 'referrer', 'ratelimit', 'datacenter', 'vpn', 'clickid', 'headers'];
    
    if (!filter || !validFilters.includes(filter)) {
        return res.status(400).json({ 
            error: `Invalid filter. Must be one of: ${validFilters.join(', ')}` 
        });
    }
    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
    }

    const success = cloakingMiddleware.setFilter(filter, enabled);
    if (success) {
        res.json({ 
            success: true, 
            filter, 
            enabled, 
            filters: cloakingMiddleware.getFilters() 
        });
    } else {
        res.status(400).json({ error: 'Failed to set filter' });
    }
});

// POST /api/admin/cloaking/reset-all — reset ALL stats (session + database history)
router.post('/reset-all', authenticateToken, requireAdmin, async (req, res) => {
    try {
        // Reset in-memory session stats
        if (cloakingMiddleware) {
            cloakingMiddleware.resetStats();
        }
        
        // Delete all history from database
        const result = await pool.query(`DELETE FROM cloaking_daily_stats`);
        
        console.log(`🛡️ Cloaking ALL stats reset by admin (${result.rowCount} days deleted from DB)`);
        res.json({ 
            success: true, 
            message: 'All stats reset',
            daysDeleted: result.rowCount 
        });
    } catch (err) {
        console.error('cloaking/reset-all error:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/cloaking/history?days=30 — historic daily counters
router.get('/history', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    try {
        // Force a flush so today's bucket is up-to-date
        if (cloakingMiddleware && typeof cloakingMiddleware.flushNow === 'function') {
            try { await cloakingMiddleware.flushNow(); } catch {}
        }
        const r = await pool.query(`
            SELECT
                date::text AS date,
                allowed::int AS allowed,
                blocked::int AS blocked,
                bot_count::int AS bot_count,
                desktop_count::int AS desktop_count,
                country_count::int AS country_count,
                COALESCE(lost_signal, 0)::int AS lost_signal,
                COALESCE(by_reason, '{}'::jsonb) AS by_reason,
                COALESCE(lost_by_reason, '{}'::jsonb) AS lost_by_reason
            FROM cloaking_daily_stats
            WHERE date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - ($1::int - 1)
            ORDER BY date ASC
        `, [days]);

        // Fill missing days with zeros so chart is contiguous (datas em fuso BRT)
        const map = new Map(r.rows.map(row => [row.date, row]));
        const out = [];
        const spTodayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
        const base = new Date(spTodayIso + 'T00:00:00Z');
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(base);
            d.setUTCDate(base.getUTCDate() - i);
            const iso = d.toISOString().slice(0, 10);
            out.push(map.get(iso) || {
                date: iso,
                allowed: 0,
                blocked: 0,
                by_reason: {},
                lost_by_reason: {},
                bot_count: 0,
                desktop_count: 0,
                country_count: 0,
                lost_signal: 0
            });
        }

        // Motivos de "proteção" (bloqueio correto) vs "revisar" (possível lead real).
        const PROT = new Set(['datacenter', 'desktop', 'vpn', 'country', 'prefetch']);
        const totals = out.reduce((acc, row) => {
            acc.allowed += row.allowed;
            acc.blocked += row.blocked;
            acc.bot += row.bot_count;
            acc.desktop += row.desktop_count;
            acc.country += row.country_count;
            acc.lost += (row.lost_signal || 0);
            for (const [k, v] of Object.entries(row.lost_by_reason || {})) {
                if (PROT.has(k)) acc.lostProtection += (+v || 0); else acc.lostReview += (+v || 0);
            }
            // robô do Meta: fica fora da aprovação "real" (não é visitante)
            acc.meta += Number((row.by_reason && row.by_reason.meta_ip) || 0);
            return acc;
        }, { allowed: 0, blocked: 0, bot: 0, desktop: 0, country: 0, lost: 0, meta: 0, lostReview: 0, lostProtection: 0 });

        res.json({ days, history: out, totals });
    } catch (err) {
        console.error('cloaking/history error:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/cloaking/test-vpn?ip=x.x.x.x — test VPN detection for an IP
router.get('/test-vpn', authenticateToken, requireAdmin, async (req, res) => {
    const testIP = req.query.ip;
    if (!testIP) {
        // Use requester's IP if not provided
        const forwarded = req.headers['x-forwarded-for'];
        const clientIP = forwarded ? forwarded.split(',')[0].trim() : req.ip;
        return res.json({ error: 'Provide ?ip=x.x.x.x or your IP is: ' + clientIP });
    }
    
    try {
        console.log(`🔍 Testing VPN detection for IP: ${testIP}`);
        const result = await checkVPNProxy(testIP);
        console.log(`🔍 VPN check result for ${testIP}:`, JSON.stringify(result));
        res.json({ 
            ip: testIP, 
            result,
            wouldBlock: {
                vpn: result.proxy === true,
                datacenter: result.hosting === true
            }
        });
    } catch (err) {
        console.error('test-vpn error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ── White-page pool / strategy / mode (runtime-editable, DB-persisted) ──
function parseList(input) {
    if (Array.isArray(input)) return input.map(s => String(s).trim()).filter(Boolean);
    return String(input || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
}

// GET /api/admin/cloaking/white-config
router.get('/white-config', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware || !cloakingMiddleware.getWhiteConfig) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }
    res.json(cloakingMiddleware.getWhiteConfig());
});

// POST /api/admin/cloaking/white-config  Body: { urls, strategy, mode }
router.post('/white-config', authenticateToken, requireAdmin, async (req, res) => {
    if (!cloakingMiddleware || !cloakingMiddleware.setWhiteConfig) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }
    const { urls, strategy, mode } = req.body || {};
    const validStrategies = ['random', 'rotate', 'domain'];
    const validModes = ['redirect', 'inline'];
    if (strategy && !validStrategies.includes(String(strategy).toLowerCase())) {
        return res.status(400).json({ error: `strategy must be one of: ${validStrategies.join(', ')}` });
    }
    if (mode && !validModes.includes(String(mode).toLowerCase())) {
        return res.status(400).json({ error: `mode must be one of: ${validModes.join(', ')}` });
    }
    const list = urls !== undefined ? parseList(urls) : undefined;
    try {
        const applied = cloakingMiddleware.setWhiteConfig({ urls: list, strategy, mode });
        if (list !== undefined) await appSettings.set('cloaking_white_urls', list.join('\n'));
        if (strategy) await appSettings.set('cloaking_white_strategy', String(strategy).toLowerCase());
        if (mode) await appSettings.set('cloaking_white_mode', String(mode).toLowerCase());
        console.log(`🛡️ White config saved by admin (${applied.urls.length} url(s), ${applied.strategy}, ${applied.mode})`);
        res.json({ success: true, ...applied });
    } catch (err) {
        console.error('white-config error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/admin/cloaking/front-domains
router.get('/front-domains', authenticateToken, requireAdmin, (req, res) => {
    res.json({
        defaults: req.app.locals.frontDomainDefaults || [],
        runtime: appSettings.getList('front_domains'),
    });
});

// POST /api/admin/cloaking/front-domains  Body: { domains }
router.post('/front-domains', authenticateToken, requireAdmin, async (req, res) => {
    const list = parseList((req.body || {}).domains).map(s => s.toLowerCase());
    try {
        await appSettings.set('front_domains', list.join(','));
        console.log(`🌐 Front domains saved by admin (${list.length}): ${list.join(', ')}`);
        res.json({ success: true, runtime: list, defaults: req.app.locals.frontDomainDefaults || [] });
    } catch (err) {
        console.error('front-domains error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

const gestorDomains = require('../services/gestor-domains');
const pixelPool = require('../services/cloak-pixel-pool');

// GET /api/admin/cloaking/pixel-pool — pool de pixels por BM (token mascarado) + hosts ativos
router.get('/pixel-pool', authenticateToken, requireAdmin, (req, res) => {
    res.json({ pool: pixelPool.listMasked(), hosts: pixelPool.hosts() });
});

// POST /api/admin/cloaking/pixel-pool  Body: { pool: [{id,name,token}], hosts?: [..] }
router.post('/pixel-pool', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const b = req.body || {};
        const out = await pixelPool.save(Array.isArray(b.pool) ? b.pool : [], Array.isArray(b.hosts) ? b.hosts : undefined);
        console.log(`🎯 Pool de pixels salvo: ${out.pool.length} pixel(s); hosts ativos: ${out.hosts.join(', ')}`);
        res.json({ success: true, pool: pixelPool.listMasked(), hosts: out.hosts });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Token de CAPI nunca volta inteiro pro navegador: só os 4 últimos.
function maskPixel(p) {
    if (!p) return null;
    const t = String(p.token || '');
    return { id: p.id, name: p.name || '', token: t ? '••••' + t.slice(-4) : '', hasToken: !!t };
}

// GET /api/admin/cloaking/gestor-domains
router.get('/gestor-domains', authenticateToken, requireAdmin, (req, res) => {
    res.json({ gestores: gestorDomains.list().map(e => ({ ...e, pixel: maskPixel(e.pixel) })) });
});

// POST /api/admin/cloaking/gestor-domains
// Body: { gestores: [{ gestor, nome?, hosts: [..], rotas?: [..], codes: { PADRAO: DO_GESTOR }, pixel?: { id, name, token } }] }
// Token vazio ou mascarado (••••xxxx) = mantém o token salvo daquele gestor, desde
// que o pixel.id não tenha mudado (pixel novo exige token novo).
router.post('/gestor-domains', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const incoming = Array.isArray((req.body || {}).gestores) ? req.body.gestores : null;
        if (!incoming) return res.status(400).json({ error: 'gestores precisa ser uma lista' });
        const atual = new Map(gestorDomains.list().map(e => [e.gestor, e]));
        for (const e of incoming) {
            if (!e || !e.pixel || !e.pixel.id) continue;
            const tok = String(e.pixel.token || '').trim();
            if (tok && !tok.startsWith('••••')) continue;
            const prev = atual.get(String(e.gestor || '').trim().toLowerCase());
            if (prev && prev.pixel && prev.pixel.id === String(e.pixel.id).trim() && prev.pixel.token) {
                e.pixel.token = prev.pixel.token;
            } else {
                e.pixel.token = '';
            }
        }
        const saved = await gestorDomains.save(incoming);
        console.log(`🎯 Domínios de gestor salvos: ${saved.map(g => `${g.gestor}=${g.hosts.join('/')}(${Object.keys(g.codes).length} códigos${g.pixel ? ', pixel ' + g.pixel.id : ''})`).join(', ')}`);
        res.json({ success: true, gestores: saved.map(e => ({ ...e, pixel: maskPixel(e.pixel) })) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/admin/cloaking/gestor-domains/test-pixel  Body: { id, token, gestor? }
// Valida o token de CAPI do jeito CERTO: manda um evento de teste pro endpoint
// de eventos do pixel (/{id}/events). Token de CAPI envia eventos mas não lê o
// objeto do pixel — por isso /{id}?fields=name dava "Missing Permission" à toa.
// Sem token no body, usa o token já salvo do gestor informado.
router.post('/gestor-domains/test-pixel', authenticateToken, requireAdmin, async (req, res) => {
    const id = String((req.body || {}).id || '').trim();
    let tok = String((req.body || {}).token || '').trim();
    if (!/^\d{10,20}$/.test(id)) return res.status(400).json({ ok: false, error: 'ID do pixel inválido' });
    if (!tok || tok.startsWith('••••')) {
        const g = gestorDomains.list().find(e => e.gestor === String((req.body || {}).gestor || '').trim().toLowerCase());
        tok = (g && g.pixel && g.pixel.id === id && g.pixel.token) || '';
    }
    if (!tok) return res.status(400).json({ ok: false, error: 'Informe o token do pixel' });
    const { FB_API_VERSION } = require('../config');
    const _extId = require('crypto').createHash('sha256').update('capi_pixel_test').digest('hex');
    const payload = JSON.stringify({
        data: [{
            event_name: 'PageView',
            event_time: Math.floor(Date.now() / 1000),
            action_source: 'website',
            event_source_url: 'https://go.zappdetect.com/',
            event_id: 'capi_test_' + Date.now(),
            user_data: { external_id: _extId, client_user_agent: 'capi-pixel-test' }
        }],
        test_event_code: String((req.body || {}).testCode || '').trim() || undefined
    });
    const path = `/${FB_API_VERSION}/${id}/events?access_token=${encodeURIComponent(tok)}`;
    const out = await new Promise((resolve) => {
        const r = https.request({ host: 'graph.facebook.com', path, method: 'POST', timeout: 8000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, (resp) => {
            let body = '';
            resp.on('data', (c) => { body += c; });
            resp.on('end', () => {
                let j = null; try { j = JSON.parse(body); } catch (_) {}
                if (resp.statusCode === 200 && j && typeof j.events_received !== 'undefined') resolve({ ok: true, events_received: j.events_received });
                else resolve({ ok: false, error: (j && j.error && j.error.message) || ('HTTP ' + resp.statusCode) });
            });
        });
        r.on('timeout', () => { r.destroy(); resolve({ ok: false, error: 'timeout no Graph API' }); });
        r.on('error', (e) => resolve({ ok: false, error: e.message }));
        r.write(payload); r.end();
    });
    res.json(out);
});

// GET /api/admin/cloaking/disabled-hosts — hosts com cloaking DESLIGADO
router.get('/disabled-hosts', authenticateToken, requireAdmin, (req, res) => {
    res.json({ runtime: appSettings.getList('cloak_disabled_hosts') });
});

// POST /api/admin/cloaking/disabled-hosts  Body: { hosts }
router.post('/disabled-hosts', authenticateToken, requireAdmin, async (req, res) => {
    const list = parseList((req.body || {}).hosts).map(s => s.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
    try {
        await appSettings.set('cloak_disabled_hosts', list.join(','));
        console.log(`🚫 cloaking DESLIGADO nos hosts: ${list.join(', ') || '(nenhum)'}`);
        res.json({ success: true, runtime: list });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

const cloakBypass = require('../services/cloak-bypass-token');

// GET /api/admin/cloaking/bypass — token atual, para copiar
router.get('/bypass', authenticateToken, requireAdmin, (req, res) => {
    res.json(cloakBypass.status());
});

// POST /api/admin/cloaking/bypass/rotate — gera outro agora e grava na Render
router.post('/bypass/rotate', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const out = await cloakBypass.rotate('painel');
        res.json({ success: true, ...out });
    } catch (err) {
        console.error('cloak bypass rotate:', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = { router, setCloakingMiddleware };
