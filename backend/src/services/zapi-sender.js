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
        const j = await r.json().catch(() => ({}));
        if (r.ok && (j.messageId || j.zaapId || j.id)) {
            return { sent: true, id: j.messageId || j.id || j.zaapId };
        }
        return { sent: false, reason: (j && (j.error || j.message)) || `http_${r.status}` };
    } catch (e) {
        return { sent: false, reason: e.name === 'AbortError' ? 'timeout' : e.message };
    }
}

module.exports = { sendText, isConfigured, isEnabled, normalizePhone };
