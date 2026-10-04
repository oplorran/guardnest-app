'use strict';

/**
 * Acesso por WhatsApp NA COMPRA (minuto zero) — 2º canal junto do e-mail.
 *
 * Chamado pelo delivery (fire-and-forget) quando o acesso é entregue. Busca o
 * WhatsApp do PRÓPRIO comprador (leads.whatsapp), pega o link de 1 clique do
 * console (ação access_link, SEM reenviar e-mail) e manda por WhatsApp. Dedup
 * por e-mail (2 dias) pra não repetir em postback duplicado. Fail-open.
 */
const pool = require('./../database');
const zapi = require('./zapi-sender');
const zapiLog = require('./zapi-log');

function waMensagem(lang, url) {
    const L = {
        pt: `✅ Seu acesso ao ZapSpy.ai está pronto!\n\nEntre com 1 clique:\n${url}\n\nSuas análises e relatórios estão te esperando no painel.`,
        es: `✅ ¡Tu acceso a ZapSpy.ai está listo!\n\nEntra con 1 clic:\n${url}\n\nTus análisis e informes te esperan en el panel.`,
        en: `✅ Your ZapSpy.ai access is ready!\n\nTap to log in:\n${url}\n\nYour analyses and reports are waiting in your dashboard.`,
        fr: `✅ Votre accès ZapSpy.ai est prêt !\n\nConnectez-vous en 1 clic :\n${url}\n\nVos analyses et rapports vous attendent dans le tableau de bord.`,
        it: `✅ Il tuo accesso a ZapSpy.ai è pronto!\n\nAccedi con 1 tocco:\n${url}\n\nLe tue analisi e i report ti aspettano nel pannello.`,
        de: `✅ Ihr ZapSpy.ai-Zugang ist bereit!\n\nMit 1 Klick einloggen:\n${url}\n\nIhre Analysen und Berichte warten im Dashboard.`,
    };
    return L[lang] || L.en;
}

async function accessLink(email, lang) {
    const url = (process.env.SUPPORT_ACTIONS_URL || '').trim();
    const tok = (process.env.SUPPORT_ACTIONS_TOKEN || '').trim();
    if (!url || !tok) return null;
    try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 12000);
        const r = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'access_link', email, lang }),
            signal: ctrl.signal,
        });
        clearTimeout(tm);
        const j = await r.json().catch(() => ({}));
        return j && j.url ? j.url : null;
    } catch (_e) { return null; }
}

// Dispara WhatsApp de acesso pro comprador. Não lança. Retorna {sent,reason}.
async function sendAtPurchase(email, lang) {
    try {
        if (!zapi.isEnabled()) return { sent: false, reason: 'disabled' };
        const em = String(email || '').trim().toLowerCase();
        if (!em) return { sent: false, reason: 'no_email' };

        // Número do próprio comprador (leads.whatsapp).
        const q = await pool.query(
            `SELECT NULLIF(regexp_replace(COALESCE(whatsapp,''),'[^0-9]','','g'),'') AS w
               FROM leads WHERE lower(email)=$1 AND whatsapp IS NOT NULL
               ORDER BY created_at DESC LIMIT 1`, [em]
        ).catch(() => ({ rows: [] }));
        const phone = q.rows[0] && q.rows[0].w;
        if (!phone || phone.length < 8) return { sent: false, reason: 'no_phone' };

        // Dedup: já mandamos WhatsApp de acesso pra esse e-mail nos últimos 2 dias?
        await zapiLog.ensureTable();
        const dup = await pool.query(
            `SELECT 1 FROM zapi_sends WHERE lower(email)=$1 AND sent_at > now()-interval '2 days' LIMIT 1`, [em]
        ).catch(() => ({ rows: [] }));
        if (dup.rows.length) return { sent: false, reason: 'already_sent' };

        const url = await accessLink(em, lang || 'en');
        if (!url) return { sent: false, reason: 'no_link' };

        const w = await zapi.sendText(phone, waMensagem(lang || 'en', url));
        if (w.sent) {
            await zapiLog.recordSend({ messageId: w.id, phone, email: em, kind: 'purchase' });
            return { sent: true };
        }
        return { sent: false, reason: w.reason || 'send_failed' };
    } catch (e) {
        return { sent: false, reason: e.message };
    }
}

module.exports = { sendAtPurchase, waMensagem };
