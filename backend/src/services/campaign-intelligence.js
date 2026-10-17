'use strict';

/**
 * campaign-intelligence
 * =====================
 *
 * A "caixa-preta" das campanhas. Resolve o que faltava: MEMÓRIA.
 *
 * Hoje o cache da UTMify vive 5 min e some. Aqui a gente PERSISTE três coisas a
 * cada polling, para poder entender o passado e escalar com dado, não achismo:
 *
 *  1. campaign_events       — livro-razão imutável. Toda mudança de orçamento
 *                             (até 1 centavo), status e conta-com-problema vira
 *                             um evento datado com valor antes/depois e autor.
 *                             As nossas mudanças (slug queimada, troca de pixel)
 *                             também entram aqui via logEvent().
 *  2. campaign_metric_snapshots — foto do vetor de métricas por objeto meta a
 *                             cada ciclo. É o que desenha a curva no tempo e o
 *                             que a inteligência de escala cruza com os eventos.
 *  3. campaign_breakdowns_daily — de onde sai a venda: país, src, hora, dia da
 *                             semana, produto (do get_dashboard_summary).
 *
 * Leitura vem da UTMify (que já junta venda com objeto de anúncio). Escrita
 * (copiloto) sai pelo Meta MCP quando configurado — ver campaign-copilot.
 *
 * Fuso do dashboard é -3 (BRT). Valores monetários da UTMify vêm em CENTAVOS e
 * são guardados em centavos; a conversão para reais acontece na borda (API/UI).
 */

const pool = require('../database');

// ─────────────────────────── MCP (UTMify) ───────────────────────────────────
// Mesmo canal HTTP JSON-RPC que o admin-slugs usa pra ler. Reaproveitado aqui
// para manter uma só porta de entrada pra UTMify.
async function utmifyCall(toolName, args) {
    const mcpUrl = (process.env.UTMIFY_MCP_URL || '').trim();
    if (!mcpUrl) return null;
    const r = await fetch(mcpUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: Date.now(), params: { name: toolName, arguments: args } }),
    });
    const d = await r.json();
    const content = (d.result || {}).content || [];
    for (const c of content) { if (c.type === 'text') return JSON.parse(c.text); }
    return null;
}

// ─────────────────────────── Schema ─────────────────────────────────────────
let _schemaReady = null;
async function ensureSchema() {
    if (_schemaReady) return _schemaReady;
    _schemaReady = (async () => {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS campaign_events (
                id SERIAL PRIMARY KEY,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                meta_level VARCHAR(12),          -- account|campaign|adset|ad
                meta_object_id VARCHAR(40),      -- id do objeto na Meta
                campaign_meta_id VARCHAR(40),    -- id da campanha-mãe
                our_campaign_id INTEGER,         -- liga ao entry_ad_urls.id via #ID
                name TEXT,
                event_type VARCHAR(30) NOT NULL, -- budget_change|status_change|first_seen|slug_burned|pixel_swap|note|action
                field VARCHAR(40),
                old_value TEXT,
                new_value TEXT,
                delta_cents BIGINT,              -- preenchido em mudança de orçamento
                source VARCHAR(16) DEFAULT 'poller', -- poller|painel|claude|detected
                actor VARCHAR(80),
                detail JSONB DEFAULT '{}'::jsonb
            );
        `).catch(() => {});
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_campaign_events_obj ON campaign_events (meta_object_id, created_at DESC)`).catch(() => {});
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_campaign_events_our ON campaign_events (our_campaign_id, created_at DESC)`).catch(() => {});

        await pool.query(`
            CREATE TABLE IF NOT EXISTS campaign_metric_snapshots (
                id BIGSERIAL PRIMARY KEY,
                captured_at TIMESTAMPTZ DEFAULT NOW(),
                meta_level VARCHAR(12),
                meta_object_id VARCHAR(40) NOT NULL,
                campaign_meta_id VARCHAR(40),
                our_campaign_id INTEGER,
                name TEXT,
                status VARCHAR(24),              -- effectiveStatus
                daily_budget_cents BIGINT,
                lifetime_budget_cents BIGINT,
                spend_cents BIGINT,
                revenue_cents BIGINT,
                gross_revenue_cents BIGINT,
                purchases INTEGER,
                initiate_checkout INTEGER,
                landing_page_views INTEGER,
                clicks INTEGER,
                impressions BIGINT,
                cpm_cents BIGINT,
                cpc_cents BIGINT,
                cpa_cents BIGINT,
                cost_per_ic_cents BIGINT,
                roas DOUBLE PRECISION,
                checkout_conversion DOUBLE PRECISION,
                icr DOUBLE PRECISION,
                con DOUBLE PRECISION,
                conversion DOUBLE PRECISION
            );
        `).catch(() => {});
        await pool.query(`CREATE INDEX IF NOT EXISTS idx_metric_snap_obj ON campaign_metric_snapshots (meta_object_id, captured_at DESC)`).catch(() => {});

        await pool.query(`
            CREATE TABLE IF NOT EXISTS campaign_breakdowns_daily (
                day DATE NOT NULL,
                dimension VARCHAR(16) NOT NULL,  -- country|src|hour|dayofweek|product|utm_source|utm_term
                key TEXT NOT NULL,
                orders INTEGER DEFAULT 0,
                revenue_cents BIGINT DEFAULT 0,
                PRIMARY KEY (day, dimension, key)
            );
        `).catch(() => {});

        return true;
    })().catch((e) => { _schemaReady = null; throw e; });
    return _schemaReady;
}

// ─────────────────────────── Helpers ────────────────────────────────────────
function num(v) { return (v === null || v === undefined || isNaN(v)) ? null : Number(v); }
function int(v) { const n = num(v); return n === null ? null : Math.round(n); }

// Extrai o #ID do nosso padrão de nome de campanha e resolve pro entry_ad_urls.id.
function ourIdFromName(name) {
    const m = String(name || '').match(/\[(?:#|CP)?(\d+)\]/i);
    return m ? parseInt(m[1], 10) : null;
}

// Última foto conhecida de um objeto (pra diff de orçamento/status).
async function lastSnapshot(metaObjectId) {
    const r = await pool.query(
        `SELECT status, daily_budget_cents, lifetime_budget_cents
           FROM campaign_metric_snapshots
          WHERE meta_object_id = $1
          ORDER BY captured_at DESC LIMIT 1`, [metaObjectId]);
    return r.rows[0] || null;
}

// Grava um evento no livro-razão. Exposto pra registrar mudanças NOSSAS
// (slug queimada, troca de pixel, ação do copiloto) no mesmo lugar.
async function logEvent(ev) {
    try {
        await ensureSchema();
        await pool.query(
            `INSERT INTO campaign_events
                (meta_level, meta_object_id, campaign_meta_id, our_campaign_id, name,
                 event_type, field, old_value, new_value, delta_cents, source, actor, detail)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
                ev.meta_level || null, ev.meta_object_id || null, ev.campaign_meta_id || null,
                ev.our_campaign_id || null, ev.name || null, ev.event_type,
                ev.field || null, ev.old_value != null ? String(ev.old_value) : null,
                ev.new_value != null ? String(ev.new_value) : null,
                ev.delta_cents != null ? Math.round(ev.delta_cents) : null,
                ev.source || 'poller', ev.actor || null,
                JSON.stringify(ev.detail || {}),
            ]
        );
    } catch (e) { /* nunca quebra o chamador por causa do log */ }
}

// ─────────────────────────── Poller ─────────────────────────────────────────
// Um ciclo: lê campanhas da UTMify, faz diff de orçamento/status contra a última
// foto (gera eventos), grava a foto nova, e guarda os breakdowns do dia.
let _pollRunning = false;
let _lastPoll = { at: null, campaigns: 0, events: 0, error: null };

async function pollOnce(opts) {
    opts = opts || {};
    if (_pollRunning) return { skipped: 'already_running' };
    _pollRunning = true;
    let eventsCreated = 0;
    try {
        await ensureSchema();
        const dashboards = await utmifyCall('get_dashboards', {});
        const dash = dashboards ? (dashboards.find(d => d.name === 'A CUPULA') || dashboards[0]) : null;
        if (!dash) throw new Error('nenhum dashboard na UTMify');
        const tz = dash.timeZone != null ? dash.timeZone : -3;

        // Janela do dia corrente no fuso do dashboard (pega mudanças de hoje).
        const range = dayRange(tz, 0);

        const meta = await utmifyCall('get_meta_ad_objects', {
            dashboardId: dash.id, level: opts.level || 'campaign', dateRange: range,
        });
        const results = (meta && meta.results) || [];

        for (const r of results) {
            const metaObjectId = String(r.id);
            const ourId = ourIdFromName(r.name);
            const dailyBudget = int(r.dailyBudget);
            const lifetimeBudget = int(r.lifetimeBudget);
            const status = r.effectiveStatus || r.status || null;

            const prev = await lastSnapshot(metaObjectId);

            if (!prev) {
                await logEvent({
                    meta_level: r.level || 'campaign', meta_object_id: metaObjectId,
                    campaign_meta_id: r.campaignId || metaObjectId, our_campaign_id: ourId,
                    name: r.name, event_type: 'first_seen', field: 'status',
                    new_value: status, source: 'poller',
                    detail: { dailyBudget, lifetimeBudget },
                });
                eventsCreated++;
            } else {
                // Diff de orçamento diário (o "1 centavo fica guardado").
                if (dailyBudget != null && int(prev.daily_budget_cents) !== dailyBudget) {
                    const old = int(prev.daily_budget_cents);
                    await logEvent({
                        meta_level: r.level || 'campaign', meta_object_id: metaObjectId,
                        campaign_meta_id: r.campaignId || metaObjectId, our_campaign_id: ourId,
                        name: r.name, event_type: 'budget_change', field: 'daily_budget',
                        old_value: old, new_value: dailyBudget,
                        delta_cents: old != null ? dailyBudget - old : null, source: 'detected',
                    });
                    eventsCreated++;
                }
                // Diff de orçamento total (lifetime).
                if (lifetimeBudget != null && int(prev.lifetime_budget_cents) !== lifetimeBudget) {
                    const old = int(prev.lifetime_budget_cents);
                    await logEvent({
                        meta_level: r.level || 'campaign', meta_object_id: metaObjectId,
                        campaign_meta_id: r.campaignId || metaObjectId, our_campaign_id: ourId,
                        name: r.name, event_type: 'budget_change', field: 'lifetime_budget',
                        old_value: old, new_value: lifetimeBudget,
                        delta_cents: old != null ? lifetimeBudget - old : null, source: 'detected',
                    });
                    eventsCreated++;
                }
                // Diff de status (ativou, pausou, ficou com problema).
                if (status && prev.status !== status) {
                    await logEvent({
                        meta_level: r.level || 'campaign', meta_object_id: metaObjectId,
                        campaign_meta_id: r.campaignId || metaObjectId, our_campaign_id: ourId,
                        name: r.name, event_type: 'status_change', field: 'status',
                        old_value: prev.status, new_value: status, source: 'detected',
                    });
                    eventsCreated++;
                }
            }

            // Foto nova (sempre).
            await pool.query(
                `INSERT INTO campaign_metric_snapshots
                    (meta_level, meta_object_id, campaign_meta_id, our_campaign_id, name, status,
                     daily_budget_cents, lifetime_budget_cents, spend_cents, revenue_cents, gross_revenue_cents,
                     purchases, initiate_checkout, landing_page_views, clicks, impressions,
                     cpm_cents, cpc_cents, cpa_cents, cost_per_ic_cents, roas,
                     checkout_conversion, icr, con, conversion)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
                [
                    r.level || 'campaign', metaObjectId, r.campaignId || metaObjectId, ourId, r.name, status,
                    dailyBudget, lifetimeBudget, int(r.spend), int(r.revenue), int(r.grossRevenue),
                    int(r.totalOrdersCount), int(r.initiateCheckout), int(r.landingPageViews),
                    int(r.inlineLinkClicks), int(r.impressions),
                    int(r.cpm), int(r.costPerInlineLinkClick), int(r.cpa), int(r.costPerInitiateCheckout), num(r.roas),
                    num(r.checkoutConversion), num(r.icr), num(r.con), num(r.conversion),
                ]
            ).catch(() => {});
        }

        // Breakdowns do dia (de onde sai a venda).
        try { await snapshotBreakdowns(dash.id, tz); } catch (_) {}

        _lastPoll = { at: new Date().toISOString(), campaigns: results.length, events: eventsCreated, error: null };
        return _lastPoll;
    } catch (e) {
        _lastPoll = { at: new Date().toISOString(), campaigns: 0, events: eventsCreated, error: e.message };
        return _lastPoll;
    } finally {
        _pollRunning = false;
    }
}

// Guarda país/src/hora/dia/produto do dia no breakdowns_daily (upsert).
async function snapshotBreakdowns(dashboardId, tz) {
    const range = dayRange(tz, 0);
    const summary = await utmifyCall('get_dashboard_summary', { dashboardId, dateRange: range });
    if (!summary || !summary.ordersCount) return;
    const day = range.from.slice(0, 10);
    const oc = summary.ordersCount;
    const rows = [];
    for (const x of (oc.byCustomerCountry || [])) rows.push(['country', x.country || 'unknown', x.count || 0, 0]);
    for (const x of (oc.bySrc || [])) rows.push(['src', x.src || 'unknown', x.count || 0, 0]);
    for (const x of (oc.byHour || [])) rows.push(['hour', String(x.hour), x.count || 0, 0]);
    for (const x of (oc.byDayOfWeek || [])) rows.push(['dayofweek', String(x.dayOfWeek), x.count || 0, 0]);
    for (const x of (oc.byProductName || [])) rows.push(['product', x.productName || 'unknown', x.count || 0, int(x.revenue) || 0]);
    for (const x of (oc.byUtmSource || [])) rows.push(['utm_source', x.utmSource || 'unknown', x.count || 0, 0]);
    for (const x of (oc.byUtmTerm || [])) rows.push(['utm_term', x.utmTerm || 'unknown', x.count || 0, 0]);
    for (const [dimension, key, orders, rev] of rows) {
        await pool.query(
            `INSERT INTO campaign_breakdowns_daily (day, dimension, key, orders, revenue_cents)
             VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (day, dimension, key) DO UPDATE SET orders = $4, revenue_cents = $5`,
            [day, dimension, String(key).slice(0, 180), orders, rev]
        ).catch(() => {});
    }
}

// {from,to} ISO do dia (hoje + offsetDays) no fuso do dashboard.
function dayRange(tz, offsetDays) {
    const sign = tz <= 0 ? '+' : '-';
    const tzStr = `${sign}${String(Math.abs(tz)).padStart(2, '0')}:00`;
    const local = new Date(Date.now() + tz * 3600 * 1000 + (offsetDays || 0) * 86400000);
    const y = local.getUTCFullYear(), mo = String(local.getUTCMonth() + 1).padStart(2, '0'), d = String(local.getUTCDate()).padStart(2, '0');
    return { from: `${y}-${mo}-${d}T00:00:00${tzStr}`, to: `${y}-${mo}-${d}T23:59:59${tzStr}` };
}

function lastPollStatus() { return _lastPoll; }

module.exports = {
    ensureSchema,
    utmifyCall,
    logEvent,
    pollOnce,
    lastPollStatus,
    _internal: { ourIdFromName, dayRange },
};
