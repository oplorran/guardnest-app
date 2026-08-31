'use strict';

/**
 * Provedor transacional (Resend). Sem API key o módulo é no-op.
 *
 * Por que existe separado do AC: o e-mail de acesso pós-compra saía do mesmo
 * domínio/reputação dos disparos frios. Em 20-21/08 o volume de blast 25x
 * derrubou a caixa de entrada e a conversão de comprador em conta caiu de
 * 55% para 20%. Transacional precisa de reputação própria.
 *
 *   RESEND_API_KEY   re_...
 *   RESEND_FROM      "ZapSpy.ai <acesso@dominio-verificado>"
 */

let loggedMissing = false;

function isConfigured() {
    return !!(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
}

async function sendResendEmail({ to, subject, html, text, replyTo, from }) {
    if (!isConfigured()) {
        if (!loggedMissing) {
            console.log('📧 Resend idle — set RESEND_API_KEY e RESEND_FROM no Railway');
            loggedMissing = true;
        }
        return { sent: false, reason: 'resend_not_configured' };
    }
    const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            // `from` opcional por chamada (ex.: suporte@ p/ CRM) — precisa ser
            // do mesmo domínio verificado no Resend; senão cai no padrão.
            from: from || process.env.RESEND_FROM,
            to: [to],
            subject,
            html,
            text: text || undefined,
            reply_to: replyTo || 'suportwhatsdetect@gmail.com',
        }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
        return { sent: false, reason: 'resend_http', detail: (body?.message || JSON.stringify(body)).slice(0, 200) };
    }
    return { sent: true, via: 'resend', id: body.id };
}

module.exports = { isConfigured, sendResendEmail };
