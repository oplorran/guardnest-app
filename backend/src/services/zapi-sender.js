'use strict';

/**
 * Z-API sender — envio de WhatsApp (send-text) pela instância conectada.
 *
 * Usado pra levar o link de acesso ao console por WhatsApp (2º canal, abertura
 * muito maior que e-mail). Fail-open: sem env configurada, vira no-op; nunca
 * derruba o fluxo que chama.
 *
 * Env:
 *   ZAPI_INSTANCE_ID, ZAPI_TOKEN, ZAPI_CLIENT_TOKEN  — credenciais da conta/instância.
 *   ZAPI_SEND_ENABLED  '1' pra ligar o envio (default DESLIGADO — segurança).
 */

const INSTANCE = () => (process.env.ZAPI_INSTANCE_ID || '').trim();
const TOKEN = () => (process.env.ZAPI_TOKEN || '').trim();
const CLIENT_TOKEN = () => (process.env.ZAPI_CLIENT_TOKEN || '').trim();

function isConfigured() {
    return !!(INSTANCE() && TOKEN() && CLIENT_TOKEN());
}
function isEnabled() {
    return process.env.ZAPI_SEND_ENABLED === '1' && isConfigured();
}

// ── Anti-ban: throttle + teto diário ──
// WhatsApp Web (via Z-API) bane número que se comporta como robô: rajada de
// mensagens idênticas, volume alto instantâneo. Então: 1) espaço MÍNIMO entre
// envios com jitter (parece humano); 2) teto de envios por dia. Tudo global ao
// processo. Conservador de propósito — melhor pingar devagar que perder o número.
const MIN_GAP_MS = () => Math.max(1000, parseInt(process.env.ZAPI_MIN_GAP_MS || '3500', 10) || 3500);
const JITTER_MS = () => Math.max(0, parseInt(process.env.ZAPI_JITTER_MS || '3000', 10) || 3000);
const DAILY_MAX = () => Math.max(1, parseInt(process.env.ZAPI_DAILY_MAX || '400', 10) || 400);

let _lastSentAt = 0;
let _dayKey = '';
let _dayCount = 0;
let _gate = Promise.resolve(); // serializa envios (um por vez, com gap)

function _today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}
function _bumpDay() {
    const d = _today();
    if (d !== _dayKey) { _dayKey = d; _dayCount = 0; }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Normaliza pra só dígitos com DDI. Z-API espera o número no formato
// internacional sem '+' (ex.: 5511999999999). Rejeita o que for curto demais
// pra evitar enviar a número inválido.
function normalizePhone(raw) {
    const d = String(raw || '').replace(/\D/g, '');
    if (d.length < 10 || d.length > 15) return null;
    return d;
}

/**
 * Manda um texto. Retorna {sent, id} ou {sent:false, reason}. Nunca lança.
 */
async function sendText(phone, message) {
    if (!isEnabled()) return { sent: false, reason: 'disabled' };
    const num = normalizePhone(phone);
    if (!num) return { sent: false, reason: 'bad_phone' };

    // Teto diário (anti-ban). Checa cedo pra nem entrar na fila.
    _bumpDay();
    if (_dayCount >= DAILY_MAX()) return { sent: false, reason: 'daily_cap' };

    // Serializa: cada envio espera o anterior + gap com jitter (humano).
    const run = _gate.then(async () => {
        _bumpDay();
        if (_dayCount >= DAILY_MAX()) return { sent: false, reason: 'daily_cap' };
        const wait = _lastSentAt ? Math.max(0, (_lastSentAt + MIN_GAP_MS() + Math.floor(Math.random() * JITTER_MS())) - Date.now()) : 0;
        if (wait) await sleep(wait);
        const url = `https://api.z-api.io/instances/${INSTANCE()}/token/${TOKEN()}/send-text`;
        try {
            const ctrl = new AbortController();
            const tm = setTimeout(() => ctrl.abort(), 12000);
            const r = await fetch(url, {
                method: 'POST',
                headers: { 'Client-Token': CLIENT_TOKEN(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ phone: num, message: String(message || '') }),
                signal: ctrl.signal,
            });
            clearTimeout(tm);
            _lastSentAt = Date.now();
            const j = await r.json().catch(() => ({}));
            if (r.ok && (j.messageId || j.zaapId || j.id)) {
                _dayCount++;
                return { sent: true, id: j.messageId || j.id || j.zaapId };
            }
            return { sent: false, reason: (j && (j.error || j.message)) || `http_${r.status}` };
        } catch (e) {
            _lastSentAt = Date.now();
            return { sent: false, reason: e.name === 'AbortError' ? 'timeout' : e.message };
        }
    });
    // Mantém a corrente mesmo se este envio falhar (nunca quebra o gate).
    _gate = run.then(() => {}, () => {});
    return run;
}

/** Consulta o status da instância (conectado?). Pra monitorar ban/queda. */
async function checkStatus() {
    if (!isConfigured()) return { ok: false, reason: 'not_configured' };
    const url = `https://api.z-api.io/instances/${INSTANCE()}/token/${TOKEN()}/status`;
    try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 10000);
        const r = await fetch(url, { headers: { 'Client-Token': CLIENT_TOKEN() }, signal: ctrl.signal });
        clearTimeout(tm);
        const j = await r.json().catch(() => ({}));
        return { ok: true, connected: !!j.connected, smartphoneConnected: !!j.smartphoneConnected, raw: j };
    } catch (e) {
        return { ok: false, reason: e.name === 'AbortError' ? 'timeout' : e.message };
    }
}

module.exports = { sendText, checkStatus, isConfigured, isEnabled, normalizePhone };
