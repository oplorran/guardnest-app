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
const GRAM_TOPO_STEPS = [
    { key: 'quiz_descobrir', label: 'Quiz: o que descobrir' },
    { key: 'quiz_genero', label: 'Quiz: gênero' },
    { key: 'quiz_invisivel', label: 'Quiz: modo invisível' },
    { key: 'confirmou_perfil', label: 'Confirmou perfil' },
];
const GRAM_STEPS = [
    { key: 'searches', label: 'Digitou @ (buscou)' },
    { key: 'analyzing', label: 'Análise' },
    { key: 'feed', label: 'Feed' },
    { key: 'direct', label: 'Direct' },
    { key: 'lead_capture', label: 'Captura (email)' },
    { key: 'cta', label: 'Oferta' },
    { key: 'checkout', label: 'Checkout' },
    { key: 'conversions', label: 'Compra' },
];
const ZAP_STEPS = [
    { key: 'phone_view', label: 'Spy page' },
    { key: 'gender_select', label: 'Gênero' },
    { key: 'phone_submit', label: 'Número' },
    { key: 'account_view', label: 'Criar conta (viu)' },
    { key: 'email_submit', label: 'Conta (email)' },
    { key: 'conversas_view', label: 'Conversas' },
    { key: 'conversas_unlock_click', label: 'Desbloqueou' },
    { key: 'cta_view', label: 'Oferta' },
    { key: 'plan_select', label: 'Plano' },
    { key: 'checkout_click', label: 'Checkout' },
    { key: 'purchase', label: 'Compra' },
];

function intelDateClause(req) {
    const rx = /^\d{4}-\d{2}-\d{2}$/;
    const from = rx.test(req.query.from || '') ? req.query.from : null;
    const to = rx.test(req.query.to || '') ? req.query.to : null;
    if (from && to) return { clause: "created_at >= $1::date AND created_at < ($2::date + INTERVAL '1 day')", params: [from, to], label: `${from} → ${to}` };
    if (from) return { clause: "created_at >= $1::date AND created_at < ($1::date + INTERVAL '1 day')", params: [from], label: from };
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
    return { clause: `created_at >= NOW() - ($1 || ' days')::interval`, params: [String(days)], label: `${days} dias` };
}

function buildSteps(defs, counts, captureKey, offerKey) {
    const base = Number(counts[defs[0].key] || 0) || 0;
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
        const uid = `COALESCE(visitor_id, 'id:' || id::text)`;

        // GRAM (Instagram) — insta_stalker_leads
        const gramQ = await pool.query(`
            WITH pv AS (
                SELECT COALESCE(NULLIF(language,''),'en') AS lang, ${uid} AS v,
                       MAX(COALESCE(furthest_step_rank,1)) AS mr,
                       BOOL_OR(converted = true) AS conv
                FROM insta_stalker_leads
                WHERE ${dc.clause}
                GROUP BY COALESCE(NULLIF(language,''),'en'), ${uid}
            )
            SELECT lang,
                COUNT(*) AS searches,
                COUNT(*) FILTER (WHERE mr>=2) AS analyzing,
                COUNT(*) FILTER (WHERE mr>=3) AS feed,
                COUNT(*) FILTER (WHERE mr>=4) AS direct,
                COUNT(*) FILTER (WHERE mr>=5) AS lead_capture,
                COUNT(*) FILTER (WHERE mr>=6) AS cta,
                COUNT(*) FILTER (WHERE mr>=7) AS checkout,
                COUNT(*) FILTER (WHERE conv) AS conversions
            FROM pv GROUP BY lang
        `, dc.params);

        // Topo do Gram (quiz/confirmar perfil) — funnel_events insta-<lang>.
        const gramTopoQ = await pool.query(`
            SELECT substring(funnel from 'insta-(..)') AS lang,
                   event_type,
                   COUNT(DISTINCT visitor_id) AS users
            FROM funnel_events
            WHERE funnel LIKE 'insta-%' AND ${dc.clause}
            GROUP BY 1, event_type
        `, dc.params);
        const gramTopoByLang = {};
        for (const row of gramTopoQ.rows) {
            const lg = row.lang || '?';
            (gramTopoByLang[lg] = gramTopoByLang[lg] || {})[row.event_type] = Number(row.users || 0);
        }

        const gram = gramQ.rows
            .map((r) => ({
                lang: r.lang,
                total: Number(r.searches || 0),
                topo: buildSteps(GRAM_TOPO_STEPS, gramTopoByLang[r.lang] || {}, 'quiz_descobrir', 'confirmou_perfil').steps,
                ...buildSteps(GRAM_STEPS, r, 'lead_capture', 'cta'),
            }))
            .sort((a, b) => b.total - a.total);

        // ZAP (WhatsApp) — funnel_events (funnel = 'whatsapp-<lang>')
        const zapQ = await pool.query(`
            SELECT substring(funnel from 'whatsapp-(..)') AS lang,
                   event_type,
                   COUNT(DISTINCT visitor_id) AS users
            FROM funnel_events
            WHERE funnel LIKE 'whatsapp-%' AND ${dc.clause}
            GROUP BY 1, event_type
        `, dc.params);

        const zapByLang = {};
        for (const row of zapQ.rows) {
            const lg = row.lang || '?';
            (zapByLang[lg] = zapByLang[lg] || {})[row.event_type] = Number(row.users || 0);
        }
        const zap = Object.keys(zapByLang)
            .map((lg) => ({ lang: lg, total: Number(zapByLang[lg].phone_view || 0), ...buildSteps(ZAP_STEPS, zapByLang[lg], 'email_submit', 'cta_view') }))
            .sort((a, b) => b.total - a.total);

        res.json({ range: dc.label, gram, zap });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Cron do coletor (chamado pelo server.js).
async function pollTick() { return ci.pollOnce(); }
router.pollTick = pollTick;

module.exports = router;
