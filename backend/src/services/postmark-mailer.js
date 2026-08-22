'use strict';

/**
 * Provedor transacional (Postmark). Sem token o módulo é no-op.
 *
 * Por que Postmark pro transacional: só aceita e-mail transacional (proíbe
 * bulk/marketing), então a reputação do IP fica impecável — 99%+ de inbox. É a
 * separação que faltava: o e-mail de ACESSO pós-compra sai por aqui, com
 * reputação própria, longe do domínio queimável dos disparos frios.
 *
 *   POSTMARK_TOKEN         Server API Token (Server > API Tokens)
 *   POSTMARK_FROM          "ZapSpy.ai <acesso@dominio-verificado>"
 *   POSTMARK_STREAM        Message Stream (default: 'outbound')
 *   DELIVERY_REPLY_TO      Reply-To (opcional; default suporte)
 */

let loggedMissing = false;

function isConfigured() {
    return !!(process.env.POSTMARK_TOKEN && process.env.POSTMARK_FROM);
}

async function sendPostmarkEmail({ to, subject, html, text, replyTo }) {
    if (!isConfigured()) {
        if (!loggedMissing) {
            console.log('📧 Postmark idle — set POSTMARK_TOKEN e POSTMARK_FROM no Railway');
            loggedMissing = true;
        }
        return { sent: false, reason: 'postmark_not_configured' };
    }
    const r = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-Postmark-Server-Token': process.env.POSTMARK_TOKEN,
        },
        body: JSON.stringify({
            From: process.env.POSTMARK_FROM,
            To: to,
            Subject: subject,
            HtmlBody: html,
            TextBody: text || undefined,
            ReplyTo: replyTo || process.env.DELIVERY_REPLY_TO || 'suportwhatsdetect@gmail.com',
            MessageStream: process.env.POSTMARK_STREAM || 'outbound',
            TrackOpens: false,
            TrackLinks: 'None',
        }),
    });
    const body = await r.json().catch(() => ({}));
    // Postmark: ErrorCode 0 = ok. HTTP 200 + ErrorCode 0 é o sucesso real.
    if (!r.ok || (body && body.ErrorCode && body.ErrorCode !== 0)) {
        return { sent: false, reason: 'postmark_http', detail: (body?.Message || JSON.stringify(body)).slice(0, 200) };
    }
    return { sent: true, via: 'postmark', id: body.MessageID };
}

module.exports = { isConfigured, sendPostmarkEmail };
