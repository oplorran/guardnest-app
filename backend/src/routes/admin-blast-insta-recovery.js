/**
 * Blast — RECUPERAÇÃO do funil de Instagram (Gram Spy / Gram Detect).
 *
 * DIFERENTE do admin-blast-insta.js (que é LANÇAMENTO: convida a base do
 * WhatsApp a conhecer o funil novo). Aqui a audiência são os PRÓPRIOS leads do
 * funil de Instagram — quem pesquisou um @, deixou contato no lead-capture e NÃO
 * comprou. Promessa e copy são de Instagram (não WhatsApp), então tudo é isolado.
 *
 * Isolamento total:
 *   - Audiência = insta_stalker_leads (converted=false, language=X), dedup email.
 *   - Categoria própria `blast_insta_recovery_v1` na email_dispatch_log — não
 *     colide com blast_insta_v1 (lançamento) nem blast_recovery_v3 (WhatsApp).
 *   - Assets próprios em blast_assets_insta_recovery (por language, email_num).
 *
 * Sequência (3 e-mails, drip):
 *   #1 (D0)  lembrete: "seu relatório ficou pronto mas está bloqueado" -> funil
 *   #2 (D1)  prova+urgência: "o perfil teve nova atividade"            -> funil
 *   #3 (D3)  oferta final: 50% OFF                                     -> checkout 50%
 *   Encadeamento: #N (N>1) só vai para quem já recebeu #N-1 como 'sent'.
 *
 * Rotas (prefixo /api/admin/dispatch/blast-insta-recovery/):
 *   POST /create-assets     -> cria/recupera list+message+campaign no AC (por email#)
 *   GET  /assets            -> lista assets provisionados
 *   GET  /preview/:lang     -> renderiza HTML p/ QA (?emailNum=1|2|3)
 *   POST /test              -> envia 1 email de teste (body: {email, emailNum})
 *   GET  /audience-count    -> conta leads elegíveis (?language&emailNum)
 *   POST /start             -> dispara em background (body: {language, emailNum, dryRun, limit})
 *   GET  /status            -> progresso ao vivo
 *   POST /stop              -> aborta o run em curso
 *   GET  /metrics           -> enviados por onda + audiência restante
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const blastGuard = require('../services/blast-guard');
const { BLAST_FROM_EMAIL } = require('../services/blast-sender');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { baseLinks } = require('../lib/link-base');

const BLAST_CATEGORY = 'blast_insta_recovery_v1';
const MAX_EMAIL = 3;
const LANGS = ['en', 'pt', 'es', 'fr', 'it', 'de'];
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();

// Só o caminho: o host sai de baseLinks() em tempo de envio. `zappdetect.com`
// está na Spamhaus DBL como phishing (127.0.1.4) no DOMÍNIO RAIZ, então nenhum
// subdomínio serve — e o filtro lê as URLs do corpo contra a DBL antes de julgar
// remetente, o que bloqueava o e-mail inteiro por causa do link.
const FUNNEL_PATH = {
    en: '/insta-en/',
    es: '/insta-es/',
    fr: '/insta-fr/',
    pt: '/insta-pt/',
    it: '/insta-it/',
    de: '/insta-de/',
};

// Checkouts com 50% OFF do e-mail #3 (Gram Detect). Há 2 planos no front (basic
// e complete); o #3 fala em "full/complete report", então o botão usa COMPLETE
// por padrão. Ambos ficam configurados e sobrescrevíveis por env. ?upsell=true
// espelha o front p/ manter a cadeia de 1-click; o email na querystring (setado
// em buildCtaUrl) herda a identidade nos upsells. O e-mail #3 NÃO manda o
// e-mail real na PerfectPay: passa por /go/pp que aplica o look-alike.
// 09/set: o #3 passa a apontar pro PRODUTO SEM-AFILIAÇÃO (só e-mail), email3 =
// $27 na escada padrão (EN PPU38CQG11P / ES PPU38CQG13E). Fecha o furo do cookie
// de afiliado (a venda do NOSSO e-mail ia pro afiliado) e leva o comprador pra
// página black do upsell (o /api/upsell-mode reconhece PPPBFDCL/PPPBFDCM).
// ATENÇÃO RENDER: se as envs INSTA_RECOVERY_CHECKOUT_50OFF_EN_* /
// INSTA_CHECKOUT_URL_ES_COMPLETE estiverem setadas com o produto ANTIGO, elas
// vencem este default — remover/atualizar lá. PT não tem produto novo → segue igual.
const CHECKOUT_50OFF = {
    en: {
        basic: (process.env.INSTA_RECOVERY_CHECKOUT_50OFF_EN_BASIC || 'https://paggins.com/checkout/a4618297-ea86-48a2-8a42-abc8a6729d19').trim(),
        complete: (process.env.INSTA_RECOVERY_CHECKOUT_50OFF_EN_COMPLETE || process.env.INSTA_RECOVERY_CHECKOUT_50OFF_EN || 'https://paggins.com/checkout/a4618297-ea86-48a2-8a42-abc8a6729d19').trim(),
    },
    es: {
        complete: (process.env.INSTA_CHECKOUT_URL_ES_COMPLETE || 'https://go.centerpag.com/PPU38CQG13E?upsell=true').trim(),
    },
    pt: {
        complete: (process.env.INSTA_CHECKOUT_URL_PT_COMPLETE || 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true').trim(),
    },
    // FR/IT/DE → produto sem-afiliação (só e-mail), email3 = $27.
    fr: {
        complete: (process.env.INSTA_RECOVERY_CHECKOUT_50OFF_FR_COMPLETE || 'https://go.centerpag.com/PPU38CQG13C?upsell=true').trim(),
    },
    it: {
        complete: (process.env.INSTA_RECOVERY_CHECKOUT_50OFF_IT_COMPLETE || 'https://go.centerpag.com/PPU38CQG124?upsell=true').trim(),
    },
    de: {
        complete: (process.env.INSTA_RECOVERY_CHECKOUT_50OFF_DE_COMPLETE || 'https://go.centerpag.com/PPU38CQG12B?upsell=true').trim(),
    },
};

function emptyStatus() {
    return {
        running: false, language: null, emailNum: null, total: 0, processed: 0, success: 0, failed: 0,
        invalid: 0, skipped: 0, softFailed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = {};
for (const l of LANGS) blastStatus[l] = emptyStatus();

// ==================== AC API helpers ====================

async function parseAcResponse(r, action) {
    const txt = await r.text();
    if (!txt || !txt.trim()) return { result_code: 0, result_message: `AC ${action} empty (HTTP ${r.status})`, _empty: true };
    try { return JSON.parse(txt); }
    catch { return { result_code: 0, result_message: `AC ${action} non-JSON: ${txt.slice(0, 200)}`, _nonjson: true }; }
}

async function acApiV1Get(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    return parseAcResponse(r, action);
}

async function acApiV1Post(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    return parseAcResponse(r, action);
}

// ==================== EMAIL TEMPLATES ====================

function buildCtaUrl(language, emailNum) {
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: `email_blast_insta_recovery`,
        utm_medium: 'email',
        utm_campaign: 'insta_recovery',
        utm_content: `insta_recovery_${emailNum}`,
        src: 'ac_blast_insta_recovery',
    });
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    const qs = params.toString().replace(/%25EMAIL%25/g, '%EMAIL%');

    // TODOS os e-mails levam ao checkout de 50% OFF (um único por funil; a copy
    // é que muda entre os passos). Nunca manda o e-mail real pro processador: o
    // CTA passa pelo bridge /go/pp (302 + look-alike). Mesmo produto, UTMs.
    const pp = CHECKOUT_50OFF[language]?.complete || CHECKOUT_50OFF.en.complete;
    if (pp) {
        return `${baseLinks()}/go/pp?u=${encodeURIComponent(pp)}&${qs}`;
    }
    const base = `${baseLinks()}${FUNNEL_PATH[language] || FUNNEL_PATH.en}`;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}${qs}`;
}

// Copy por idioma. %FIRSTNAME% = @username buscado, ou "that profile" / equivalente.
const COPY = {
    en: {
        1: {
            subject: 'We found something on %FIRSTNAME% 👀',
            preheader: 'Your report is ready — and we\u2019re holding 50% OFF for you.',
            heading: 'Your report on %FIRSTNAME% is ready',
            paragraphs: [
                `You started the analysis on <strong>%FIRSTNAME%</strong> but stopped right before the part that matters. What our system found is already done and waiting: deleted messages, the accounts they talk to the most, late-night activity and the photos they didn\u2019t want seen.`,
                `We held your spot — and <strong>50% OFF</strong> with it. Half price for the exact report you were about to open.`,
                `One tap, less than a minute, and they are <strong>never notified</strong>. 100% discreet. The doubt ends tonight.`,
            ],
            cta: 'Reveal the truth — 50% OFF',
        },
        2: {
            subject: 'New activity detected on %FIRSTNAME% 🔴',
            preheader: 'Something moved since you checked. Your 50% hold is slipping.',
            heading: 'There\u2019s new movement on %FIRSTNAME%',
            paragraphs: [
                `Since you last checked, <strong>%FIRSTNAME%</strong> kept going — new conversations, new late-night logins and messages deleted within seconds. The pattern our system flags when someone is hiding something.`,
                `Over <strong>2,800 people</strong> unlocked their report this week and finally stopped guessing. Yours is still reserved with <strong>50% OFF</strong>, but we can\u2019t keep an analysis frozen much longer.`,
                `Open it now and see exactly what\u2019s been happening behind that profile — while the discount is still on your name.`,
            ],
            cta: 'See what changed — 50% OFF',
        },
        3: {
            subject: 'Final hours: your 50% OFF on %FIRSTNAME% expires',
            preheader: 'After tonight the price goes back and the data is cleared.',
            heading: 'Last chance before it\u2019s gone',
            paragraphs: [
                `This is the final reminder about <strong>%FIRSTNAME%</strong>. Your <strong>50% discount</strong> expires in a few hours — and once it does, the full report goes back to normal price.`,
                `Everything is ready to open: deleted messages, hidden contacts, locations and the private activity we detected. Half price, one tap, nobody ever finds out.`,
                `After tonight your analysis may be <strong>permanently cleared</strong> from our system and you\u2019ll have to start from zero. Don\u2019t let the only answer you wanted disappear.`,
            ],
            cta: 'Unlock now — 50% OFF',
        },
    },
    pt: {
        1: {
            subject: 'Sua análise do Instagram ainda está esperando',
            preheader: 'O relatório do perfil que você buscou está pronto — mas bloqueado.',
            heading: 'Sua análise ainda está aberta',
            paragraphs: [
                `Você começou a verificar <strong>%FIRSTNAME%</strong> no Instagram e não desbloqueou o relatório completo — tudo o que encontramos continua lá.`,
                `As fotos que se destacaram, as contas com quem mais interagem, os stories e a atividade que o sistema marcou: está a um clique.`,
                `Leva menos de um minuto, e o dono do perfil <strong>nunca é notificado</strong>. 100% discreto.`,
            ],
            cta: 'Abrir Meu Relatório',
        },
        2: {
            subject: 'O perfil que você buscou teve atividade nova',
            preheader: 'Algo mudou desde a sua última análise.',
            heading: 'Tem movimento novo nesse perfil',
            paragraphs: [
                `Desde a sua visita, <strong>%FIRSTNAME%</strong> continuou ativo — novas interações, stories e sinais que o sistema pegou.`,
                `Milhares de pessoas desbloquearam o relatório completo esta semana. O seu ainda está reservado.`,
                `Retome de onde parou e veja o que está acontecendo nesse perfil.`,
            ],
            cta: 'Ver O Que Mudou',
        },
        3: {
            subject: 'Última chance: desconto no relatório completo',
            preheader: 'Seu desconto expira em breve.',
            heading: 'Lembrete final',
            paragraphs: [
                `Último aviso sobre a análise de <strong>%FIRSTNAME%</strong>. Para você terminar, mantemos um desconto exclusivo.`,
                `Desbloqueie o relatório completo — fotos, interações, stories e a atividade que detectamos.`,
                `Depois disso o preço volta ao normal e a análise pode ser apagada.`,
            ],
            cta: 'Desbloquear Com Desconto',
        },
    },
    es: {
        1: {
            subject: 'Tu análisis de Instagram sigue esperando',
            preheader: 'El informe del perfil que buscaste está listo — pero bloqueado.',
            heading: 'Tu análisis sigue abierto',
            paragraphs: [
                `Empezaste a revisar <strong>%FIRSTNAME%</strong> en Instagram y no desbloqueaste el informe completo — todo lo que encontramos sigue ahí.`,
                `Las fotos que destacaron, las cuentas con las que más interactúan, las stories y la actividad que el sistema marcó: está a un clic.`,
                `Toma menos de un minuto, y el dueño del perfil <strong>nunca se entera</strong>. 100% discreto.`,
            ],
            cta: 'Abrir Mi Informe',
        },
        2: {
            subject: 'El perfil que buscaste tuvo actividad nueva',
            preheader: 'Algo cambió desde tu último análisis.',
            heading: 'Hay movimiento nuevo en ese perfil',
            paragraphs: [
                `Desde tu visita, <strong>%FIRSTNAME%</strong> siguió activo — nuevas interacciones, stories y señales que el sistema detectó.`,
                `Miles de personas desbloquearon el informe completo esta semana. El tuyo sigue reservado.`,
                `Retoma donde lo dejaste y mira qué está pasando en ese perfil.`,
            ],
            cta: 'Ver Qué Cambió',
        },
        3: {
            subject: 'Última chance: descuento en el informe completo',
            preheader: 'Tu descuento caduca pronto.',
            heading: 'Recordatorio final',
            paragraphs: [
                `Último aviso sobre el análisis de <strong>%FIRSTNAME%</strong>. Para que termines, dejamos un descuento exclusivo.`,
                `Desbloquea el informe completo — fotos, interacciones, stories y la actividad que detectamos.`,
                `Después el precio vuelve a la normalidad y el análisis puede borrarse.`,
            ],
            cta: 'Desbloquear Con Descuento',
        },
    },
    fr: {
        1: {
            subject: 'Votre analyse Instagram vous attend toujours 👀',
            preheader: 'Le rapport sur le profil que vous avez consulté est prêt — mais verrouillé.',
            heading: 'Votre analyse est toujours ouverte',
            paragraphs: [
                `Vous avez commencé à vérifier <strong>%FIRSTNAME%</strong> avec nous mais vous n'avez jamais débloqué le rapport complet — tout ce que nous avons trouvé est encore là, à vous attendre.`,
                `Les photos qui ressortent, les comptes avec lesquels ce profil interagit le plus, les stories et l'activité privée détectée par notre système : tout est à un clic.`,
                `Cela prend moins d'une minute, et le propriétaire du profil n'est <strong>jamais notifié</strong>. 100% discret.`,
            ],
            cta: 'Ouvrir Mon Rapport',
        },
        2: {
            subject: 'Le profil que vous avez consulté a une nouvelle activité',
            preheader: 'Quelque chose a changé depuis votre dernière analyse.',
            heading: 'Il y a du nouveau sur ce profil',
            paragraphs: [
                `Depuis votre dernière visite, <strong>%FIRSTNAME%</strong> a continué à bouger — nouvelles interactions, nouvelles stories et nouveaux signaux captés par notre système.`,
                `Des milliers de personnes ont débloqué leur rapport complet cette semaine. Le vôtre est encore réservé, mais nous ne pouvons pas garder une analyse ouverte indéfiniment.`,
                `Reprenez là où vous vous étiez arrêté et voyez exactement ce qui se passe derrière ce profil.`,
            ],
            cta: 'Voir Ce Qui A Changé',
        },
        3: {
            subject: 'Dernière chance : -50% sur votre rapport complet',
            preheader: 'Votre réduction expire bientôt — ensuite retour au prix normal.',
            heading: 'Dernier rappel — -50%',
            paragraphs: [
                `C'est le dernier rappel concernant l'analyse que vous avez lancée sur <strong>%FIRSTNAME%</strong>. Pour vous aider à la terminer, nous la gardons ouverte avec une <strong>réduction exclusive de 50%</strong>.`,
                `Débloquez le rapport complet — photos, principales interactions, stories et l'activité privée détectée — à moitié prix.`,
                `Cette offre expire sous peu. Ensuite, le prix revient à la normale et votre analyse pourra être supprimée de notre système.`,
            ],
            cta: 'Débloquer avec -50%',
        },
    },
    it: {
        1: {
            subject: 'La tua analisi di Instagram ti sta ancora aspettando 👀',
            preheader: 'Il report sul profilo che hai controllato è pronto — ma bloccato.',
            heading: 'La tua analisi è ancora aperta',
            paragraphs: [
                `Hai iniziato a controllare <strong>%FIRSTNAME%</strong> con noi ma non hai mai sbloccato il report completo — tutto ciò che abbiamo trovato è ancora lì ad aspettarti.`,
                `Le foto che risaltano, gli account con cui interagisce di più, le storie e l'attività privata rilevata dal nostro sistema: è tutto a un clic di distanza.`,
                `Ci vuole meno di un minuto, e il proprietario del profilo non viene <strong>mai avvisato</strong>. 100% discreto.`,
            ],
            cta: 'Apri Il Mio Report',
        },
        2: {
            subject: 'Il profilo che hai controllato ha nuova attività',
            preheader: 'Qualcosa è cambiato dalla tua ultima analisi.',
            heading: 'C\u2019è nuovo movimento su quel profilo',
            paragraphs: [
                `Dalla tua ultima visita, <strong>%FIRSTNAME%</strong> ha continuato a muoversi — nuove interazioni, nuove storie e nuovi segnali captati dal nostro sistema.`,
                `Migliaia di persone hanno sbloccato il report completo questa settimana. Il tuo è ancora riservato, ma non possiamo tenere un'analisi aperta per sempre.`,
                `Riprendi da dove avevi lasciato e scopri esattamente cosa sta succedendo dietro quel profilo.`,
            ],
            cta: 'Vedi Cosa È Cambiato',
        },
        3: {
            subject: 'Ultima possibilità: -50% sul tuo report completo',
            preheader: 'Il tuo sconto scade presto — poi si torna al prezzo pieno.',
            heading: 'Ultimo promemoria — -50%',
            paragraphs: [
                `Questo è l'ultimo promemoria sull'analisi che hai avviato su <strong>%FIRSTNAME%</strong>. Per aiutarti a completarla, la teniamo aperta con uno <strong>sconto esclusivo del 50%</strong>.`,
                `Sblocca il report completo — foto, interazioni principali, storie e l'attività privata rilevata — a metà prezzo.`,
                `Questa offerta scade a breve. Dopodiché il prezzo torna normale e la tua analisi potrebbe essere eliminata dal nostro sistema.`,
            ],
            cta: 'Sblocca con -50%',
        },
    },
    de: {
        1: {
            subject: 'Deine Instagram-Analyse wartet noch auf dich 👀',
            preheader: 'Der Bericht zum überprüften Profil ist fertig — aber gesperrt.',
            heading: 'Deine Analyse ist noch offen',
            paragraphs: [
                `Du hast angefangen, <strong>%FIRSTNAME%</strong> bei uns zu überprüfen, aber den vollständigen Bericht nie freigeschaltet — alles, was wir gefunden haben, liegt noch für dich bereit.`,
                `Die Fotos, die auffielen, die Accounts mit den meisten Interaktionen, die Storys und die private Aktivität, die unser System markiert hat: alles nur einen Klick entfernt.`,
                `Es dauert weniger als eine Minute, und der Profilinhaber wird <strong>nie benachrichtigt</strong>. 100% diskret.`,
            ],
            cta: 'Meinen Bericht öffnen',
        },
        2: {
            subject: 'Das überprüfte Profil hat neue Aktivität',
            preheader: 'Seit deiner letzten Analyse hat sich etwas geändert.',
            heading: 'Es gibt neue Bewegung auf diesem Profil',
            paragraphs: [
                `Seit deinem letzten Besuch war <strong>%FIRSTNAME%</strong> weiter aktiv — neue Interaktionen, neue Storys und frische Signale, die unser System erfasst hat.`,
                `Tausende Menschen haben diese Woche ihren vollständigen Bericht freigeschaltet. Deiner ist noch reserviert, aber wir können eine Analyse nicht ewig offen halten.`,
                `Mach genau da weiter, wo du aufgehört hast, und sieh, was hinter diesem Profil wirklich passiert.`,
            ],
            cta: 'Sehen, was sich geändert hat',
        },
        3: {
            subject: 'Letzte Chance: 50% RABATT auf deinen vollständigen Bericht',
            preheader: 'Dein Rabatt läuft bald ab — danach wieder voller Preis.',
            heading: 'Letzte Erinnerung — 50% RABATT',
            paragraphs: [
                `Dies ist die letzte Erinnerung an die Analyse, die du zu <strong>%FIRSTNAME%</strong> gestartet hast. Damit du sie abschließen kannst, halten wir sie mit einem <strong>exklusiven Rabatt von 50%</strong> offen.`,
                `Schalte den vollständigen Bericht frei — Fotos, wichtigste Interaktionen, Storys und die erkannte private Aktivität — zum halben Preis.`,
                `Dieses Angebot läuft in Kürze ab. Danach kehrt der Preis zum Normalwert zurück und deine Analyse kann aus unserem System gelöscht werden.`,
            ],
            cta: 'Mit 50% RABATT freischalten',
        },
    },
};

function igDisplayName(lead, language = 'en') {
    const raw = (lead?.username_searched || '').toString().trim();
    if (raw) return raw.startsWith('@') ? raw : `@${raw}`;
    if (language === 'pt') return 'esse perfil';
    if (language === 'es') return 'ese perfil';
    if (language === 'fr') return 'ce profil';
    if (language === 'it') return 'quel profilo';
    if (language === 'de') return 'dieses Profil';
    return 'that profile';
}

function buildEmailHtml(language = 'en', emailNum = 1) {
    const c = (COPY[language] || COPY.en)[emailNum] || COPY.en[1];
    const ctaHref = buildCtaUrl(language, emailNum);
    const supportEmail = 'suportwhatsdetect@gmail.com';
    const address = 'ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR';
    const greeting = language === 'pt' ? 'Oi %FIRSTNAME%,'
        : language === 'es' ? 'Hola %FIRSTNAME%,'
        : language === 'fr' ? 'Bonjour %FIRSTNAME%,'
        : language === 'it' ? 'Ciao %FIRSTNAME%,'
        : language === 'de' ? 'Hallo %FIRSTNAME%,'
        : 'Hi %FIRSTNAME%,';
    const signoff = `Talk soon,<br>The ZapSpy.ai Team`;
    const paragraphsHtml = c.paragraphs.map(s => `<p>${s}</p>`).join('\n');

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${c.subject}</title>
</head>
<body style="margin:0; padding:0; background-color:#f4f4f4; font-family:Arial, Helvetica, sans-serif;">
<span style="display:none; max-height:0; overflow:hidden; opacity:0;">${c.preheader}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;">
<tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff; border-radius:4px;">
<tr><td style="padding:40px 40px 10px 40px; color:#111111; font-size:20px; font-weight:bold;">${c.heading}</td></tr>
<tr><td style="padding:10px 40px 20px 40px; color:#333333; font-size:15px; line-height:1.6;">

<p>${greeting}</p>

${paragraphsHtml}

<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5); border-radius:6px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block; padding:15px 34px; color:#ffffff; text-decoration:none; font-size:15px; font-weight:bold; letter-spacing:0.3px;">${c.cta}</a>
</td></tr>
</table>

<p>${signoff}</p>

</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none; border-top:1px solid #eeeeee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px; color:#333333; font-size:13px; line-height:1.5;">
<p><strong>Need Help?</strong></p>
<p>If you have any questions, just reply or contact us: <a href="mailto:${supportEmail}" style="color:#d62976;">${supportEmail}</a></p>
</td></tr>
<tr><td style="padding:20px 40px 30px 40px; color:#999999; font-size:11px; line-height:1.4; text-align:center;">
<p>${address}</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999999;">Unsubscribe</a> | <a href="https://zapspy.ai/privacy" style="color:#999999;">Privacy Policy</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

// ==================== ASSET PERSISTENCE ====================

const BLAST_ASSETS = {}; // { [lang]: { [emailNum]: { listId, messageId, campaignId } } }
for (const l of LANGS) BLAST_ASSETS[l] = {};

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_insta_recovery (
            language VARCHAR(8) NOT NULL,
            email_num INTEGER NOT NULL,
            list_id INTEGER,
            message_id INTEGER,
            campaign_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (language, email_num)
        );
    `);
}

async function loadAssetsFromDb() {
    await ensureAssetsTable();
    const r = await pool.queryRetry(`SELECT language, email_num, list_id, message_id, campaign_id FROM blast_assets_insta_recovery`);
    for (const l of LANGS) BLAST_ASSETS[l] = {};
    for (const row of r.rows) {
        if (!BLAST_ASSETS[row.language]) BLAST_ASSETS[row.language] = {};
        BLAST_ASSETS[row.language][row.email_num] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
    }
}

async function saveAssetsToDb(language, emailNum, listId, messageId, campaignId) {
    await ensureAssetsTable();
    await pool.queryRetry(`
        INSERT INTO blast_assets_insta_recovery (language, email_num, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (language, email_num) DO UPDATE
        SET list_id = $3, message_id = $4, campaign_id = $5, updated_at = NOW()
    `, [language, emailNum, listId, messageId, campaignId]);
}

loadAssetsFromDb().catch(err => console.error('blast-insta-recovery: loadAssetsFromDb failed:', err.message));

// ==================== STEP 1: CREATE ASSETS ====================

const LIST_NAME = { en: 'ZapSpy - Insta Recovery EN' };

async function createAssetsForEmail(language, emailNum) {
    await loadAssetsFromDb();
    const out = { language, emailNum };

    // Uma lista por idioma (reaproveitada entre os e-mails da sequência).
    let listId = null;
    for (const n of Object.keys(BLAST_ASSETS[language] || {})) {
        if (BLAST_ASSETS[language][n]?.listId) { listId = BLAST_ASSETS[language][n].listId; break; }
    }
    if (!listId) {
        const created = await acService.apiRequest('POST', 'lists', {
            list: {
                name: LIST_NAME[language] || `ZapSpy - Insta Recovery ${language.toUpperCase()}`,
                stringid: (LIST_NAME[language] || `insta-recovery-${language}`).toLowerCase().replace(/[^a-z0-9]/g, '-'),
                sender_url: 'https://zappdetect.com',
                sender_reminder: 'You started an Instagram profile analysis on ZapSpy.',
            },
        });
        listId = created?.list?.id;
        if (!listId) throw new Error(`Failed to create AC list for ${language}: ${JSON.stringify(created).slice(0, 300)}`);
    }
    out.listId = parseInt(listId, 10);

    const html = buildEmailHtml(language, emailNum);
    const subject = (COPY[language] || COPY.en)[emailNum].subject;

    const messagePayload = {
        format: 'html', htmlconstructor: 'editor', subject,
        fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
        priority: '3', charset: 'utf-8', encoding: 'quoted-printable', html, textcopy: '',
    };
    messagePayload[`p[${out.listId}]`] = String(out.listId);

    const msgRes = await acApiV1Post('message_add', messagePayload);
    if (!msgRes || msgRes.result_code === 0 || !msgRes.id) {
        throw new Error(`message_add failed ${language}#${emailNum}: ${msgRes?.result_message || JSON.stringify(msgRes).slice(0, 300)}`);
    }
    out.messageId = parseInt(msgRes.id, 10);

    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const campaignPayload = {
        type: 'single', name: `Insta Recovery ${language.toUpperCase()} #${emailNum}`, sdate, status: '0',
        public: '1', tracklinks: 'all', tracklinksanalytics: '0', trackreads: '1', trackreadsanalytics: '0',
        htmlunsub: '1', textunsub: '1',
    };
    campaignPayload[`p[${out.listId}]`] = String(out.listId);
    campaignPayload[`m[${out.messageId}]`] = '100';

    const campRes = await acApiV1Post('campaign_create', campaignPayload);
    if (!campRes || campRes.result_code === 0 || !campRes.id) {
        throw new Error(`campaign_create failed ${language}#${emailNum}: ${campRes?.result_message || JSON.stringify(campRes).slice(0, 300)}`);
    }
    out.campaignId = parseInt(campRes.id, 10);

    if (!BLAST_ASSETS[language]) BLAST_ASSETS[language] = {};
    BLAST_ASSETS[language][emailNum] = { listId: out.listId, messageId: out.messageId, campaignId: out.campaignId };
    await saveAssetsToDb(language, emailNum, out.listId, out.messageId, out.campaignId);
    return out;
}

router.post('/api/admin/dispatch/blast-insta-recovery/create-assets', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const force = req.body?.force === true;
        const nums = req.body?.emailNum ? [parseInt(req.body.emailNum, 10)] : [1, 2, 3];

        await loadAssetsFromDb();
        const results = [];
        for (const n of nums) {
            if (n < 1 || n > MAX_EMAIL) continue;
            const existing = BLAST_ASSETS[language]?.[n];
            if (!force && existing?.campaignId && existing?.messageId) {
                results.push({ emailNum: n, status: 'skipped', reason: 'assets exist (use force:true)' });
                continue;
            }
            if (force && BLAST_ASSETS[language]?.[n]) BLAST_ASSETS[language][n] = { listId: BLAST_ASSETS[language][n].listId, messageId: null, campaignId: null };
            const out = await createAssetsForEmail(language, n);
            results.push({ emailNum: n, status: 'created', ...out });
        }
        res.json({ success: true, language, results, assets: BLAST_ASSETS[language] });
    } catch (error) {
        console.error('blast-insta-recovery/create-assets error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast-insta-recovery/assets', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        res.json({ success: true, assets: BLAST_ASSETS });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Preview HTML para QA (?emailNum=1|2|3)
router.get('/api/admin/dispatch/blast-insta-recovery/preview/:language', authenticateToken, (req, res) => {
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

router.get('/api/admin/dispatch/blast-insta-recovery/preview-public/:language', (req, res) => {
    const expected = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
    if (req.query.key !== expected) return res.status(403).send('Forbidden');
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast-insta-recovery/test', authenticateToken, async (req, res) => {
    try {
        const { email } = req.body || {};
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.body?.emailNum || '1', 10), 1), MAX_EMAIL);
        if (!email) return res.status(400).json({ error: 'email is required' });

        await loadAssetsFromDb();
        const asset = BLAST_ASSETS[language]?.[emailNum];
        if (!asset?.campaignId) return res.status(400).json({ error: `Sem campanha p/ ${language}#${emailNum}. Rode create-assets primeiro.` });

        const contactId = await acService.syncContact(email, '@username', '');
        if (!contactId) throw new Error('syncContact failed (limite de contatos do AC ou 5xx)');

        if (asset.listId) {
            let subOk = false;
            for (let a = 1; a <= 4 && !subOk; a++) {
                subOk = await acService.subscribeToList(contactId, asset.listId);
                if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1000 * a));
            }
            if (!subOk) throw new Error('subscribeToList falhou (AC 5xx)');
        }

        const sendRes = await acApiV1Get('campaign_send', { email, campaignid: asset.campaignId, messageid: 0, type: 'mime', action: 'send' });
        res.json({
            success: sendRes && sendRes.result_code === 1,
            sentTo: email, language, emailNum,
            subject: (COPY[language] || COPY.en)[emailNum].subject,
            campaignId: asset.campaignId, ac_send: sendRes,
        });
    } catch (error) {
        console.error('blast-insta-recovery/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== STEP 3: AUDIENCE ====================

const TERMINAL_STATUSES = "('sent','invalid','skipped','error')";

function isValidEmailFormat(email) {
    if (!email || typeof email !== 'string') return false;
    const e = email.trim();
    if (e.length < 6 || e.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(e)) return false;
    if (e.includes('..')) return false;
    const m = e.match(/^([^@]+)@([^@]+)$/);
    if (!m) return false;
    const domain = m[2];
    if (domain.startsWith('.') || domain.endsWith('.')) return false;
    if (!/\.[a-z]{2,}$/i.test(domain)) return false;
    return true;
}

function isPermanentSendFailure(message) {
    const msg = (message || '').toLowerCase();
    return /not to receive|unsubscrib|does not exist|no longer|invalid email|bad email|hard bounce|bounce/.test(msg);
}

// Audiência = leads do funil de Instagram (converted=false, idioma X), dedup por
// email (linha mais recente p/ nome/telefone). Exclui quem converteu no insta ou
// tem qualquer compra aprovada. Exclui quem já recebeu #emailNum. Para #N>1, exige
// que #N-1 tenha sido 'sent' (drip encadeado).
// Espaçamento do drip (horas mínimas após o e-mail anterior) — #2 24h após #1,
// #3 48h após #2. Sobrescrevível por env. É o que dá o ritmo D0/D1/D3.
const DRIP_GAP_HOURS = {
    2: parseInt(process.env.INSTA_RECOVERY_DRIP_GAP_2 || '24', 10),
    3: parseInt(process.env.INSTA_RECOVERY_DRIP_GAP_3 || '48', 10),
};
// Janela de abandono do e-mail 1: espera X horas após o lead e ignora leads
// mais velhos que Y dias (não varre backlog antigo ao ligar o automático).
const ABANDON_DELAY_H = parseInt(process.env.INSTA_RECOVERY_ABANDON_DELAY_H || '2', 10);
const ABANDON_MAX_AGE_D = parseInt(process.env.INSTA_RECOVERY_ABANDON_MAX_AGE_D || '7', 10);

async function getBlastAudience(language, emailNum, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const dripGap = DRIP_GAP_HOURS[emailNum] || 0;
    const prevJoin = emailNum > 1 ? `
        JOIN prev p ON p.email = ie.email` : '';
    const prevCte = emailNum > 1 ? `,
        prev AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE category = $2 AND language = $3 AND email_num = ${emailNum - 1} AND status = 'sent'
              AND sent_at <= NOW() - INTERVAL '${dripGap} hours'
            GROUP BY 1
        )` : '';

    const sql = `
        WITH ie AS (
            SELECT LOWER(email) AS email,
                   MAX(name) AS name,
                   MAX(phone) AS phone,
                   MAX(username_searched) AS username_searched,
                   MAX(created_at) AS last_seen
            FROM insta_stalker_leads
            WHERE email IS NOT NULL AND email <> '' AND language = $1
            GROUP BY 1
        ), converted AS (
            SELECT DISTINCT LOWER(email) AS email
            FROM insta_stalker_leads
            WHERE converted = true AND email IS NOT NULL AND email <> ''
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email
            FROM transactions
            WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE category = $2 AND language = $3 AND email_num = $4
              AND status IN ${TERMINAL_STATUSES}
            GROUP BY 1
        )${prevCte}
        SELECT ie.email, ie.name, ie.phone, ie.username_searched
        FROM ie
        LEFT JOIN converted c ON c.email = ie.email
        LEFT JOIN buyers b ON b.email = ie.email
        LEFT JOIN already a ON a.email = ie.email
        ${prevJoin}
        WHERE c.email IS NULL AND b.email IS NULL AND a.email IS NULL
          AND ${blastGuard.hygieneClause('ie.email')}
          -- Abandono: e-mail 1 só depois de X horas (quem acabou de dar o e-mail
          -- ainda pode estar comprando) e sem pegar leads antigos demais.
          ${emailNum === 1 ? `AND ie.last_seen <= NOW() - INTERVAL '${ABANDON_DELAY_H} hours'
          AND ie.last_seen >= NOW() - INTERVAL '${ABANDON_MAX_AGE_D} days'` : ''}
        ORDER BY ie.last_seen DESC NULLS LAST
        ${limitClause}
    `;
    const r = await pool.queryRetry(sql, [language, BLAST_CATEGORY, language, emailNum]);
    return r.rows;
}

router.get('/api/admin/dispatch/blast-insta-recovery/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.query.language) ? req.query.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
        const rows = await getBlastAudience(language, emailNum, null);
        res.json({ success: true, language, emailNum, audience: rows.length });
    } catch (e) {
        console.error('blast-insta-recovery/audience-count error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== STEP 4: RUNNER ====================

function decorateStatus(s) {
    const elapsedMs = s.startedAt ? (Date.now() - new Date(s.startedAt).getTime()) : 0;
    const ratePerMin = elapsedMs > 0 ? Math.round((s.processed / elapsedMs) * 60000) : 0;
    const remaining = Math.max(0, (s.total || 0) - (s.processed || 0));
    const etaSec = ratePerMin > 0 ? Math.round((remaining / ratePerMin) * 60) : null;
    return { ...s, rate_per_min: ratePerMin, eta_seconds: etaSec, remaining };
}

router.get('/api/admin/dispatch/blast-insta-recovery/status', authenticateToken, (_req, res) => {
    const out = {};
    for (const l of LANGS) out[l] = decorateStatus(blastStatus[l]);
    res.json({ success: true, status: out });
});

router.post('/api/admin/dispatch/blast-insta-recovery/start', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.body?.emailNum || '1', 10), 1), MAX_EMAIL);
        const { dryRun = false, limit = null } = req.body || {};
        const concurrency = Math.min(Math.max(parseInt(req.body?.concurrency, 10) || 2, 1), 4);
        if (blastStatus[language].running) return res.status(409).json({ error: `Blast insta-recovery ${language} already running`, status: blastStatus[language] });

        await loadAssetsFromDb();
        if (!BLAST_ASSETS[language]?.[emailNum]?.campaignId && !dryRun) {
            return res.status(400).json({ error: `No campaign asset for ${language}#${emailNum}. Run create-assets first.` });
        }

        const audience = await getBlastAudience(language, emailNum, limit);
        if (audience.length === 0) return res.json({ success: true, message: 'No leads to send', language, emailNum, audience: 0 });

        const batchId = `blast_insta_recovery_${Date.now()}_${language}_${emailNum}`;
        blastStatus[language] = {
            ...emptyStatus(), running: true, language, emailNum,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };

        res.json({ success: true, started: true, language, emailNum, audience: audience.length, batchId, dryRun, concurrency });

        runBlast(language, emailNum, audience, batchId, dryRun, concurrency).catch(err => {
            console.error('runBlast insta-recovery error:', err);
            blastStatus[language].errors.push(err.message);
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
        });
    } catch (error) {
        console.error('blast-insta-recovery/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast-insta-recovery/stop', authenticateToken, (req, res) => {
    const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
    if (!blastStatus[language].running) return res.json({ success: true, result: 'not running' });
    blastStatus[language].running = false;
    blastStatus[language].finishedAt = new Date().toISOString();
    blastStatus[language].errors.push('manual_stop');
    res.json({ success: true, result: 'stop requested' });
});

async function runBlast(language, emailNum, audience, batchId, dryRun, concurrency = 2) {
    console.log(`[blast-insta-recovery] start lang=${language} #${emailNum} audience=${audience.length} dryRun=${dryRun} conc=${concurrency}`);
    const status = blastStatus[language];
    if (!dryRun && blastGuard.idiomaPausado(language, 'blast_insta_recovery')) {
        status.errors.push(`idioma ${language} pausado (email_paused_languages)`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }
    let i = 0;

    const asset = BLAST_ASSETS[language]?.[emailNum] || {};
    const campaignId = asset.campaignId;
    const listId = asset.listId;
    if (!campaignId && !dryRun) {
        status.errors.push(`No campaign_id for ${language}#${emailNum}. Run create-assets first.`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }

    async function syncWithRetry(lead, tries = 4) {
        const display = igDisplayName(lead, language);
        for (let attempt = 1; attempt <= tries; attempt++) {
            const id = await acService.syncContact(lead.email, display, lead.phone);
            if (id) return id;
            if (attempt < tries) await new Promise(r => setTimeout(r, 1200 * attempt));
        }
        return null;
    }

    async function resolveContactId(lead) {
        // Sempre faz sync (upsert) com o @ no firstName — senão o %FIRSTNAME%
        // fica o nome antigo do contato e o e-mail sai genérico.
        return await syncWithRetry(lead);
    }

    async function logStatus(email, st) {
        await pool.queryRetry(`
            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), ${st === 'sent' ? 'NOW()' : 'NULL'})
            ON CONFLICT (email, category, language, email_num) DO UPDATE
            SET status = $5, batch_id = $6${st === 'sent' ? ', sent_at = NOW()' : ''}
        `, [email, BLAST_CATEGORY, language, emailNum, st, batchId]).catch(() => {});
    }

    async function worker() {
        while (status.running && i < audience.length) {
            const idx = i++;
            const lead = audience[idx];
            try {
                if (dryRun) {
                    await new Promise(r => setTimeout(r, 50));
                } else {
                    if (!isValidEmailFormat(lead.email)) {
                        status.failed++; status.invalid = (status.invalid || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: invalid format (removed)`);
                        await logStatus(lead.email, 'invalid');
                        continue;
                    }

                    const contactId = await resolveContactId(lead);
                    if (!contactId) {
                        status.failed++; status.softFailed = (status.softFailed || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: AC sync 5xx (left in audience)`);
                        await new Promise(r => setTimeout(r, 400));
                        continue;
                    }

                    if (listId) {
                        let subOk = false;
                        for (let a = 1; a <= 4 && !subOk; a++) {
                            subOk = await acService.subscribeToList(contactId, listId);
                            if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1200 * a));
                        }
                        if (!subOk) {
                            status.failed++; status.softFailed = (status.softFailed || 0) + 1;
                            if (status.errors.length < 50) status.errors.push(`${lead.email}: AC subscribe 5xx (left in audience)`);
                            await new Promise(r => setTimeout(r, 400));
                            continue;
                        }
                    }

                    const sendRes = await acApiV1Get('campaign_send', { email: lead.email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send' });
                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
                    await acService.releaseAfterSend(contactId, listId, lead.email);
                }

                await logStatus(lead.email, 'sent');
                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    status.skipped = (status.skipped || 0) + 1;
                    await logStatus(lead.email, 'skipped');
                } else {
                    status.softFailed = (status.softFailed || 0) + 1;
                }
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, 400));
        }
    }

    const workers = Array.from({ length: concurrency }, () => worker());
    await Promise.all(workers);

    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-insta-recovery] done lang=${language} #${emailNum} sent=${status.success} failed=${status.failed}`);
}

// ==================== METRICS ====================

router.get('/api/admin/dispatch/blast-insta-recovery/metrics', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.query.language) ? req.query.language : 'en';

        const sentLog = await pool.queryRetry(`
            SELECT email_num,
                   COUNT(*) FILTER (WHERE status='sent')::int    AS sent,
                   COUNT(*) FILTER (WHERE status='invalid')::int AS invalid,
                   COUNT(*) FILTER (WHERE status='skipped')::int AS skipped,
                   COUNT(*) FILTER (WHERE status='error')::int   AS error,
                   MAX(sent_at) FILTER (WHERE status='sent')     AS last_sent
            FROM email_dispatch_log
            WHERE category = $1 AND language = $2
            GROUP BY email_num ORDER BY email_num
        `, [BLAST_CATEGORY, language]);

        const waves = {};
        for (let n = 1; n <= MAX_EMAIL; n++) {
            const row = sentLog.rows.find(r => r.email_num === n) || {};
            waves[n] = {
                subject: (COPY[language] || COPY.en)[n].subject,
                sent: row.sent || 0, invalid: row.invalid || 0, skipped: row.skipped || 0, error: row.error || 0,
                last_sent: row.last_sent || null,
                audience_remaining: (await getBlastAudience(language, n, null)).length,
            };
        }

        res.json({ success: true, language, waves, live: decorateStatus(blastStatus[language]) });
    } catch (e) {
        console.error('blast-insta-recovery/metrics error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== AUTO-DRIVER (cron) ====================

async function lastSentAt(language, emailNum) {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS last FROM email_dispatch_log
         WHERE category = $1 AND language = $2 AND email_num = $3 AND status = 'sent'`,
        [BLAST_CATEGORY, language, emailNum]
    );
    return r.rows[0]?.last ? new Date(r.rows[0].last) : null;
}

// Cron: avança a sequência de recuperação do Instagram sozinho. No-op a menos de
// BLAST_INSTA_RECOVERY_AUTO=1. Auto-provisiona os assets no AC na 1ª execução, e
// depois envia por onda respeitando o drip (o gate de tempo está na audiência).
// Duas passadas (igual v3): 1ª = menor onda com backlog SUBSTANCIAL (> residual);
// 2ª = drena trickle da menor onda cujo último envio já passou do gap (evita
// martelar lotes minúsculos a cada tick). Uma onda por tick por idioma.
let _htmlRefreshed = false;
async function autoDriveInstaRecovery() {
    if (process.env.BLAST_INSTA_RECOVERY_AUTO !== '1') return;
    try {
        await loadAssetsFromDb();
        const residual = parseInt(process.env.INSTA_RECOVERY_RESIDUAL || '40', 10);
        const gapMs = parseInt(process.env.INSTA_RECOVERY_TRICKLE_GAP_HOURS || '6', 10) * 3600 * 1000;
        const batchLimit = await blastGuard.budgetFor(
            Math.max(parseInt(process.env.INSTA_RECOVERY_BATCH || '2000', 10), 50), 'insta-recovery');
        if (batchLimit <= 0) return;
        const concurrency = Math.min(Math.max(parseInt(process.env.INSTA_RECOVERY_CONCURRENCY || '2', 10), 1), 4);

        for (const lang of LANGS) {
            if (!blastStatus[lang]) blastStatus[lang] = emptyStatus();
            if (blastStatus[lang].running) continue;

            // Auto-provisiona assets faltantes (roda 1x; persiste no DB).
            for (let n = 1; n <= MAX_EMAIL; n++) {
                if (!BLAST_ASSETS[lang]?.[n]?.campaignId) {
                    try { await createAssetsForEmail(lang, n); }
                    catch (e) { console.error(`[insta-recovery-auto] asset provision ${lang}#${n} failed: ${e.message}`); }
                } else if (!_htmlRefreshed) {
                    try {
                        const a = BLAST_ASSETS[lang][n];
                        const html = buildEmailHtml(lang, n);
                        const subject = (COPY[lang] || COPY.en)[n].subject;
                        const payload = {
                            id: a.messageId, format: 'html', subject, html,
                            fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai',
                        };
                        if (a.listId) payload[`p[${a.listId}]`] = String(a.listId);
                        await acApiV1Post('message_edit', payload);
                    } catch (e) {
                        console.error(`[insta-recovery-auto] html refresh ${lang}#${n}: ${e.message}`);
                    }
                }
            }
            await loadAssetsFromDb();
            if (!BLAST_ASSETS[lang]?.[1]?.campaignId) continue; // sem assets ainda -> tenta no próximo tick

            const cnt = {};
            for (let n = 1; n <= MAX_EMAIL; n++) {
                if (!BLAST_ASSETS[lang]?.[n]?.campaignId) { cnt[n] = 0; continue; }
                const probe = await getBlastAudience(lang, n, residual + 1);
                cnt[n] = probe.length;
            }
            const probeStr = Object.keys(cnt).map((n) => `#${n}=${cnt[n]}`).join(' ');
            console.log(`[insta-recovery-auto] ${lang} probe: ${probeStr} (residual=${residual})`);

            let target = null;
            for (let n = 1; n <= MAX_EMAIL; n++) { if (cnt[n] > residual) { target = n; break; } }
            if (!target) {
                for (let n = 1; n <= MAX_EMAIL; n++) {
                    if (cnt[n] === 0) continue;
                    const last = await lastSentAt(lang, n);
                    if (!last || (Date.now() - last.getTime()) >= gapMs) { target = n; break; }
                }
            }
            if (!target) continue;

            const audience = await getBlastAudience(lang, target, batchLimit);
            if (!audience.length) continue;

            const batchId = `blast_insta_recovery_auto_${Date.now()}_${lang}_${target}`;
            blastStatus[lang] = {
                ...emptyStatus(), running: true, language: lang, emailNum: target,
                total: audience.length, startedAt: new Date().toISOString(),
                lastUpdate: new Date().toISOString(), batchId,
            };
            console.log(`[insta-recovery-auto] sending ${lang}#${target} audience=${audience.length}`);
            await runBlast(lang, target, audience, batchId, false, concurrency);
        }
        _htmlRefreshed = true;
    } catch (e) {
        console.error('[insta-recovery-auto] error:', e.message);
    }
}

module.exports = router;
module.exports.autoDriveInstaRecovery = autoDriveInstaRecovery;
