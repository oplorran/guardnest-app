'use strict';

/**
 * Conteúdo do e-mail de acesso pós-compra. Um só lugar pra o AC (campaign_send)
 * e o Resend (HTTP) não divergirem. Link do console leva só o e-mail — o
 * cadastro não tem senha; nome é atrito extra e %FIRSTNAME% costuma vir vazio.
 */

const CONSOLE_REGISTER = (process.env.CONSOLE_REGISTER_URL || 'https://stalker.xaimonitor.com/register').trim();
const { signAccessToken } = require('../lib/access-token');

// Combos em que o backend manda o e-mail de acesso (campaign_send). spy EN/ES/FR
// estavam na automação do AC (33/44/35); passaram pra cá pra o conteúdo (sem
// rastreio, link pré-preenchido) valer pros ~73% das vendas. A inscrição na
// lista "comprou spy …" dessas três NÃO é feita no processEvent — era o gatilho
// da automação, e duplicaria o e-mail.
const BACKEND_DELIVERY = new Set([
    'spy:en', 'spy:es', 'spy:fr', 'spy:de', 'spy:pt', 'spy:it',
    'gram:en', 'gram:es', 'gram:fr', 'gram:it', 'gram:de', 'gram:pt',
]);
const AC_AUTOMATION_DELIVERY = new Set(['spy:en', 'spy:es', 'spy:fr']);
const SUPPORT_EMAIL = 'suportwhatsdetect@gmail.com';
const WA_URL = 'https://wa.me/5527998330675';

const DELIVERY_FOLDER = { en: 'ingles', es: 'espanhol', fr: 'frances', it: 'italiano', de: 'alemao', pt: 'portugues' };

const DELIVERY_STR = {
    en: { greeting: 'Dear %FIRSTNAME%,', thanks: 'Thank you for your purchase of {P}!', avail: 'Your access is ready. Use the same email you bought with — no password.', steps_title: 'To open the console:', step1: 'Tap the button below (your email is already filled in)', step2: 'Confirm your email if asked', step3: 'Start your first analysis', btn_access: 'OPEN MY CONSOLE', sat_title: 'Your Satisfaction Matters to Us', sat_body: "We understand that sometimes a product might not be the right fit. If you've changed your mind, you're covered by our 30-day money-back guarantee.", refund_line: 'You can request a full refund at any time within 30 days of your purchase date:', btn_refund: 'REQUEST A FULL REFUND', help_line: 'Need help? Chat with us on WhatsApp for instant support:', or_email: 'Or email us at', footer_rights: '© {P}. All rights reserved.', unsub: 'Unsubscribe', subject: 'Your {P} access is ready' },
    es: { greeting: 'Hola %FIRSTNAME%,', thanks: '¡Gracias por tu compra de {P}!', avail: 'Tu acceso está listo. Usa el mismo correo de la compra — sin contraseña.', steps_title: 'Para abrir el panel:', step1: 'Toca el botón (tu correo ya está rellenado)', step2: 'Confirma tu correo si te lo piden', step3: 'Empieza tu primer análisis', btn_access: 'ABRIR MI PANEL', sat_title: 'Tu satisfacción nos importa', sat_body: 'Entendemos que a veces un producto puede no ser lo que esperabas. Si cambiaste de opinión, estás cubierto por nuestra garantía de devolución de 30 días.', refund_line: 'Puedes solicitar un reembolso completo en cualquier momento dentro de los 30 días posteriores a tu compra:', btn_refund: 'SOLICITAR REEMBOLSO', help_line: '¿Necesitas ayuda? Chatea con nosotros por WhatsApp:', or_email: 'O escríbenos a', footer_rights: '© {P}. Todos los derechos reservados.', unsub: 'Cancelar suscripción', subject: 'Tu acceso a {P} está listo' },
    fr: { greeting: 'Bonjour %FIRSTNAME%,', thanks: 'Merci pour votre achat de {P} !', avail: "Votre accès est prêt. Utilisez l'e-mail de votre achat — pas de mot de passe.", steps_title: 'Pour ouvrir la console :', step1: 'Appuyez sur le bouton (votre e-mail est déjà renseigné)', step2: 'Confirmez votre e-mail si on vous le demande', step3: 'Lancez votre première analyse', btn_access: 'OUVRIR MA CONSOLE', sat_title: 'Votre satisfaction compte pour nous', sat_body: "Nous comprenons qu'un produit ne convient pas toujours. Si vous avez changé d'avis, vous êtes couvert par notre garantie de remboursement de 30 jours.", refund_line: 'Vous pouvez demander un remboursement complet à tout moment dans les 30 jours suivant votre achat :', btn_refund: 'DEMANDER UN REMBOURSEMENT', help_line: "Besoin d'aide ? Discutez avec nous sur WhatsApp :", or_email: 'Ou écrivez-nous à', footer_rights: '© {P}. Tous droits réservés.', unsub: 'Se désabonner', subject: 'Votre accès {P} est prêt' },
    it: { greeting: 'Ciao %FIRSTNAME%,', thanks: 'Grazie per il tuo acquisto di {P}!', avail: "Il tuo accesso è pronto. Usa l'e-mail dell'acquisto — nessuna password.", steps_title: 'Per aprire la console:', step1: 'Tocca il pulsante (la tua e-mail è già compilata)', step2: "Conferma l'e-mail se richiesto", step3: 'Avvia la prima analisi', btn_access: 'APRI LA CONSOLE', sat_title: 'La tua soddisfazione conta per noi', sat_body: 'Comprendiamo che a volte un prodotto potrebbe non essere adatto. Se hai cambiato idea, sei coperto dalla nostra garanzia di rimborso di 30 giorni.', refund_line: "Puoi richiedere un rimborso completo in qualsiasi momento entro 30 giorni dall'acquisto:", btn_refund: 'RICHIEDI UN RIMBORSO', help_line: 'Hai bisogno di aiuto? Scrivici su WhatsApp:', or_email: 'Oppure scrivici a', footer_rights: '© {P}. Tutti i diritti riservati.', unsub: 'Annulla iscrizione', subject: 'Il tuo accesso a {P} è pronto' },
    de: { greeting: 'Hallo %FIRSTNAME%,', thanks: 'Danke für deinen Kauf von {P}!', avail: 'Dein Zugang ist bereit. Nutze die E-Mail deines Kaufs — kein Passwort.', steps_title: 'So öffnest du die Konsole:', step1: 'Tippe auf den Button (deine E-Mail ist schon eingetragen)', step2: 'Bestätige deine E-Mail, falls gefragt', step3: 'Starte deine erste Analyse', btn_access: 'KONSOLE ÖFFNEN', sat_title: 'Deine Zufriedenheit ist uns wichtig', sat_body: 'Wir verstehen, dass ein Produkt nicht immer passt. Wenn du es dir anders überlegt hast, bist du durch unsere 30-tägige Geld-zurück-Garantie abgesichert.', refund_line: 'Du kannst innerhalb von 30 Tagen nach dem Kauf jederzeit eine volle Rückerstattung anfordern:', btn_refund: 'RÜCKERSTATTUNG ANFORDERN', help_line: 'Brauchst du Hilfe? Schreib uns auf WhatsApp:', or_email: 'Oder schreib uns an', footer_rights: '© {P}. Alle Rechte vorbehalten.', unsub: 'Abmelden', subject: 'Dein {P}-Zugang ist bereit' },
    pt: { greeting: 'Olá %FIRSTNAME%,', thanks: 'Obrigado pela sua compra do {P}!', avail: 'Seu acesso está pronto. Use o mesmo e-mail da compra — sem senha.', steps_title: 'Para abrir o console:', step1: 'Toque no botão (seu e-mail já vem preenchido)', step2: 'Confirme o e-mail se pedir', step3: 'Comece sua primeira análise', btn_access: 'ABRIR MEU CONSOLE', sat_title: 'A sua satisfação é importante para nós', sat_body: 'Entendemos que às vezes um produto pode não ser o ideal. Se você mudou de ideia, está protegido pela nossa garantia de reembolso de 30 dias.', refund_line: 'Você pode solicitar o reembolso total a qualquer momento dentro de 30 dias após a compra:', btn_refund: 'SOLICITAR REEMBOLSO', help_line: 'Precisa de ajuda? Fale com a gente no WhatsApp:', or_email: 'Ou escreva para', footer_rights: '© {P}. Todos os direitos reservados.', unsub: 'Cancelar inscrição', subject: 'Seu acesso ao {P} está pronto' },
};

function renderDeliveryStrings(raw, product) {
    const out = {};
    for (const [k, v] of Object.entries(raw || DELIVERY_STR.en)) out[k] = String(v).split('{P}').join(product);
    return out;
}

// `src=access_email` marca a origem do clique: o console usa isso pra (a)
// atribuir o cadastro (acq_source) e (b) registrar a CHEGADA na página de
// cadastro (first-party), medindo "clicou mas não cadastrou" sem depender do
// rastreio de clique do Resend (que reescreveria o link e arranharia a
// reputação do e-mail transacional).
function accessUrlForAc(lang) {
    const base = `${CONSOLE_REGISTER}?email=%EMAIL%&src=access_email`;
    return lang ? `${base}&lang=${encodeURIComponent(lang)}` : base;
}

function accessUrlForBuyer(email, lang, saleCode, funnel) {
    // Plaintext params stay for fail-open (older console / token disabled): the
    // console still prefills the e-mail and opens the right language.
    const p = new URLSearchParams({ email: String(email || '').trim() });
    if (lang) p.set('lang', String(lang));
    p.set('src', 'access_email');
    // Signed token: pins the e-mail (locked) + carries the sale_code so the
    // account is linked to the purchase. Null (no shared secret) → skipped.
    const tok = signAccessToken({ email, saleCode, funnel, lang });
    if (tok) p.set('tok', tok);
    return `${CONSOLE_REGISTER}?${p.toString()}`;
}

function deliveryCtx(t, s) {
    // Sem links de reembolso: apontavam pra zappdetect.com (cross-domain do
    // remetente xaimonitor.com), o que derruba a confiança no Gmail. O reembolso
    // segue disponível dentro do console e pelo suporte (WhatsApp/e-mail abaixo).
    return {
        lang: t.lang, product: t.product, s,
        accessUrl: accessUrlForAc(t.lang),
        waUrl: WA_URL,
        supportEmail: SUPPORT_EMAIL,
    };
}

function buildDeliveryHtml(ctx) {
    const s = ctx.s;
    return `<!DOCTYPE html><html lang="${ctx.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#111827;padding:24px;text-align:center;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:.5px;">${ctx.product}</td></tr>
<tr><td style="padding:32px 28px 8px;">
<p style="font-size:16px;margin:0 0 16px;">${s.greeting}</p>
<h1 style="font-size:22px;line-height:1.3;margin:0 0 12px;color:#111827;">${s.thanks}</h1>
<p style="font-size:15px;line-height:1.6;margin:0 0 20px;color:#374151;">${s.avail}</p>
<p style="font-size:15px;font-weight:bold;margin:0 0 10px;color:#111827;">${s.steps_title}</p>
<ol style="font-size:15px;line-height:1.7;color:#374151;margin:0 0 24px;padding-left:20px;"><li>${s.step1}</li><li>${s.step2}</li><li>${s.step3}</li></ol>
<div style="text-align:center;margin:0 0 28px;"><a href="${ctx.accessUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;padding:14px 32px;border-radius:8px;">${s.btn_access}</a></div>
<hr style="border:none;border-top:1px solid #e5e7eb;margin:8px 0 20px;">
<p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 6px;">${s.help_line} <a href="${ctx.waUrl}" style="color:#2563eb;">WhatsApp</a></p>
<p style="font-size:14px;line-height:1.6;color:#374151;margin:0 0 20px;">${s.or_email} <a href="mailto:${ctx.supportEmail}" style="color:#2563eb;">${ctx.supportEmail}</a></p>
</td></tr>
<tr><td style="background:#f9fafb;padding:18px 28px;text-align:center;font-size:12px;color:#9ca3af;">
<p style="margin:0 0 6px;">${s.footer_rights}</p>
<p style="margin:0;"><a href="%UNSUBSCRIBELINK%" style="color:#9ca3af;">${s.unsub}</a></p>
<p style="margin:8px 0 0;">%SENDER-INFO-SINGLELINE%</p>
</td></tr></table></td></tr></table></body></html>`;
}

function buildDeliveryText(ctx) {
    const s = ctx.s;
    return `${s.greeting}\n\n${s.thanks}\n\n${s.avail}\n\n${s.steps_title}\n1. ${s.step1}\n2. ${s.step2}\n3. ${s.step3}\n\n${s.btn_access}: ${ctx.accessUrl}\n\n${s.help_line} ${ctx.waUrl}\n${s.or_email} ${ctx.supportEmail}\n\n${s.footer_rights}\n${s.unsub}: %UNSUBSCRIBELINK%\n%SENDER-INFO-SINGLELINE%`;
}

function personalize(html, email, name) {
    const local = String(email || '').split('@')[0] || '';
    const first = (name || '').trim().split(/\s+/)[0] || local || 'there';
    const unsub = `mailto:${SUPPORT_EMAIL}?subject=unsubscribe`;
    return String(html || '')
        .replace(/%EMAIL%/g, email || '')
        .replace(/%FIRSTNAME%/g, first)
        .replace(/%UNSUBSCRIBELINK%/g, unsub)
        .replace(/%SENDER-INFO-SINGLELINE%/g, '');
}

function renderForSend({ funnel, lang, email, name, saleCode }) {
    const product = funnel === 'gram' ? 'Gram Detect' : 'X Ai Monitor';
    const locale = DELIVERY_STR[lang] ? lang : 'en';
    const s = renderDeliveryStrings(DELIVERY_STR[locale], product);
    const ctx = deliveryCtx({ funnel, lang: locale, product }, s);
    ctx.accessUrl = accessUrlForBuyer(email, locale, saleCode, funnel);
    return {
        subject: personalize(s.subject, email, name),
        html: personalize(buildDeliveryHtml(ctx), email, name),
        text: personalize(buildDeliveryText(ctx), email, name),
    };
}

module.exports = {
    CONSOLE_REGISTER, BACKEND_DELIVERY, AC_AUTOMATION_DELIVERY, DELIVERY_FOLDER, DELIVERY_STR,
    renderDeliveryStrings, deliveryCtx, buildDeliveryHtml, buildDeliveryText,
    personalize, renderForSend, accessUrlForAc, accessUrlForBuyer,
};
