'use strict';

/**
 * admin-campaign-intel
 * ====================
 *
 * API de leitura/ação do painel de inteligência de campanha. Serve a caixa-preta
 * (timeline + série de métricas), o mapa de vendas, a curva de escala e o
 * copiloto. Tudo protegido por admin/slug_manager.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');
const ci = require('../services/campaign-intelligence');
const scale = require('../services/campaign-scale');
const copilot = require('../services/campaign-copilot');

function requireSlugOrAdmin(req, res, next) {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'slug_manager')) return next();
    return res.status(403).json({ error: 'Acesso negado' });
}

// Status do coletor (última rodada) + config do copiloto.
router.get('/api/admin/intel/status', authenticateToken, requireSlugOrAdmin, (_req, res) => {
    res.json({ poll: ci.lastPollStatus(), copilot: copilot.config() });
});

// Força uma rodada de coleta agora (útil pra testar sem esperar o cron).
router.post('/api/admin/intel/poll', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try { res.json(await ci.pollOnce()); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

// Lista de campanhas com a última foto conhecida (base da tabela do painel).
router.get('/api/admin/intel/campaigns', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ci.ensureSchema();
        const r = await pool.query(`
            SELECT DISTINCT ON (meta_object_id)
                meta_object_id, campaign_meta_id, our_campaign_id, name, status,
                daily_budget_cents, lifetime_budget_cents, spend_cents, revenue_cents,
                purchases, initiate_checkout, cpa_cents, cost_per_ic_cents, roas, captured_at
            FROM campaign_metric_snapshots
            WHERE meta_level = 'campaign'
            ORDER BY meta_object_id, captured_at DESC
        `);
        const campaigns = r.rows.map(c => ({
            meta_object_id: c.meta_object_id,
            campaign_meta_id: c.campaign_meta_id,
            our_campaign_id: c.our_campaign_id,
            name: c.name,
            status: c.status,
            daily_budget: c.daily_budget_cents != null ? +(c.daily_budget_cents / 100).toFixed(2) : null,
            spend: c.spend_cents != null ? +(c.spend_cents / 100).toFixed(2) : null,
            revenue: c.revenue_cents != null ? +(c.revenue_cents / 100).toFixed(2) : null,
            purchases: c.purchases,
            ic: c.initiate_checkout,
            cpa: c.cpa_cents != null ? +(c.cpa_cents / 100).toFixed(2) : null,
            cost_per_ic: c.cost_per_ic_cents != null ? +(c.cost_per_ic_cents / 100).toFixed(2) : null,
            roas: c.roas,
            last_seen: c.captured_at,
        }));
        res.json({ campaigns });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Timeline de um objeto: eventos (livro-razão) do mais novo pro mais antigo.
router.get('/api/admin/intel/timeline/:metaObjectId', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ci.ensureSchema();
        const r = await pool.query(
            `SELECT created_at, event_type, field, old_value, new_value, delta_cents, source, actor, detail
               FROM campaign_events WHERE meta_object_id = $1
              ORDER BY created_at DESC LIMIT 500`, [req.params.metaObjectId]);
        const events = r.rows.map(e => ({
            at: e.created_at, type: e.event_type, field: e.field,
            old: e.old_value, new: e.new_value,
            delta: e.delta_cents != null ? +(e.delta_cents / 100).toFixed(2) : null,
            source: e.source, actor: e.actor, detail: e.detail,
        }));
        res.json({ events });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Série temporal de métricas de um objeto (pro gráfico).
router.get('/api/admin/intel/series/:metaObjectId', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ci.ensureSchema();
        const days = Math.max(1, Math.min(90, parseInt(req.query.days) || 30));
        const r = await pool.query(
            `SELECT captured_at, daily_budget_cents, spend_cents, purchases, initiate_checkout,
                    cpa_cents, cost_per_ic_cents, cpm_cents, roas, checkout_conversion, icr
               FROM campaign_metric_snapshots
              WHERE meta_object_id = $1 AND captured_at >= NOW() - ($2 || ' days')::interval
              ORDER BY captured_at ASC`, [req.params.metaObjectId, String(days)]);
        const points = r.rows.map(p => ({
            at: p.captured_at,
            daily_budget: p.daily_budget_cents != null ? +(p.daily_budget_cents / 100).toFixed(2) : null,
            spend: p.spend_cents != null ? +(p.spend_cents / 100).toFixed(2) : null,
            purchases: p.purchases, ic: p.initiate_checkout,
            cpa: p.cpa_cents != null ? +(p.cpa_cents / 100).toFixed(2) : null,
            cost_per_ic: p.cost_per_ic_cents != null ? +(p.cost_per_ic_cents / 100).toFixed(2) : null,
            cpm: p.cpm_cents != null ? +(p.cpm_cents / 100).toFixed(2) : null,
            roas: p.roas, checkout_conversion: p.checkout_conversion, icr: p.icr,
        }));
        res.json({ points });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Curva de escala / ponto de saturação de um objeto.
router.get('/api/admin/intel/scale/:metaObjectId', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ci.ensureSchema();
        const days = parseInt(req.query.days) || 30;
        res.json(await scale.saturationCurve(req.params.metaObjectId, days));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Mapa de vendas: país/src/hora/dia/produto num intervalo de dias.
router.get('/api/admin/intel/map', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ci.ensureSchema();
        const days = Math.max(1, Math.min(90, parseInt(req.query.days) || 14));
        const r = await pool.query(
            `SELECT dimension, key, SUM(orders)::int AS orders, SUM(revenue_cents)::bigint AS revenue_cents
               FROM campaign_breakdowns_daily
              WHERE day >= (CURRENT_DATE - ($1 || ' days')::interval)
              GROUP BY dimension, key`, [String(days)]);
        const out = {};
        for (const row of r.rows) {
            (out[row.dimension] = out[row.dimension] || []).push({
                key: row.key, orders: row.orders,
                revenue: row.revenue_cents ? +(Number(row.revenue_cents) / 100).toFixed(2) : 0,
            });
        }
        for (const dim of Object.keys(out)) out[dim].sort((a, b) => b.orders - a.orders);
        res.json({ days, map: out });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Copiloto: mudar orçamento diário (dry-run por padrão).
router.post('/api/admin/intel/action/budget', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { metaObjectId, campaignMetaId, name, ourCampaignId, currentDailyCents, newDailyCents, dashboardId } = req.body || {};
        if (!metaObjectId || !newDailyCents) return res.status(400).json({ error: 'metaObjectId e newDailyCents obrigatórios' });
        const out = await copilot.setDailyBudget({
            dashboardId, metaObjectId, campaignMetaId, name, ourCampaignId,
            currentDailyCents, newDailyCents,
            actor: (req.user && req.user.email) || 'painel', source: 'painel',
        });
        res.status(out.ok ? 200 : 400).json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Copiloto: pausar / reativar (dry-run por padrão).
router.post('/api/admin/intel/action/status', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { metaObjectId, campaignMetaId, name, ourCampaignId, currentStatus, status, dashboardId } = req.body || {};
        if (!metaObjectId || !status) return res.status(400).json({ error: 'metaObjectId e status obrigatórios' });
        const out = await copilot.setStatus({
            dashboardId, metaObjectId, campaignMetaId, name, ourCampaignId, currentStatus, status,
            actor: (req.user && req.user.email) || 'painel', source: 'painel',
        });
        res.status(out.ok ? 200 : 400).json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Monitor de COMPRA (Purchase) do CAPI em produção ──────────────────────────
// Lê capi_purchase_logs (gravado pelo postback da PerfectPay/Monetizze). Mostra a
// taxa real de sucesso da Compra no Meta, por pixel/idioma/dia, + qualidade de
// match. Isso NÃO existia num endpoint de leitura; serve o painel /painel-capi.
router.get('/api/admin/intel/capi-purchases', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days) || 3, 1), 60);
        const iv = `${days} days`;

        const summary = await pool.query(`
            SELECT
                COUNT(*)::int AS total,
                SUM(CASE WHEN capi_success THEN 1 ELSE 0 END)::int AS success,
                COALESCE(SUM(fb_events_received), 0)::int AS events_received,
                SUM(CASE WHEN has_email THEN 1 ELSE 0 END)::int AS with_email,
                SUM(CASE WHEN has_fbc THEN 1 ELSE 0 END)::int AS with_fbc,
                SUM(CASE WHEN has_fbp THEN 1 ELSE 0 END)::int AS with_fbp,
                SUM(CASE WHEN has_country THEN 1 ELSE 0 END)::int AS with_country,
                SUM(CASE WHEN lead_found THEN 1 ELSE 0 END)::int AS lead_found
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL
        `, [iv]);

        const byDay = await pool.query(`
            SELECT DATE(created_at) AS day,
                   COUNT(*)::int AS total,
                   SUM(CASE WHEN capi_success THEN 1 ELSE 0 END)::int AS success
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL
            GROUP BY DATE(created_at) ORDER BY day DESC
        `, [iv]);

        const byPixel = await pool.query(`
            SELECT COALESCE(pixel_id,'(nenhum)') AS pixel_id,
                   COALESCE(pixel_name,'') AS pixel_name,
                   COUNT(*)::int AS total,
                   SUM(CASE WHEN capi_success THEN 1 ELSE 0 END)::int AS success
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL
            GROUP BY pixel_id, pixel_name ORDER BY total DESC
        `, [iv]);

        const byLang = await pool.query(`
            SELECT COALESCE(funnel_language,'?') AS lang,
                   COUNT(*)::int AS total,
                   SUM(CASE WHEN capi_success THEN 1 ELSE 0 END)::int AS success
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL
            GROUP BY funnel_language ORDER BY total DESC
        `, [iv]);

        const failures = await pool.query(`
            SELECT transaction_id, product, value, currency, funnel_language, funnel_source,
                   pixel_id, pixel_name, match_method, capi_success, fb_events_received,
                   has_email, has_fbc, has_fbp, has_country, lead_found, created_at
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL AND capi_success = false
            ORDER BY created_at DESC LIMIT 40
        `, [iv]);

        const recent = await pool.query(`
            SELECT transaction_id, product, value, currency, funnel_language, funnel_source,
                   pixel_id, pixel_name, match_method, capi_success, fb_events_received,
                   has_email, has_fbc, has_fbp, has_country, lead_found, created_at
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - $1::INTERVAL
            ORDER BY created_at DESC LIMIT 40
        `, [iv]);

        res.json({
            days,
            summary: summary.rows[0] || {},
            byDay: byDay.rows,
            byPixel: byPixel.rows,
            byLanguage: byLang.rows,
            failures: failures.rows,
            recent: recent.rows,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── Funil por FUNIL × IDIOMA (Gram + Zap) ─────────────────────────────────────
// Gram (Instagram) sai de insta_stalker_leads (furthest_step_rank); Zap (WhatsApp)
// sai de funnel_events (funnel='whatsapp-<lang>'). Aceita ?days=N ou ?from&to
// (YYYY-MM-DD) pra comparar antes/depois. Serve o painel /painel-funil.
// Topo do Gram (quiz + confirmar perfil) — vem de funnel_events (insta-<lang>),
// porque a linha em insta_stalker_leads só nasce na busca. É um sub-funil próprio
// (mesmo visitor_id), medido separado do funil principal pra não misturar bases.
// EPOCH do tracking padronizado: só contamos eventos a partir deste instante
// (começo limpo com o vocabulário canônico). Override via env FUNNEL_TRACK_EPOCH.
const FUNNEL_EPOCH = process.env.FUNNEL_TRACK_EPOCH || '2026-10-20T05:25:00Z';

// SÓ contamos tráfego do domínio do PRODUTOR (zapstalker.com) — as campanhas do
// Pablo no Meta Ads. Afiliados/outros (tryfidelo.com, go.zappdetect.com, etc.)
// rodam o MESMO código do funil, então filtramos pelo host na page_url para o
// painel bater com os números do Gerenciador de Anúncios. Override: FUNNEL_TRACK_HOST.
const FUNNEL_HOST = (process.env.FUNNEL_TRACK_HOST || 'zapstalker.com').replace(/[^a-z0-9.\-]/gi, '');
const FUNNEL_HOST_SQL = `(page_url ILIKE '%//${FUNNEL_HOST}/%' OR page_url ILIKE '%//www.${FUNNEL_HOST}/%')`;

// VOCABULÁRIO CANÔNICO (zspy-stage.js) — fonte única, lê tudo de funnel_events.
// Os estágios abaixo são EXATAMENTE os que o zspy-stage dispara nos 2 funis.
const GRAM_STEPS = [
    // No Gram, 'entrada' (load) e 'quiz_descobrir' (quiz 1) disparam juntos — o
    // quiz abre com a página. Então o TOPO do Gram é o quiz 1 (evita etapa dupla).
    { key: 'quiz_descobrir', label: 'Entrada (abriu)' },
    { key: 'quiz_invisivel', label: 'Escolheu gênero' },
    { key: 'alvo', label: 'Digitou @ (start)' },
    { key: 'confirmacao', label: 'Confirmou perfil' },
    { key: 'analise', label: 'Análise' },
    { key: 'previa', label: 'Prévia (direct)' },
    { key: 'captura_view', label: 'Captura (viu)' },
    { key: 'captura', label: 'Captura (enviou)' },
    { key: 'oferta', label: 'Oferta (CTA)' },
    { key: 'checkout', label: 'Checkout' },
    { key: 'compra', label: 'Compra aprovada' },
];
// Zap é fluxo de PÁGINA ÚNICA (phone.html faz gênero→número→análise), depois
// conversas.html e cta-unified.html. NÃO há página de captura/email no fluxo real
// (account.html é só um redirect condicional do CTA, não uma etapa).
const ZAP_STEPS = [
    { key: 'entrada', label: 'Entrada (abriu)' },
    { key: 'quiz_genero', label: 'Gênero' },
    { key: 'alvo', label: 'Número (digitou)' },
    { key: 'analise', label: 'Análise' },
    { key: 'previa', label: 'Conversas' },
    { key: 'desbloqueio', label: 'Desbloqueou' },
    { key: 'oferta', label: 'Oferta (CTA)' },
    { key: 'plano', label: 'Plano' },
    { key: 'checkout', label: 'Checkout' },
    { key: 'compra', label: 'Compra aprovada' },
];

// Filtro de período com fuso de BRASÍLIA (America/Sao_Paulo), presets ricos e
// precisão de hora/minuto no modo personalizado. As comparações convertem o
// LIMITE p/ timestamptz (não a coluna) → o índice de created_at continua valendo.
const BRT = 'America/Sao_Paulo';
function intelDateClause(req) {
    const q = req.query || {};
    // datas ou datetime-local (YYYY-MM-DD ou YYYY-MM-DDTHH:MM), interpretadas como BRT
    const rx = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;
    const from = rx.test(q.from || '') ? q.from : null;
    const to = rx.test(q.to || '') ? q.to : null;
    const nowBrt = `(now() AT TIME ZONE '${BRT}')`;                 // "agora" em hora de parede BRT
    const toUtc = (wall) => `((${wall}) AT TIME ZONE '${BRT}')`;    // hora de parede BRT -> timestamptz
    const dayStart = toUtc(`date_trunc('day', ${nowBrt})`);
    const weekStart = toUtc(`date_trunc('week', ${nowBrt})`);       // semana começa na segunda
    const monthStart = toUtc(`date_trunc('month', ${nowBrt})`);

    if (from && to) {
        const fU = toUtc(`'${from.replace('T', ' ')}'::timestamp`);
        const tWall = to.length > 10 ? `'${to.replace('T', ' ')}'::timestamp` : `('${to}'::timestamp + interval '1 day')`;
        const tU = toUtc(tWall);
        return { clause: `created_at >= ${fU} AND created_at < ${tU}`, params: [], label: `${from.replace('T', ' ')} → ${to.replace('T', ' ')}` };
    }
    const preset = String(q.preset || '').toLowerCase();
    switch (preset) {
        case 'hoje': return { clause: `created_at >= ${dayStart}`, params: [], label: 'hoje' };
        case 'ontem': return { clause: `created_at >= ${dayStart} - interval '1 day' AND created_at < ${dayStart}`, params: [], label: 'ontem' };
        case 'semana': return { clause: `created_at >= ${weekStart}`, params: [], label: 'esta semana' };
        case 'semana_passada': return { clause: `created_at >= ${weekStart} - interval '7 days' AND created_at < ${weekStart}`, params: [], label: 'semana passada' };
        case 'mes': return { clause: `created_at >= ${monthStart}`, params: [], label: 'este mês' };
        case 'mes_passado': return { clause: `created_at >= ${monthStart} - interval '1 month' AND created_at < ${monthStart}`, params: [], label: 'mês passado' };
    }
    const days = Math.min(Math.max(parseInt(q.days, 10) || 7, 1), 90);
    if (days === 1) return { clause: `created_at >= ${dayStart}`, params: [], label: 'hoje' };
    return { clause: `created_at >= ${dayStart} - interval '${days - 1} days'`, params: [], label: `últimos ${days} dias` };
}

function buildSteps(defs, counts, captureKey, offerKey) {
    // Base ROBUSTA: maior entre as 2 primeiras etapas — o 'entrada' pode subfirar
    // em alguns idiomas (beacon async perde o evento de load), então usamos o topo
    // real do funil como denominador.
    const base = Math.max(
        Number(counts[defs[0].key] || 0),
        Number(counts[(defs[1] || defs[0]).key] || 0)
    ) || 0;
    let prev = null;
    const steps = defs.map((d) => {
        const c = Number(counts[d.key] || 0);
        const fromPrev = prev != null && prev > 0 ? Math.round(1000 * c / prev) / 10 : null;
        const fromBase = base > 0 ? Math.round(1000 * c / base) / 10 : null;
        prev = c;
        return { key: d.key, label: d.label, count: c, fromPrev, fromBase };
    });
    const cap = Number(counts[captureKey] || 0), off = Number(counts[offerKey] || 0);
    const captureToOffer = cap > 0 ? Math.round(1000 * off / cap) / 10 : null;
    return { steps, captureToOffer };
}

router.get('/api/admin/intel/funnel-xlang', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);

        // FUNIL EM ESCADA (monotônico) por VISITANTE. Para cada visitor_id, acha a
        // etapa MAIS FUNDA que alcançou (rank) e conta quantos chegaram AO MENOS a
        // cada etapa. Assim NUNCA há "captura > análise": quem chega numa etapa
        // conta em todas as anteriores — e é robusto a beacon perdido (se um evento
        // do meio não chegou mas um posterior chegou, o visitante ainda é contado
        // nas etapas intermediárias). Baseado no visitor_id real, não é chute.
        async function funnelStaircase(prefix, defs) {
            const rc = 'CASE event_type ' + defs.map((d, i) => `WHEN '${d.key}' THEN ${i + 1}`).join(' ') + ' ELSE 0 END';
            const filters = defs.map((d, i) => `COUNT(*) FILTER (WHERE mr >= ${i + 1}) AS "${d.key}"`).join(', ');
            const q = await pool.query(`
                WITH sr AS (
                    SELECT substring(funnel from '${prefix}-(..)') AS lang,
                           COALESCE(visitor_id, 'id:' || id::text) AS v,
                           MAX(${rc}) AS mr
                    FROM funnel_events
                    WHERE funnel LIKE '${prefix}-%' AND ${dc.clause}
                      AND created_at >= '${FUNNEL_EPOCH}'::timestamptz
                      AND ${FUNNEL_HOST_SQL}
                    GROUP BY 1, 2
                )
                SELECT lang, ${filters}
                FROM sr WHERE mr > 0 GROUP BY lang
            `, dc.params);
            const byLang = {};
            for (const row of q.rows) {
                const lg = row.lang || '?';
                const c = {};
                for (const k in row) { if (k !== 'lang') c[k] = Number(row[k] || 0); }
                byLang[lg] = c;
            }
            return byLang;
        }

        const gramByLang = await funnelStaircase('insta', GRAM_STEPS);
        const gram = Object.keys(gramByLang)
            .map((lg) => ({
                lang: lg,
                total: Number(gramByLang[lg][GRAM_STEPS[0].key] || 0),
                ...buildSteps(GRAM_STEPS, gramByLang[lg], 'captura', 'oferta'),
            }))
            .filter((x) => x.total > 0)
            .sort((a, b) => b.total - a.total);

        const zapByLang = await funnelStaircase('whatsapp', ZAP_STEPS);
        const zap = Object.keys(zapByLang)
            .map((lg) => ({
                lang: lg,
                total: Number(zapByLang[lg][ZAP_STEPS[0].key] || 0),
                ...buildSteps(ZAP_STEPS, zapByLang[lg], 'desbloqueio', 'oferta'),
            }))
            .filter((x) => x.total > 0)
            .sort((a, b) => b.total - a.total);

        // RECONCILIAÇÃO: vendas REAIS do front (transactions) × atribuídas (compra
        // events). Front do Zap = 'ZapSpy%', do Gram = 'Gram Detect |%' (upsell usa
        // '—', crédito usa 'credits'). Só funnel_source='main' (produtor), aprovado.
        // product.name identifica o PRODUTO do produtor (2027): Zap='ZapSpy.ai | 2027',
        // Gram='Gram Detect | 2027'. Upsells têm product.name próprio ('X Ai -…' /
        // 'Gram Detect — …') e créditos='Spy App Credits' — então o front é isolado
        // pelo nome. funnel_source da PerfectPay é 'perfectpay'/utm (não 'main'), por
        // isso NÃO filtramos por source aqui.
        async function realFrontByLang(productClause) {
            const q = await pool.query(`
                SELECT funnel_language AS lang, COUNT(DISTINCT LOWER(email)) AS n
                FROM transactions
                WHERE status='approved'
                  AND ${dc.clause}
                  AND created_at >= '${FUNNEL_EPOCH}'::timestamptz
                  AND (${productClause})
                GROUP BY 1
            `, dc.params);
            const m = {}; for (const r of q.rows) m[r.lang || '?'] = Number(r.n || 0); return m;
        }
        // "reais" = só os fronts da CAMPANHA ATUAL (2027), p/ bater com o dashboard.
        // A marcação de compra também é gated por "2027", então atribuídas ≤ reais.
        let realGram = {}, realZap = {};
        try { realZap = await realFrontByLang(`product ILIKE 'ZapSpy%2027%'`); } catch (_) {}
        try { realGram = await realFrontByLang(`(product ILIKE 'Gram Detect%2027%' AND product NOT ILIKE '%—%')`); } catch (_) {}
        const attach = (arr, realMap) => arr.forEach((x) => {
            const last = x.steps[x.steps.length - 1];
            x.compraAttributed = last ? Number(last.count || 0) : 0;
            x.compraReal = Number(realMap[x.lang] || 0);
            x.matchPct = x.compraReal > 0 ? Math.round(1000 * x.compraAttributed / x.compraReal) / 10 : null;
        });
        attach(gram, realGram); attach(zap, realZap);

        res.json({ range: dc.label, gram, zap });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── DIAGNÓSTICO POR ETAPA (lazy; pesa, então sai da rota quente do funil) ──
// tempo mediano até avançar + fricção (rage/erro) por etapa + tendência.
router.get('/api/admin/intel/funnel-diag', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);
        async function stepDiag(prefix, defs) {
            const rc = 'CASE event_type ' + defs.map((d, i) => `WHEN '${d.key}' THEN ${i + 1}`).join(' ') + ' ELSE 0 END';
            const keyList = defs.map(d => `'${d.key}'`).join(',');
            const out = {};
            try {
                const t = await pool.query(`
                    WITH ev AS (SELECT COALESCE(visitor_id,'id:'||id::text) v, substring(funnel from '${prefix}-(..)') lang, ${rc} r, created_at
                        FROM funnel_events WHERE funnel LIKE '${prefix}-%' AND ${dc.clause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL} AND event_type IN (${keyList})),
                    firsts AS (SELECT v,lang,r,MIN(created_at) t FROM ev WHERE r>0 GROUP BY v,lang,r),
                    pairs AS (SELECT f.lang, f.r r, EXTRACT(EPOCH FROM (n.t-f.t)) secs FROM firsts f JOIN firsts n ON n.v=f.v AND n.lang=f.lang AND n.r=f.r+1 WHERE n.t>=f.t)
                    SELECT lang, r, percentile_cont(0.5) WITHIN GROUP (ORDER BY secs) median FROM pairs GROUP BY lang,r
                `, dc.params);
                for (const row of t.rows) { const lg = row.lang || '?'; (out[lg] = out[lg] || {}); out[lg][row.r] = { median: Math.round(Number(row.median || 0)) }; }
            } catch (_) {}
            try {
                const fr = await pool.query(`
                    WITH sess AS (SELECT session_id, MAX(visitor_id) vid,
                            BOOL_OR(COALESCE(has_rage,false)) rage, BOOL_OR(COALESCE(has_app_error,false)) err
                        FROM session_recordings WHERE ${dc.clause} AND funnel LIKE '${prefix}-%' GROUP BY session_id),
                    stg AS (SELECT COALESCE(visitor_id,'id:'||id::text) v, substring(funnel from '${prefix}-(..)') lang, MAX(${rc}) mr
                        FROM funnel_events WHERE funnel LIKE '${prefix}-%' AND ${dc.clause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL} GROUP BY 1,2)
                    SELECT stg.lang, stg.mr r, COUNT(*) FILTER (WHERE sess.rage) rage, COUNT(*) FILTER (WHERE sess.err) err
                    FROM sess JOIN stg ON stg.v=sess.vid WHERE stg.mr>0 GROUP BY 1,2
                `, dc.params);
                for (const row of fr.rows) { const lg = row.lang || '?'; (out[lg] = out[lg] || {}); (out[lg][row.r] = out[lg][row.r] || {}); out[lg][row.r].rage = Number(row.rage || 0); out[lg][row.r].err = Number(row.err || 0); }
            } catch (_) {}
            return out;
        }
        // tendência (só modo "dias")
        const daysParam = (!req.query.from && !req.query.to) ? (parseInt(req.query.days, 10) || 7) : null;
        async function prevConv(prefix, defs) {
            if (!daysParam) return {};
            const rc = 'CASE event_type ' + defs.map((d, i) => `WHEN '${d.key}' THEN ${i + 1}`).join(' ') + ' ELSE 0 END';
            const prevClause = `created_at >= NOW() - ((${daysParam}*2)||' days')::interval AND created_at < NOW() - (${daysParam}||' days')::interval`;
            try {
                const q = await pool.query(`
                    WITH sr AS (SELECT substring(funnel from '${prefix}-(..)') lang, COALESCE(visitor_id,'id:'||id::text) v, MAX(${rc}) mr
                        FROM funnel_events WHERE funnel LIKE '${prefix}-%' AND ${prevClause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL} GROUP BY 1,2)
                    SELECT lang, COUNT(*) FILTER (WHERE mr>=1) base, COUNT(*) FILTER (WHERE mr>=${defs.length}) last FROM sr WHERE mr>0 GROUP BY 1
                `);
                const m = {}; for (const r of q.rows) m[r.lang || '?'] = (Number(r.base) > 0 ? Math.round(1000 * Number(r.last) / Number(r.base)) / 10 : null); return m;
            } catch (_) { return {}; }
        }
        const [gd, zd, gp, zp] = await Promise.all([stepDiag('insta', GRAM_STEPS), stepDiag('whatsapp', ZAP_STEPS), prevConv('insta', GRAM_STEPS), prevConv('whatsapp', ZAP_STEPS)]);
        res.json({ gram: { diag: gd, prev: gp }, zap: { diag: zd, prev: zp } });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── ESTEIRA DE MONETIZAÇÃO: de quem comprou o FRONT, quantos levaram cada upsell ──
// Base = compradores (event_type='compra'); cada upsell = % dos compradores.
// Só zapstalker. Separado do funil de aquisição pra não poluir a leitura.
const UPSELL_LABELS = {
    insta: ['Message Vault', '360° Tracker', 'VIP Priority Access', 'Invisible Mode Pro', 'Live Activity Radar', 'Multi-Profile License', 'AI Behavior Analyst'],
    whatsapp: ['Message Vault', '360° Tracker', 'Instant Access', 'Invisibility Cloak', 'Live Room & Camera', 'Multi-Device', 'Behavior Analyst'],
};
router.get('/api/admin/intel/esteira', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);
        const stages = ['compra', 'upsell1', 'upsell2', 'upsell3', 'upsell4', 'upsell5', 'upsell6', 'upsell7'];
        async function ladder(prefix) {
            const v = `COALESCE(visitor_id,'id:'||id::text)`;
            const filters = stages.map((s) => `COUNT(DISTINCT ${v}) FILTER (WHERE event_type='${s}') AS "${s}"`).join(', ');
            const q = await pool.query(`
                SELECT substring(funnel from '${prefix}-(..)') AS lang, ${filters}
                FROM funnel_events
                WHERE funnel LIKE '${prefix}-%' AND ${dc.clause}
                  AND created_at >= '${FUNNEL_EPOCH}'::timestamptz
                  AND ${FUNNEL_HOST_SQL}
                  AND event_type IN (${stages.map((s) => `'${s}'`).join(',')})
                GROUP BY 1
            `, dc.params);
            const labels = UPSELL_LABELS[prefix === 'insta' ? 'insta' : 'whatsapp'];
            return q.rows.map((row) => {
                const front = Number(row.compra || 0);
                const upsells = [];
                for (let i = 1; i <= 7; i++) {
                    const c = Number(row['upsell' + i] || 0);
                    upsells.push({ n: i, label: labels[i - 1], count: c, pct: front > 0 ? Math.round(1000 * c / front) / 10 : null });
                }
                return { lang: row.lang || '?', front, upsells, totalUpsellUnits: upsells.reduce((a, u) => a + u.count, 0) };
            }).filter((x) => x.front > 0).sort((a, b) => b.front - a.front);
        }
        const gram = await ladder('insta');
        const zap = await ladder('whatsapp');
        res.json({ range: dc.label, gram, zap });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── IA DO PAINEL: manda os números pro Claude e devolve diagnóstico + ações ──
router.post('/api/admin/intel/ai-analysis', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const key = process.env.ANTHROPIC_API_KEY;
        if (!key) return res.json({ ok: false, error: 'Chave da Anthropic não configurada (ANTHROPIC_API_KEY no Render).' });
        const model = process.env.ANTHROPIC_MODEL || 'claude-opus-4-20250514';
        const snap = (req.body && req.body.snapshot) ? req.body.snapshot : {};
        const system = 'Você é um analista sênior de growth/CRO especialista em funis de aquisição pagos (Meta Ads). '
            + 'Responda em português do Brasil, direto e acionável, em bullets curtos. O foco é DIAGNÓSTICO: onde e por que o lead cai. '
            + 'Use SOMENTE os dados fornecidos (funil do zapstalker). Nunca invente números — cite os números reais que vierem no JSON. '
            + 'Quando houver fricção (rage-click), erros de JS, velocidade (LCP) ou tempo por etapa, use isso pra explicar a causa. '
            + 'Não sugira ações de mídia/revenue-ops; foque em tracking, gargalos e o que corrigir/testar no funil.';
        const prompt = 'Analise os dados abaixo e responda em 4 blocos curtos:\n'
            + '1) LEITURA GERAL (2-3 bullets)\n'
            + '2) MAIORES GARGALOS (os 3 piores pontos, com o número real e quantos leads/vendas se perdem)\n'
            + '3) PROVÁVEL CAUSA de cada gargalo (use fricção/erros/LCP/tempo quando existir)\n'
            + '4) O QUE FAZER PRIMEIRO (recomendações priorizadas por impacto)\n\n'
            + 'DADOS (JSON):\n' + JSON.stringify(snap).slice(0, 80000);
        let d;
        try {
            const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
            if (process.env.ANTHROPIC_WORKSPACE_ID) headers['anthropic-workspace-id'] = process.env.ANTHROPIC_WORKSPACE_ID;
            const r = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers,
                // Opus 5.5 usa parte do orçamento "pensando" (thinking) — precisa de
                // folga pra sobrar texto; 1800 estourava no thinking e vinha vazio.
                body: JSON.stringify({ model, max_tokens: 6000, system, messages: [{ role: 'user', content: prompt }] })
            });
            d = await r.json();
            if (!r.ok) return res.json({ ok: false, error: (d && d.error && d.error.message) || ('HTTP ' + r.status) });
        } catch (e) { return res.json({ ok: false, error: 'Falha ao chamar a Anthropic: ' + e.message }); }
        // Opus 5.5 pode retornar blocos de 'thinking' antes do texto — pega só os de texto.
        const text = (Array.isArray(d.content) ? d.content : []).filter(c => c && c.type === 'text').map(c => c.text).join('\n').trim();
        res.json({ ok: true, text, model });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── IA CONVERSACIONAL (streaming SSE): analista que você interroga ──────────
router.post('/api/admin/intel/ai-chat', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    const key = process.env.ANTHROPIC_API_KEY;
    const model = process.env.ANTHROPIC_MODEL || 'claude-opus-4-5';
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (res.flushHeaders) res.flushHeaders();
    const send = (obj) => { res.write(`data: ${JSON.stringify(obj)}\n\n`); if (res.flush) res.flush(); };
    if (!key) { send({ error: 'Chave da Anthropic não configurada no Render.' }); return res.end(); }
    try {
        const snap = (req.body && req.body.snapshot) || null;
        const history = Array.isArray(req.body && req.body.messages) ? req.body.messages : [];
        const system = 'Você é um analista sênior de growth/CRO e tracking, conversando com o dono de um funil de aquisição pago (zapstalker). '
            + 'Responda em português do Brasil, CURTO e direto, em bullets quando fizer sentido. Foque em DIAGNÓSTICO: onde e por que o lead cai. '
            + 'Use SOMENTE os números do contexto (não invente). Cite os números reais. Use fricção (rage-click), erros de JS, velocidade (LCP) e tempo por etapa pra explicar causas. '
            + 'O contexto também traz: "golden_path" (comportamento de COMPRADORES vs quem NÃO comprou — duração, eventos, % fricção), "tendencia" (conversão vs período anterior), '
            + '"historico_diario" (série dia-a-dia de topo/compras/conversão por funil) e "mudancas" (alterações que o operador fez, com data). '
            + 'MUITO IMPORTANTE: quando houver uma mudança registrada, COMPARE os números dos dias ANTES vs DEPOIS da data dela no historico_diario e diga claramente se a mudança MELHOROU, PIOROU ou foi NEUTRA (em conversão/vendas/gargalo), citando os números. Se ainda não há dados suficientes depois da mudança, diga que falta amostra e quantos dias esperar. '
            + 'Nada de mídia/revenue-ops; foque em gargalos, causas e o que corrigir/testar no funil. Quando te perguntarem algo específico, responda só aquilo.';
        const msgs = [];
        if (snap) {
            msgs.push({ role: 'user', content: 'CONTEXTO — dados do funil do zapstalker (JSON). Use como base de todas as respostas:\n' + JSON.stringify(snap).slice(0, 80000) });
            msgs.push({ role: 'assistant', content: 'Contexto recebido. Pode pedir o diagnóstico ou perguntar.' });
        }
        for (const m of history) {
            const role = m.role === 'assistant' ? 'assistant' : 'user';
            msgs.push({ role, content: String(m.content || '').slice(0, 6000) });
        }
        const r = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: (() => { const h = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }; if (process.env.ANTHROPIC_WORKSPACE_ID) h['anthropic-workspace-id'] = process.env.ANTHROPIC_WORKSPACE_ID; return h; })(),
            body: JSON.stringify({ model, max_tokens: 6000, system, stream: true, messages: msgs })
        });
        if (!r.ok || !r.body) { const e = await r.json().catch(() => ({})); send({ error: (e.error && e.error.message) || ('HTTP ' + r.status) }); return res.end(); }
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (payload === '[DONE]') continue;
                try {
                    const ev = JSON.parse(payload);
                    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') send({ text: ev.delta.text });
                } catch (_) {}
            }
        }
        send({ done: true });
        res.end();
    } catch (e) { send({ error: e.message }); res.end(); }
});

// ── HISTÓRICO DIÁRIO: série dia-a-dia (topo, compras, conversão) por funil ───
// Computado dos próprios funnel_events (sem tabela extra). Alimenta a IA p/ ela
// avaliar tendência e se uma mudança melhorou os números.
router.get('/api/admin/intel/history', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 1), 90);
        async function serie(pre, defs) {
            const rc = 'CASE event_type ' + defs.map((d, i) => `WHEN '${d.key}' THEN ${i + 1}`).join(' ') + ' ELSE 0 END';
            try {
                const q = await pool.query(`
                    WITH sr AS (
                        SELECT DATE(created_at AT TIME ZONE 'America/Sao_Paulo') d,
                               substring(funnel from '${pre}-(..)') lang,
                               COALESCE(visitor_id,'id:'||id::text) v, MAX(${rc}) mr
                        FROM funnel_events
                        WHERE funnel LIKE '${pre}-%' AND created_at >= NOW() - ($1||' days')::interval
                          AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL}
                        GROUP BY 1,2,3
                    )
                    SELECT d::text AS dia, lang,
                           COUNT(*) FILTER (WHERE mr>=1) topo,
                           COUNT(*) FILTER (WHERE mr>=${defs.length}) compra
                    FROM sr WHERE mr>0 GROUP BY 1,2 ORDER BY 1
                `, [String(days)]);
                return q.rows.map(r => ({ dia: r.dia, idioma: r.lang, topo: Number(r.topo || 0), compra: Number(r.compra || 0), conv: Number(r.topo) > 0 ? Math.round(1000 * Number(r.compra) / Number(r.topo)) / 10 : 0 }));
            } catch (_) { return []; }
        }
        const [gram, zap] = await Promise.all([serie('insta', GRAM_STEPS), serie('whatsapp', ZAP_STEPS)]);
        res.json({ gram, zap });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── REGISTRO DE MUDANÇAS: você marca o que mexeu; a IA avalia o antes/depois ─
let _chgReady = false;
async function ensureChangesTable() {
    if (_chgReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS intel_changes (
        id SERIAL PRIMARY KEY, funnel TEXT, title TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());`);
    _chgReady = true;
}
router.get('/api/admin/intel/changes', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ensureChangesTable();
        const q = await pool.query(`SELECT id, funnel, title, created_at FROM intel_changes ORDER BY created_at DESC LIMIT 60`);
        res.json({ changes: q.rows.map(r => ({ id: r.id, funnel: r.funnel, title: r.title, data: r.created_at })) });
    } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/admin/intel/changes', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ensureChangesTable();
        const title = String((req.body && req.body.title) || '').trim().slice(0, 300);
        const funnel = String((req.body && req.body.funnel) || 'ambos').slice(0, 20);
        if (!title) return res.status(400).json({ error: 'título vazio' });
        const q = await pool.query(`INSERT INTO intel_changes (funnel, title) VALUES ($1,$2) RETURNING id, funnel, title, created_at`, [funnel, title]);
        const r = q.rows[0];
        res.json({ ok: true, change: { id: r.id, funnel: r.funnel, title: r.title, data: r.created_at } });
    } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/api/admin/intel/changes/:id', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try { await ensureChangesTable(); await pool.query(`DELETE FROM intel_changes WHERE id=$1`, [parseInt(req.params.id, 10) || 0]); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: e.message }); }
});

// ── FUNIL POR DISPOSITIVO: onde o Android cai mais que o iPhone (etapa a etapa) ─
router.get('/api/admin/intel/funnel-by-device', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);
        const pre = req.query.funnel === 'whatsapp' ? 'whatsapp' : 'insta';
        const defs = pre === 'insta' ? GRAM_STEPS : ZAP_STEPS;
        const rc = 'CASE event_type ' + defs.map((d, i) => `WHEN '${d.key}' THEN ${i + 1}`).join(' ') + ' ELSE 0 END';
        const devCase = `CASE
            WHEN uac ILIKE '%iphone%' OR uac ILIKE '%ipad%' THEN 'iPhone'
            WHEN uac ILIKE '%android%' THEN 'Android'
            WHEN uac ILIKE '%windows%' OR uac ILIKE '%macintosh%' OR uac ILIKE '%mac os%' OR uac ILIKE '%linux%' THEN 'Desktop'
            ELSE 'Outro' END`;
        const filters = defs.map((d, i) => `COUNT(*) FILTER (WHERE mr >= ${i + 1}) AS "${d.key}"`).join(', ');
        const q = await pool.query(`
            WITH ua AS (
                SELECT COALESCE(visitor_id,'id:'||id::text) v,
                       (array_agg(user_agent ORDER BY created_at))[1] uac,
                       MAX(${rc}) mr
                FROM funnel_events
                WHERE funnel LIKE '${pre}-%' AND ${dc.clause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL}
                GROUP BY 1
            )
            SELECT ${devCase} dev, ${filters} FROM ua WHERE mr > 0 GROUP BY 1
        `, dc.params);
        const devices = q.rows.map((r) => {
            const counts = {}; for (const k in r) { if (k !== 'dev') counts[k] = Number(r[k] || 0); }
            const base = Number(counts[defs[0].key] || 0);
            let prev = null;
            const steps = defs.map((d) => { const c = Number(counts[d.key] || 0); const fromPrev = prev != null && prev > 0 ? Math.round(1000 * c / prev) / 10 : null; prev = c; return { label: d.label, count: c, fromPrev }; });
            return { device: r.dev, total: base, steps };
        }).filter((x) => x.total > 0).sort((a, b) => b.total - a.total);
        res.json({ funnel: pre, range: dc.label, devices });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── AO VIVO: visitantes ativos agora (últimos 3 min), só zapstalker ─────────
router.get('/api/admin/intel/live', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const q = await pool.query(`
            SELECT substring(funnel from '^(insta|whatsapp)') fn, COUNT(DISTINCT visitor_id) n
            FROM funnel_events
            WHERE created_at >= NOW() - INTERVAL '3 minutes'
              AND funnel ~ '^(insta|whatsapp)-' AND ${FUNNEL_HOST_SQL}
            GROUP BY 1`);
        let gram = 0, zap = 0;
        for (const r of q.rows) { if (r.fn === 'insta') gram = Number(r.n || 0); else if (r.fn === 'whatsapp') zap = Number(r.n || 0); }
        res.json({ total: gram + zap, gram, zap });
    } catch (e) { res.json({ total: 0, gram: 0, zap: 0 }); }
});

// ── GOLDEN PATH: comportamento de COMPRADORES × quem NÃO comprou (gravações) ─
router.get('/api/admin/intel/golden', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);
        async function g(pre) {
            try {
                const q = await pool.query(`
                    WITH b AS (
                        SELECT DISTINCT visitor_id FROM funnel_events
                        WHERE event_type='compra' AND ${dc.clause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL} AND funnel LIKE '${pre}-%'
                    ),
                    sess AS (
                        SELECT MAX(visitor_id) vid,
                               EXTRACT(EPOCH FROM (MAX(created_at)-MIN(created_at))) dur,
                               COALESCE(SUM(jsonb_array_length(events)),0) ev,
                               BOOL_OR(COALESCE(has_rage,false)) rage, BOOL_OR(COALESCE(has_error,false)) err
                        FROM session_recordings WHERE ${dc.clause} AND funnel LIKE '${pre}-%' GROUP BY session_id
                    )
                    SELECT CASE WHEN b.visitor_id IS NOT NULL THEN 'comprador' ELSE 'nao_comprador' END grp,
                           COUNT(*) n, ROUND(AVG(dur))::int dur_s, ROUND(AVG(ev))::int ev,
                           ROUND(100.0*AVG(CASE WHEN rage THEN 1 ELSE 0 END))::int rage_pct,
                           ROUND(100.0*AVG(CASE WHEN err THEN 1 ELSE 0 END))::int err_pct
                    FROM sess LEFT JOIN b ON b.visitor_id=sess.vid GROUP BY 1
                `, dc.params);
                return q.rows.map(r => ({ grupo: r.grp, sessoes: Number(r.n || 0), duracao_media_s: Number(r.dur_s || 0), eventos_medio: Number(r.ev || 0), rage_pct: Number(r.rage_pct || 0), erro_pct: Number(r.err_pct || 0) }));
            } catch (_) { return []; }
        }
        const [gram, zap] = await Promise.all([g('insta'), g('whatsapp')]);
        res.json({ range: dc.label, gram, zap });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── DIAGNÓSTICO: segmentação (dispositivo/campanha) + log de erros JS ──────
router.get('/api/admin/intel/diagnostics', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const dc = intelDateClause(req);
        const fn = req.query.funnel === 'insta' ? 'insta' : (req.query.funnel === 'whatsapp' ? 'whatsapp' : null);
        const prefixes = fn ? [fn] : ['insta', 'whatsapp'];
        const prefClause = `(${prefixes.map(p => `funnel LIKE '${p}-%'`).join(' OR ')})`;

        const deviceCase = `CASE
            WHEN ua ILIKE '%iphone%' OR ua ILIKE '%ipad%' THEN 'iPhone/iOS'
            WHEN ua ILIKE '%android%' THEN 'Android'
            WHEN ua ILIKE '%windows%' OR ua ILIKE '%macintosh%' OR ua ILIKE '%mac os%' OR ua ILIKE '%linux%' THEN 'Desktop'
            ELSE 'Outro' END`;
        const segBase = `
            WITH v AS (
                SELECT COALESCE(visitor_id,'id:'||id::text) vid,
                       (array_agg(user_agent ORDER BY created_at))[1] ua,
                       (array_agg(utm_campaign ORDER BY created_at))[1] utm_campaign,
                       MAX(CASE WHEN event_type='compra' THEN 1 ELSE 0 END) bought
                FROM funnel_events
                WHERE ${prefClause} AND ${dc.clause} AND created_at >= '${FUNNEL_EPOCH}'::timestamptz AND ${FUNNEL_HOST_SQL}
                GROUP BY 1
            )`;
        async function seg(expr) {
            const q = await pool.query(`${segBase}
                SELECT COALESCE(NULLIF(${expr},''),'(sem)') k, COUNT(*) leads, SUM(bought) compras
                FROM v GROUP BY 1 ORDER BY leads DESC LIMIT 12`, dc.params);
            return q.rows.map(r => ({ key: r.k, leads: Number(r.leads || 0), compras: Number(r.compras || 0), conv: Number(r.leads) > 0 ? Math.round(1000 * Number(r.compras) / Number(r.leads)) / 10 : 0 }));
        }
        let device = [], campaign = [];
        try { device = await seg(deviceCase); } catch (_) {}
        try { campaign = await seg('utm_campaign'); } catch (_) {}

        // Log de erros JS: extrai mensagens dos custom events das sessões flagueadas
        const errors = [];
        try {
            const es = await pool.query(`
                SELECT events, page_url, funnel FROM session_recordings
                WHERE ${dc.clause} AND ${prefClause} AND has_error = true
                ORDER BY created_at DESC LIMIT 150`, dc.params);
            const agg = {};
            for (const row of es.rows) {
                const evs = Array.isArray(row.events) ? row.events : [];
                for (const e of evs) {
                    if (e && e.type === 5 && e.data && e.data.tag === 'js_error') {
                        const msg = (((e.data.payload && e.data.payload.msg) || '') + '').slice(0, 160) || '(sem mensagem)';
                        const page = (row.page_url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0];
                        if (!agg[msg]) agg[msg] = { msg, count: 0, pages: new Set() };
                        agg[msg].count++; if (page) agg[msg].pages.add(page);
                    }
                }
            }
            Object.values(agg).sort((a, b) => b.count - a.count).slice(0, 20).forEach(a => errors.push({ msg: a.msg, count: a.count, pages: [...a.pages].slice(0, 4) }));
        } catch (_) {}

        // Velocidade/LCP por página (mediana) — carga lenta = causa de queda
        let perf = [];
        try {
            const pf = await pool.query(`
                SELECT page, COUNT(*) n,
                    ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY lcp)) lcp,
                    ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY load)) load
                FROM session_perf
                WHERE ${dc.clause} AND host LIKE '%zapstalker.com'
                  ${fn ? `AND funnel LIKE '${fn}-%'` : ''} AND lcp IS NOT NULL AND lcp > 0
                GROUP BY page HAVING COUNT(*) >= 3
                ORDER BY lcp DESC NULLS LAST LIMIT 20`, dc.params);
            perf = pf.rows.map(r => ({ page: r.page, n: Number(r.n || 0), lcp: Number(r.lcp || 0), load: Number(r.load || 0) }));
        } catch (_) {}

        res.json({ range: dc.label, device, campaign, errors, perf });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── GRAVAÇÃO DE SESSÃO: lista + replay (reusa auth slug/admin) ──────────────
// Lista sessões gravadas (agrupadas por session_id) com metadados leves.
router.get('/api/admin/intel/rec-sessions', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 1, 1), 30);
        const funnelLike = req.query.funnel ? `${req.query.funnel}%` : '%';
        const q = await pool.query(`
            SELECT session_id,
                   MAX(funnel) AS funnel,
                   MAX(lang)   AS lang,
                   MAX(visitor_id) AS vid,
                   MIN(created_at) AS started,
                   MAX(created_at) AS ended,
                   COUNT(*)::int AS chunks,
                   COALESCE(SUM(jsonb_array_length(events)),0)::int AS n_events,
                   BOOL_OR(COALESCE(has_rage,false)) AS has_rage,
                   BOOL_OR(COALESCE(has_error,false)) AS has_error,
                   (array_agg(page_url ORDER BY seq ASC))[1] AS first_url,
                   (array_agg(page_url ORDER BY seq DESC))[1] AS last_url
            FROM session_recordings
            WHERE created_at >= NOW() - ($1||' days')::interval
              AND funnel LIKE $2
            GROUP BY session_id
            ORDER BY started DESC
            LIMIT 200
        `, [String(days), funnelLike]);

        // "Parou em: X" — cruza o visitor_id da sessão com funnel_events e pega
        // o estágio canônico mais FUNDO que ele alcançou (escada monotônica).
        const vids = [...new Set(q.rows.map((r) => r.vid).filter(Boolean))];
        const stageByVid = {};
        if (vids.length) {
            const fe = await pool.query(
                `SELECT visitor_id AS vid, funnel, event_type
                 FROM funnel_events
                 WHERE visitor_id = ANY($1::text[])
                   AND created_at >= NOW() - ($2||' days')::interval`,
                [vids, String(days)]
            );
            for (const row of fe.rows) {
                const pre = String(row.funnel || '').split('-')[0];
                (stageByVid[row.vid] = stageByVid[row.vid] || {});
                (stageByVid[row.vid][pre] = stageByVid[row.vid][pre] || {})[row.event_type] = 1;
            }
        }
        function lastStage(funnel, vid) {
            if (!vid) return null;
            const pre = String(funnel || '').split('-')[0];
            const defs = pre === 'insta' ? GRAM_STEPS : ZAP_STEPS;
            const have = (stageByVid[vid] || {})[pre] || {};
            let best = null;
            for (let i = 0; i < defs.length; i++) { if (have[defs[i].key]) best = defs[i]; }
            return best ? best.label : null;
        }

        const rows = q.rows.map((r) => ({
            session_id: r.session_id,
            vid: r.vid || null, // painel /ao-vivo abre a gravação por visitante (?rec=<vid>)
            funnel: r.funnel, lang: r.lang,
            started: r.started, ended: r.ended,
            durationMs: (new Date(r.ended) - new Date(r.started)) || 0,
            chunks: r.chunks, events: r.n_events,
            first_url: r.first_url, last_url: r.last_url,
            last_stage: lastStage(r.funnel, r.vid),
            rage: !!r.has_rage, error: !!r.has_error,
        }));
        res.json({ sessions: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Eventos completos de UMA sessão (concatenados por seq) pro rrweb-player.
router.get('/api/admin/intel/rec-session/:id', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const q = await pool.query(
            `SELECT events FROM session_recordings WHERE session_id = $1 ORDER BY seq ASC, id ASC`,
            [String(req.params.id).slice(0, 80)]
        );
        let events = [];
        for (const row of q.rows) { if (Array.isArray(row.events)) events = events.concat(row.events); }
        res.json({ session_id: req.params.id, count: events.length, events });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Backfill do estágio 'compra' pras vendas que já aconteceram (o postback não
// marcava por falta de visitor_id). Idempotente. Só conta jornada zapstalker.
router.post('/api/admin/intel/backfill-compras', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 3, 1), 60);
        // reset=1 limpa os eventos de compra/upsell antes (recomputa do zero, só 2027)
        if (req.query.reset === '1') {
            try { await pool.query(`DELETE FROM funnel_events WHERE event_type IN ('compra','upsell1','upsell2','upsell3','upsell4','upsell5','upsell6','upsell7')`); } catch (_) {}
        }
        // (1) FRONT -> 'compra' (só compradores de produto 2027 = campanha atual)
        const r = await pool.query(`
            INSERT INTO funnel_events (event, event_type, funnel, visitor_id, page_url, created_at)
            SELECT 'compra','compra', j.funnel, ap.visitor_id, j.page_url, ap.pat
            FROM (
                SELECT l.visitor_id, MAX(l.first_purchase_at) AS pat
                FROM leads l
                WHERE l.visitor_id IS NOT NULL
                  AND l.first_purchase_at IS NOT NULL
                  AND l.first_purchase_at >= NOW() - ($1||' days')::interval
                  AND l.products_purchased::text ILIKE '%2027%'
                GROUP BY l.visitor_id
            ) ap
            JOIN LATERAL (
                SELECT fe.funnel, fe.page_url FROM funnel_events fe
                WHERE fe.visitor_id = ap.visitor_id AND fe.funnel ~ '^(insta|whatsapp)-'
                  AND (fe.page_url ILIKE '%//zapstalker.com/%' OR fe.page_url ILIKE '%//www.zapstalker.com/%')
                ORDER BY fe.created_at DESC LIMIT 1
            ) j ON true
            WHERE NOT EXISTS (
                SELECT 1 FROM funnel_events fx WHERE fx.visitor_id = ap.visitor_id AND fx.event_type = 'compra'
            )
            RETURNING visitor_id
        `, [String(days)]);
        // (2) UPSELLS -> 'upsell1'..'upsell7' (lidos do products_purchased: 'upsellN:nome')
        const up = await pool.query(`
            INSERT INTO funnel_events (event, event_type, funnel, visitor_id, page_url, created_at)
            SELECT u.stage, u.stage, j.funnel, u.visitor_id, j.page_url, u.pat
            FROM (
                SELECT l.visitor_id, split_part(p, ':', 1) AS stage, MAX(l.first_purchase_at) AS pat
                FROM leads l, unnest(l.products_purchased) AS p
                WHERE l.visitor_id IS NOT NULL
                  AND l.first_purchase_at IS NOT NULL
                  AND l.first_purchase_at >= NOW() - ($1||' days')::interval
                  AND split_part(p, ':', 1) ~ '^upsell[1-7]$'
                  AND p ILIKE '%2027%'
                GROUP BY l.visitor_id, split_part(p, ':', 1)
            ) u
            JOIN LATERAL (
                SELECT fe.funnel, fe.page_url FROM funnel_events fe
                WHERE fe.visitor_id = u.visitor_id AND fe.funnel ~ '^(insta|whatsapp)-'
                  AND (fe.page_url ILIKE '%//zapstalker.com/%' OR fe.page_url ILIKE '%//www.zapstalker.com/%')
                ORDER BY fe.created_at DESC LIMIT 1
            ) j ON true
            WHERE NOT EXISTS (
                SELECT 1 FROM funnel_events fx WHERE fx.visitor_id = u.visitor_id AND fx.event_type = u.stage
            )
            RETURNING visitor_id
        `, [String(days)]);
        res.json({ ok: true, inserted: r.rowCount, upsells_inserted: up.rowCount, days });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Cron do coletor (chamado pelo server.js).
async function pollTick() { return ci.pollOnce(); }
router.pollTick = pollTick;

module.exports = router;
