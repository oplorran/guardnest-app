/**
 * Segundo ESP (Amazon SES via SMTP).
 *
 * Sem credencial o módulo é no-op. No Railway:
 *   SES_SMTP_HOST  email-smtp.us-east-1.amazonaws.com (ou a região da conta)
 *   SES_SMTP_USER  IAM SMTP user
 *   SES_SMTP_PASS  IAM SMTP password
 *   SES_FROM       noreply@dominio-verificado-no-ses
 *   SES_FROM_NAME  ZapSpy.ai (opcional)
 *   SES_SMTP_PORT  587 (opcional)
 *
 * Usado como fallback quando o ActiveCampaign recusa o campaign_send
 * (lista, 5xx, HTML de erro).
 */

let transporter = null;
let loggedMissing = false;

function isConfigured() {
    return !!(
        process.env.SES_SMTP_HOST &&
        process.env.SES_SMTP_USER &&
        process.env.SES_SMTP_PASS &&
        process.env.SES_FROM
    );
}

function getTransport() {
    if (!isConfigured()) return null;
    if (transporter) return transporter;
    let nodemailer;
    try { nodemailer = require('nodemailer'); }
    catch (e) {
        console.error('📧 SES: nodemailer não instalado:', e.message);
        return null;
    }
    transporter = nodemailer.createTransport({
        host: process.env.SES_SMTP_HOST,
        port: parseInt(process.env.SES_SMTP_PORT || '587', 10),
        secure: false,
        auth: {
            user: process.env.SES_SMTP_USER,
            pass: process.env.SES_SMTP_PASS,
        },
    });
    console.log(`📧 SES SMTP ready host=${process.env.SES_SMTP_HOST}`);
    return transporter;
}

function personalize(html, email, name) {
    const first = (name || '').trim().split(/\s+/)[0] || 'there';
    return String(html || '')
        .replace(/%EMAIL%/g, email)
        .replace(/%FIRSTNAME%/g, first)
        .replace(/%UNSUBSCRIBELINK%/g, `mailto:${process.env.SES_FROM}?subject=unsubscribe`);
}

async function sendSesEmail({ to, subject, html, name }) {
    if (!isConfigured()) {
        if (!loggedMissing) {
            console.log('📧 SES idle — set SES_SMTP_HOST/USER/PASS/FROM no Railway para ligar o 2º ESP');
            loggedMissing = true;
        }
        return { sent: false, reason: 'ses_not_configured' };
    }
    const t = getTransport();
    if (!t) return { sent: false, reason: 'ses_transport_unavailable' };
    await t.sendMail({
        from: `"${process.env.SES_FROM_NAME || 'ZapSpy.ai'}" <${process.env.SES_FROM}>`,
        to,
        subject,
        html: personalize(html, to, name),
    });
    return { sent: true, via: 'ses' };
}

module.exports = { isConfigured, sendSesEmail };
