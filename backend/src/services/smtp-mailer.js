'use strict';

/**
 * Provedor transacional por SMTP. Sem host/usuário o módulo é no-op.
 *
 * Por que existe: em 4/set a conta do Resend foi suspensa e a chave revogada.
 * O e-mail de acesso tinha para onde cair (AC), mas o CRM de suporte não — ele
 * chamava o resend-mailer direto, e todo agente passou a ver `falha_envio` ao
 * responder um chamado. Cliente escrevendo e ninguém conseguindo responder.
 *
 * SMTP resolve isso sem depender de aprovação de cadastro: qualquer caixa que
 * você já tenha serve, inclusive a do suporte no Gmail (limite de ~500/dia com
 * senha de app, folgado para o volume de chamados). Não é o destino final — é
 * o caminho que não pode faltar quando o provedor principal cai.
 *
 *   SMTP_HOST     smtp.gmail.com
 *   SMTP_PORT     587 (STARTTLS) ou 465 (TLS direto)
 *   SMTP_USER     suportwhatsdetect@gmail.com
 *   SMTP_PASS     senha de app (não a senha da conta)
 *   SMTP_FROM     "ZapSpy Support <suportwhatsdetect@gmail.com>"
 *   SMTP_REPLY_TO endereço que substitui o Reply-To do chamador (ver abaixo)
 *
 * Sobre o SMTP_REPLY_TO: o CRM manda Reply-To como suporte+REF-XXX@xaimonitor.com,
 * e o webhook que casava essa resposta de volta ao chamado é o Resend Inbound.
 * Com a conta suspensa, esse endereço virou buraco negro — a resposta do cliente
 * sairia da caixa dele e não chegaria em lugar nenhum. Enquanto o inbound não
 * voltar, aponte para uma caixa que alguém leia (a do suporte no Gmail). Perde-se
 * o casamento automático com o protocolo, mas o cliente é respondido.
 */

const nodemailer = require('nodemailer');

let transporte = null;
let avisouFalta = false;

function isConfigured() {
    return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function pegaTransporte() {
    if (transporte) return transporte;
    const port = parseInt(process.env.SMTP_PORT || '587', 10);
    transporte = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
    return transporte;
}

async function sendSmtpEmail({ to, subject, html, text, replyTo }) {
    if (!isConfigured()) {
        if (!avisouFalta) {
            console.log('📧 SMTP ocioso — falta SMTP_HOST, SMTP_USER e SMTP_PASS');
            avisouFalta = true;
        }
        return { sent: false, reason: 'smtp_not_configured' };
    }
    try {
        // O `from` do chamador é ignorado de propósito. Servidor SMTP autenticado
        // recusa remetente que não seja a conta (ou um alias verificado), e o
        // Gmail em especial reescreve ou rejeita. O Reply-To é preservado, que é
        // o que carrega o protocolo do chamado de volta pra thread.
        const info = await pegaTransporte().sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to,
            subject,
            html,
            text: text || undefined,
            replyTo: (process.env.SMTP_REPLY_TO || '').trim() || replyTo || undefined,
        });
        return { sent: true, via: 'smtp', id: info.messageId };
    } catch (e) {
        return { sent: false, reason: 'smtp_error', detail: String(e.message || e).slice(0, 200) };
    }
}

module.exports = { isConfigured, sendSmtpEmail };
