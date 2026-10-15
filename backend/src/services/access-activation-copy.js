'use strict';

/**
 * Cadência e texto da régua de acesso.
 *
 * O e-mail da compra sai na hora. Quem não cria conta recebe follow-ups com
 * assunto diferente a cada toque, no domínio transacional (não no blast).
 *
 * Modo rápido (padrão): carência no máximo 3h e intervalos em horas.
 * ACCESS_ACTIVATION_FAST=0 volta a respeitar a carência e os gaps em dias
 * do ambiente, sem teto.
 */

function fast() { return process.env.ACCESS_ACTIVATION_FAST !== '0'; }

function graceHoras() {
    const n = parseInt(process.env.ACCESS_ACTIVATION_GRACE_HOURS || '3', 10);
    const base = Number.isFinite(n) && n >= 1 ? n : 3;
    if (!fast()) return base;
    return Math.min(base, 3);
}

function gapsMsList() {
    if (!fast()) {
        const raw = (process.env.ACCESS_ACTIVATION_GAPS || '1,2,4,6').split(',')
            .map((s) => parseFloat(s.trim())).filter((n) => Number.isFinite(n) && n >= 0);
        const days = raw.length ? raw : [1, 2, 4, 6];
        return days.map((d) => d * 86400000);
    }
    const raw = (process.env.ACCESS_ACTIVATION_GAPS_HOURS || '4,10,24,48,72,120').split(',')
        .map((s) => parseFloat(s.trim())).filter((n) => Number.isFinite(n) && n >= 2);
    const hours = raw.length ? raw : [4, 10, 24, 48, 72, 120];
    return hours.map((h) => h * 3600000);
}

function tetoDia() {
    const n = parseInt(process.env.ACCESS_ACTIVATION_DAILY || '350', 10);
    const base = Number.isFinite(n) && n >= 1 ? n : 350;
    if (!fast()) return base;
    return Math.max(base, 350);
}

function naHora(row, gapsMs) {
    if (!row.last_at) return true;
    const t = Number(row.touches || 0);
    const gap = gapsMs[Math.min(Math.max(t - 1, 0), gapsMs.length - 1)];
    return Date.now() >= new Date(row.last_at).getTime() + gap;
}

const COPY = {
    pt: [
        { subject: 'Seu acesso ao painel ainda não foi aberto', title: 'Você pagou e o painel está pronto', body: 'Falta abrir. Toque no botão, confirme o e-mail da compra e entre. Sem senha.' },
        { subject: 'Falta 1 clique para entrar no painel', title: 'Seu acesso continua te esperando', body: 'A compra já está paga. O botão abaixo abre o painel com o seu e-mail preenchido.' },
        { subject: 'Você pagou — o painel continua te esperando', title: 'Ainda não vimos o seu acesso', body: 'Quem entra começa a primeira análise em cerca de 30 segundos. O link é o mesmo da compra.' },
        { subject: 'Sua primeira análise ainda não começou', title: 'O painel está parado no seu nome', body: 'Abra pelo celular. Se você está no computador, abra este e-mail no telefone e toque no botão.' },
        { subject: 'O link do seu painel está aqui', title: 'Um toque e você entra', body: 'Use o mesmo e-mail da compra. Não precisa criar senha.' },
        { subject: 'Lembrete: seu acesso está parado', title: 'Último lembrete do seu painel', body: 'O acesso que você comprou segue disponível. Toque para entrar e começar.' },
    ],
    es: [
        { subject: 'Tu acceso al panel todavía no se abrió', title: 'Pagaste y el panel está listo', body: 'Falta entrar. Toca el botón, confirma el correo de la compra y entra. Sin contraseña.' },
        { subject: 'Falta 1 clic para entrar al panel', title: 'Tu acceso sigue esperándote', body: 'La compra ya está pagada. El botón abre el panel con tu correo ya escrito.' },
        { subject: 'Pagaste — el panel sigue esperándote', title: 'Todavía no vimos tu acceso', body: 'Quien entra empieza el primer análisis en unos 30 segundos. El enlace es el de la compra.' },
        { subject: 'Tu primer análisis todavía no empezó', title: 'El panel está parado a tu nombre', body: 'Ábrelo en el celular. Si estás en la computadora, abre este correo en el teléfono y toca el botón.' },
        { subject: 'El enlace de tu panel está aquí', title: 'Un toque y entras', body: 'Usa el mismo correo de la compra. No hace falta crear contraseña.' },
        { subject: 'Recordatorio: tu acceso está parado', title: 'Último recordatorio de tu panel', body: 'El acceso que compraste sigue disponible. Toca para entrar y empezar.' },
    ],
    en: [
        { subject: 'Your dashboard access still has not been opened', title: 'You paid and the dashboard is ready', body: 'You just need to open it. Tap the button, confirm the purchase email, and go in. No password.' },
        { subject: 'One tap left to open your dashboard', title: 'Your access is still waiting', body: 'The purchase is already paid. The button opens the dashboard with your email filled in.' },
        { subject: 'You paid — your dashboard is still waiting', title: 'We still have not seen you sign in', body: 'Once you are in, the first analysis takes about 30 seconds. This is the same link from your purchase.' },
        { subject: 'Your first analysis has not started', title: 'The dashboard is sitting under your name', body: 'Open it on your phone. If you are on a computer, open this email on your phone and tap the button.' },
        { subject: 'Your dashboard link is here', title: 'One tap and you are in', body: 'Use the same email you bought with. You do not need to create a password.' },
        { subject: 'Reminder: your access is still waiting', title: 'Last reminder about your dashboard', body: 'The access you paid for is still available. Tap to sign in and start.' },
    ],
    fr: [
        { subject: 'Ton accès au tableau de bord n\'est pas encore ouvert', title: 'Tu as payé et le tableau de bord est prêt', body: 'Il reste à l\'ouvrir. Appuie sur le bouton, confirme l\'e-mail de l\'achat et entre. Sans mot de passe.' },
        { subject: 'Plus qu\'un clic pour entrer', title: 'Ton accès t\'attend toujours', body: 'L\'achat est déjà payé. Le bouton ouvre le tableau de bord avec ton e-mail déjà rempli.' },
        { subject: 'Tu as payé — le tableau de bord t\'attend', title: 'On n\'a pas encore vu ta connexion', body: 'Une fois dedans, la première analyse prend environ 30 secondes. C\'est le même lien que l\'achat.' },
        { subject: 'Ta première analyse n\'a pas commencé', title: 'Le tableau de bord est en attente à ton nom', body: 'Ouvre-le sur ton téléphone. Si tu es sur un ordinateur, ouvre cet e-mail sur le téléphone et appuie sur le bouton.' },
        { subject: 'Le lien de ton tableau de bord est ici', title: 'Un clic et tu entres', body: 'Utilise le même e-mail que l\'achat. Pas besoin de créer un mot de passe.' },
        { subject: 'Rappel : ton accès est en attente', title: 'Dernier rappel pour ton tableau de bord', body: 'L\'accès que tu as payé est toujours disponible. Appuie pour entrer et commencer.' },
    ],
    it: [
        { subject: 'Il tuo accesso al pannello non è ancora stato aperto', title: 'Hai pagato e il pannello è pronto', body: 'Manca solo aprirlo. Tocca il pulsante, conferma l\'email dell\'acquisto ed entra. Senza password.' },
        { subject: 'Manca 1 tocco per entrare nel pannello', title: 'Il tuo accesso ti sta aspettando', body: 'L\'acquisto è già pagato. Il pulsante apre il pannello con la tua email già compilata.' },
        { subject: 'Hai pagato — il pannello ti aspetta ancora', title: 'Non abbiamo ancora visto il tuo accesso', body: 'Una volta dentro, la prima analisi richiede circa 30 secondi. È lo stesso link dell\'acquisto.' },
        { subject: 'La tua prima analisi non è ancora iniziata', title: 'Il pannello è fermo a tuo nome', body: 'Aprilo dal telefono. Se sei al computer, apri questa email sul telefono e tocca il pulsante.' },
        { subject: 'Il link del tuo pannello è qui', title: 'Un tocco e entri', body: 'Usa la stessa email dell\'acquisto. Non serve creare una password.' },
        { subject: 'Promemoria: il tuo accesso è fermo', title: 'Ultimo promemoria del tuo pannello', body: 'L\'accesso che hai pagato è ancora disponibile. Tocca per entrare e iniziare.' },
    ],
    de: [
        { subject: 'Dein Panel-Zugang wurde noch nicht geöffnet', title: 'Du hast bezahlt und das Panel ist bereit', body: 'Du musst es nur öffnen. Tippe auf den Button, bestätige die Kauf-E-Mail und geh rein. Ohne Passwort.' },
        { subject: 'Noch 1 Tipp bis zum Panel', title: 'Dein Zugang wartet noch', body: 'Der Kauf ist bezahlt. Der Button öffnet das Panel mit deiner E-Mail schon ausgefüllt.' },
        { subject: 'Du hast bezahlt — das Panel wartet weiter', title: 'Wir haben deinen Login noch nicht gesehen', body: 'Drinnen dauert die erste Analyse etwa 30 Sekunden. Es ist derselbe Link aus dem Kauf.' },
        { subject: 'Deine erste Analyse hat noch nicht begonnen', title: 'Das Panel wartet auf dich', body: 'Öffne es auf dem Handy. Wenn du am Computer bist, öffne diese E-Mail auf dem Telefon und tippe auf den Button.' },
        { subject: 'Dein Panel-Link ist hier', title: 'Ein Tipp und du bist drin', body: 'Nutze dieselbe E-Mail wie beim Kauf. Du musst kein Passwort anlegen.' },
        { subject: 'Erinnerung: dein Zugang wartet', title: 'Letzte Erinnerung an dein Panel', body: 'Der Zugang, den du bezahlt hast, ist weiter verfügbar. Tippe, um reinzugehen und anzufangen.' },
    ],
};

function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderFollowup(lang, touch, url) {
    const pack = COPY[lang] || COPY.en;
    const c = pack[Math.min(Math.max(Number(touch) || 0, 0), pack.length - 1)];
    const safeUrl = esc(url);
    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;">
<tr><td style="padding:36px 36px 28px 36px;color:#222;font-size:16px;line-height:1.55;">
<p style="margin:0 0 12px 0;font-size:20px;font-weight:bold;">${esc(c.title)}</p>
<p style="margin:0 0 22px 0;">${esc(c.body)}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td align="center" style="background:#111;border-radius:6px;">
<a href="${safeUrl}" target="_blank" style="display:inline-block;padding:14px 28px;color:#fff;text-decoration:none;font-size:16px;font-weight:bold;">${lang === 'pt' ? 'Abrir meu painel' : lang === 'es' ? 'Abrir mi panel' : lang === 'fr' ? 'Ouvrir mon tableau de bord' : lang === 'it' ? 'Apri il mio pannello' : lang === 'de' ? 'Mein Panel öffnen' : 'Open my dashboard'}</a>
</td></tr></table>
</td></tr></table>
</td></tr></table></body></html>`;
    const text = `${c.title}\n\n${c.body}\n\n${url}`;
    return { subject: c.subject, html, text };
}

module.exports = { fast, graceHoras, gapsMsList, tetoDia, naHora, renderFollowup, COPY };
