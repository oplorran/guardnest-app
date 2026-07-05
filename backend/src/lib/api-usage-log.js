/**
 * Logging leve de chamadas a APIs externas para o painel consolidado de APIs.
 *
 * Usado SÓ pelos provedores que não têm tabela de log dedicada (OpenAI, fal.ai,
 * geolocalização). WhatsApp continua em `whatsapp_check_logs` e Meta CAPI em
 * `capi_event_logs`/`capi_purchase_logs` — o endpoint /api/admin/apis-overview
 * agrega as três fontes.
 *
 * Regras:
 *  - fire-and-forget: NUNCA lança (um erro de log jamais pode derrubar a chamada real).
 *  - baixo volume: OpenAI/fal são disparados no admin; geo é cacheado. Um INSERT
 *    por chamada real (não por cache hit) é barato.
 */

const pool = require('../database');

/**
 * @param {object} p
 * @param {string} p.provider    ex.: 'openai' | 'fal' | 'geo'
 * @param {string} [p.operation] ex.: 'image_generation' | 'video_submit' | 'ip_lookup'
 * @param {boolean} p.ok         sucesso da chamada
 * @param {number} [p.statusCode] HTTP status quando houver
 * @param {number} [p.durationMs] duração medida em ms
 * @param {string} [p.error]     mensagem/curta de erro quando falhou
 */
function logApiCall({ provider, operation = null, ok = false, statusCode = null, durationMs = null, error = null } = {}) {
    if (!provider) return;
    const errShort = error == null ? null : String(error).slice(0, 200);
    const dur = Number.isFinite(durationMs) ? Math.round(durationMs) : null;
    const status = Number.isFinite(statusCode) ? statusCode : null;
    pool.query(
        `INSERT INTO external_api_logs (provider, operation, success, status_code, duration_ms, error)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [String(provider).slice(0, 40), operation ? String(operation).slice(0, 60) : null, !!ok, status, dur, errShort]
    ).catch(() => { /* nunca propaga erro de logging */ });
}

/**
 * Helper que mede a duração e loga automaticamente o resultado de uma Promise.
 * Repassa o valor/erro original intacto.
 * @template T
 * @param {{ provider: string, operation?: string }} meta
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function trackApiCall(meta, fn) {
    const t0 = Date.now();
    try {
        const v = await fn();
        logApiCall({ ...meta, ok: true, durationMs: Date.now() - t0 });
        return v;
    } catch (e) {
        logApiCall({
            provider: meta.provider,
            operation: meta.operation,
            ok: false,
            statusCode: e && (e.status || e.statusCode) || null,
            durationMs: Date.now() - t0,
            error: e && (e.message || e.code) || 'error'
        });
        throw e;
    }
}

module.exports = { logApiCall, trackApiCall };
