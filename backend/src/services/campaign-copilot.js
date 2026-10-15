'use strict';

/**
 * campaign-copilot
 * ================
 *
 * Fecha o ciclo: propor e EXECUTAR mudança de orçamento / pausa na campanha, com
 * travas, e gravar tudo no mesmo livro-razão (campaign_events).
 *
 * Canais de escrita:
 *   - META_MCP_URL   (preferido pra ação — controle nativo da Meta)
 *   - UTMIFY_MCP_URL (set_meta_ad_objects — já conectado; fallback)
 *
 * Segurança por construção:
 *   - DRY-RUN por padrão. Só executa de verdade com CAMPAIGN_COPILOT_LIVE=1.
 *   - Teto de aumento por ação (COPILOT_MAX_STEP_PCT, default 30%).
 *   - Toda ação (proposta ou executada) vira evento no livro-razão, com autor.
 *
 * IMPORTANTE: a forma exata dos argumentos de set_meta_ad_objects/Meta MCP deve
 * ser confirmada contra o MCP antes de ligar o modo LIVE. Enquanto LIVE=0, o
 * copiloto só registra a intenção — nenhuma campanha real é tocada.
 */

const ci = require('./campaign-intelligence');

const MAX_STEP_PCT = Number(process.env.COPILOT_MAX_STEP_PCT || 30);
const LIVE = process.env.CAMPAIGN_COPILOT_LIVE === '1';

async function mcpCall(url, toolName, args) {
    if (!url) return { ok: false, error: 'mcp_url_missing' };
    const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: Date.now(), params: { name: toolName, arguments: args } }),
    });
    const d = await r.json();
    if (d.error) return { ok: false, error: d.error.message || 'mcp_error' };
    const content = (d.result || {}).content || [];
    for (const c of content) { if (c.type === 'text') { try { return { ok: true, data: JSON.parse(c.text) }; } catch { return { ok: true, data: c.text }; } } }
    return { ok: true, data: d.result };
}

function writeChannel() {
    const meta = (process.env.META_MCP_URL || '').trim();
    if (meta) return { url: meta, tool: 'set_meta_ad_objects', via: 'meta' };
    const utm = (process.env.UTMIFY_MCP_URL || '').trim();
    if (utm) return { url: utm, tool: 'set_meta_ad_objects', via: 'utmify' };
    return null;
}

/**
 * Propõe/executa uma mudança de orçamento diário.
 * @param {object} p { dashboardId, metaObjectId, campaignMetaId, name, ourCampaignId,
 *                     currentDailyCents, newDailyCents, actor }
 */
async function setDailyBudget(p) {
    const cur = Number(p.currentDailyCents) || 0;
    const next = Number(p.newDailyCents) || 0;
    if (next <= 0) return { ok: false, error: 'orçamento inválido' };

    // Trava: aumento acima do teto por ação.
    if (cur > 0 && next > cur * (1 + MAX_STEP_PCT / 100)) {
        const cap = Math.round(cur * (1 + MAX_STEP_PCT / 100));
        return {
            ok: false, blocked: true,
            error: `aumento acima do teto de ${MAX_STEP_PCT}% por ação (máx R$${(cap / 100).toFixed(0)}/dia nesta rodada)`,
            suggested_cap_cents: cap,
        };
    }

    const chan = writeChannel();
    const base = {
        event_type: 'action', field: 'daily_budget',
        meta_object_id: p.metaObjectId, campaign_meta_id: p.campaignMetaId,
        our_campaign_id: p.ourCampaignId, name: p.name,
        old_value: cur, new_value: next, delta_cents: next - cur,
        actor: p.actor || 'copilot',
    };

    if (!LIVE) {
        await ci.logEvent({ ...base, source: 'painel', detail: { mode: 'dry_run', channel: chan ? chan.via : 'none' } });
        return { ok: true, dry_run: true, channel: chan ? chan.via : null, old_cents: cur, new_cents: next };
    }
    if (!chan) return { ok: false, error: 'nenhum canal de escrita configurado (META_MCP_URL/UTMIFY_MCP_URL)' };

    // Execução real. O mapa de args pode variar por MCP — mantém o essencial e
    // deixa o resto em detail pro diagnóstico.
    const res = await mcpCall(chan.url, chan.tool, {
        dashboardId: p.dashboardId,
        objectId: p.metaObjectId,
        campaignId: p.campaignMetaId || p.metaObjectId,
        level: 'campaign',
        dailyBudget: next, // centavos
    });

    await ci.logEvent({
        ...base, source: p.source || 'painel',
        detail: { mode: 'live', channel: chan.via, result_ok: res.ok, error: res.ok ? null : res.error },
    });
    return res.ok
        ? { ok: true, dry_run: false, channel: chan.via, old_cents: cur, new_cents: next }
        : { ok: false, error: res.error, channel: chan.via };
}

/** Pausa ou reativa a campanha. status: 'PAUSED' | 'ACTIVE'. */
async function setStatus(p) {
    const status = p.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
    const chan = writeChannel();
    const base = {
        event_type: 'action', field: 'status',
        meta_object_id: p.metaObjectId, campaign_meta_id: p.campaignMetaId,
        our_campaign_id: p.ourCampaignId, name: p.name,
        old_value: p.currentStatus || null, new_value: status, actor: p.actor || 'copilot',
    };

    if (!LIVE) {
        await ci.logEvent({ ...base, source: 'painel', detail: { mode: 'dry_run', channel: chan ? chan.via : 'none' } });
        return { ok: true, dry_run: true, channel: chan ? chan.via : null, status };
    }
    if (!chan) return { ok: false, error: 'nenhum canal de escrita configurado' };

    const res = await mcpCall(chan.url, chan.tool, {
        dashboardId: p.dashboardId, objectId: p.metaObjectId,
        campaignId: p.campaignMetaId || p.metaObjectId, level: 'campaign', status,
    });
    await ci.logEvent({ ...base, source: p.source || 'painel', detail: { mode: 'live', channel: chan.via, result_ok: res.ok, error: res.ok ? null : res.error } });
    return res.ok ? { ok: true, dry_run: false, status, channel: chan.via } : { ok: false, error: res.error };
}

function config() {
    const chan = writeChannel();
    return { live: LIVE, max_step_pct: MAX_STEP_PCT, channel: chan ? chan.via : null };
}

module.exports = { setDailyBudget, setStatus, config };
