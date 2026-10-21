/**
 * Credit nudges (revenue recovery) — via ActiveCampaign.
 *
 * Dois nudges que puxam o usuário de volta a COMPRAR CRÉDITO no console
 * (stalker/app.stalkerspy.com). Rodam sobre o banco COMPARTILHADO com o
 * console (zapspy_recharges / zapspy_users):
 *
 *   1) Carrinho abandonado — clicou "recarregar" (linha 'pending' em
 *      zapspy_recharges) e não pagou, sem aprovação desde então. E-mail único
 *      (recovery_emailed_at) pra concluir a compra.
 *   2) Saldo baixo — conta ativa cujo saldo caiu abaixo do preço de 1 análise
 *      (CREDITS_RUN_COST). E-mail no máx. 1x por 14 dias (low_balance_emailed_at).
 *
 * Por que aqui e não no console: o AC (contatos/campanhas/entregabilidade) já
 * vive neste backend, testado. O console continua com o mesmo cron, porém
 * INERTE (isEmailConfigured() é falso sem Resend) — então NÃO há envio duplo,
 * e o marcador (recovery_emailed_at / low_balance_emailed_at) é compartilhado.
 *
 * Personalização: 1 campo AC (%NUDGE_AMOUNT%) com o número (créditos do
 * carrinho / saldo atual), já formatado por locale. URLs são fixas.
 *
 * Envio via campaign_send (1 campanha por tipo+idioma, criada sob demanda e
 * persistida em nudge_assets). Drip: autoDriveNudge processa um LOTE por tick,
 * espaçado no tempo (~200/dia por padrão) pra proteger a entregabilidade.
 *
 * Liga com NUDGE_CREDITS_AUTO=1. Tunável por env:
 *   NUDGE_GAP_MIN (default 180)  intervalo mínimo entre lotes (min)
 *   NUDGE_BATCH   (default 25)   e-mails por lote  => ~200/dia com gap 180
 *   NUDGE_APP_URL (default https://stalker.xaimonitor.com)
 *   CREDITS_RUN_COST (default 80) limiar de "saldo baixo"
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { sendResendEmail, isConfigured: resendConfigured } = require('../services/resend-mailer');

// Nudges (saldo baixo / carrinho de recarga) saem melhor pelo Resend no domínio
// LIMPO (stalkerspy.xyz) do que pelo AC. Ligado por NUDGE_VIA_RESEND=1 (default
// OFF: sem a flag nada muda e o fluxo AC segue igual — rollback é só desligar).
// Remetente = RESEND_FROM_RECOVERY (mesmo das recuperações), senão o padrão.
const NUDGE_VIA_RESEND = () => String(process.env.NUDGE_VIA_RESEND ?? '0').trim() === '1';
const RECOVERY_FROM = () => process.env.RESEND_FROM_RECOVERY || process.env.RESEND_FROM;

const TYPES = ['abandoned_cart', 'abandoned_cart_2', 'low_balance', 'idle_credits', 'activate_first', 'activate_2', 'activate_3', 'first_recharge'];
const LOCALES = ['pt', 'es', 'en', 'fr', 'it', 'de'];
const FIELD_PERSTAG = 'NUDGE_AMOUNT';
const LIST_NAME = 'ZapSpy - Credit Nudges';
// Um só interruptor pro domínio do console: NUDGE_APP_URL sobrescreve caso a
// caso, CONSOLE_APP_URL unifica tudo (CRM, recuperação de recusa e nudges) e o
// default mantém o domínio histórico pra não trocar link no meio do voo.
const APP_URL = require('../lib/link-base')
    .baseConsole(process.env.NUDGE_APP_URL, process.env.CONSOLE_APP_URL);
// Remetente do nudge: configurável por env pra poder mover pra um subdomínio
// dedicado (ex.: noreply@avisos.xaimonitor.com) e blindar 100% a reputação do
// e-mail de acesso pós-compra (acesso@xaimonitor.com). Default = comportamento atual.
const NUDGE_FROM_EMAIL = (process.env.NUDGE_FROM_EMAIL || 'noreply@xaimonitor.com').trim();
const NUDGE_FROM_NAME = (process.env.NUDGE_FROM_NAME || 'ZappDetect').trim();
const RECHARGE_URL = `${APP_URL}/dashboard?recharge=1`;
const DASHBOARD_URL = `${APP_URL}/dashboard`;
const RUN_COST = Math.max(1, parseInt(process.env.CREDITS_RUN_COST || '80', 10));

// ---------- Recuperação de recarga (dinheiro na mesa) ----------
// Janela do carrinho abandonado: alargada de 7 -> 30 dias por padrão porque
// ~650 recargas pendentes ficavam velhas demais e nunca eram e-mailadas.
const CART_WINDOW_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_CART_WINDOW_DAYS || '30', 10), 1), 120);
// 2º toque do carrinho: reenvia (copy com urgência) quem recebeu o 1º há >= GAP
// dias, continua pendente e não aprovou. Marcado em nudge_followups (kind='cart_2').
const CART2_GAP_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_CART2_GAP_DAYS || '3', 10), 1), 60);
// ---------- Nudge de consumo (destrava o gatilho de recarga) ----------
// A recarga acontece quando o saldo zera; a massa trava em 200-999 e nunca
// queima o bônus. Este nudge empurra quem TEM crédito (>= RUN_COST) mas não
// usa há dias a rodar uma análise -> consome -> mais perto do gatilho.
const IDLE_MAX = Math.max(RUN_COST + 1, parseInt(process.env.NUDGE_IDLE_MAX || '1000', 10));
const IDLE_INACTIVE_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_IDLE_INACTIVE_DAYS || '10', 10), 1), 90);
const IDLE_COOLDOWN_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_IDLE_COOLDOWN_DAYS || '21', 10), 3), 120);
// ---------- Ativação (1ª análise) — gatilho de maior alavanca ----------
// Comprou, criou conta, tem os créditos do grant, mas nunca rodou. Rodar a 1ª
// análise multiplica a recarga ~10x (1,3% -> 13,6%). Janela: espera ACT_MIN_H
// horas (deixa o cara tentar sozinho) até ACT_WINDOW_DAYS. Sequência de 3 toques.
const ACT_WINDOW_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_ACTIVATE_WINDOW_DAYS || '10', 10), 1), 60);
const ACT_MIN_HOURS = Math.min(Math.max(parseInt(process.env.NUDGE_ACTIVATE_MIN_HOURS || '4', 10), 1), 72);
const ACT2_HOURS = Math.min(Math.max(parseInt(process.env.NUDGE_ACTIVATE2_HOURS || '20', 10), 4), 168);
const ACT3_HOURS = Math.min(Math.max(parseInt(process.env.NUDGE_ACTIVATE3_HOURS || '48', 10), 12), 240);
const FIRST_RECHARGE_DAYS = Math.min(Math.max(parseInt(process.env.NUDGE_FIRST_RECHARGE_DAYS || '21', 10), 3), 60);

let lastBatchAt = 0;
let fieldIdCache = null;
const assetCache = {}; // `${type}:${locale}` -> { listId, messageId, campaignId }

function narrow(l) {
    return LOCALES.includes(l) ? l : 'en';
}

// ==================== AC v1 helpers ====================

async function parseAc(r) {
    const t = await r.text();
    if (!t) return { result_code: 0, result_message: 'empty', _http: r.status };
    try { return JSON.parse(t); } catch { return { result_code: 0, result_message: t.slice(0, 200), _http: r.status }; }
}
async function acV1Get(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    return parseAc(await fetch(`${AC_API_URL}/admin/api.php?${qs}`));
}
async function acV1Post(action, form) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...form });
    return parseAc(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() }));
}

// ==================== COPY (2 tipos x 5 idiomas) ====================
// %NUDGE_AMOUNT% = número (créditos do carrinho ou saldo atual).

const COPY = {
    abandoned_cart: {
        pt: { subject: 'Faltou 1 passo para liberar seus %NUDGE_AMOUNT% créditos', cta: 'Concluir minha recarga', paras: [
            'Você começou a recarga de <strong>%NUDGE_AMOUNT% créditos</strong> mas o pagamento não foi concluído — eles ainda não entraram no seu saldo.',
            'É rápido: retome de onde parou e os <strong>%NUDGE_AMOUNT% créditos</strong> caem na hora na sua conta.',
            '⚡ E ainda tem bônus: concluindo nas próximas <strong>24h</strong> você ganha <strong>créditos bônus extras</strong> — até <strong>+50%</strong> na 1ª recarga, aplicados na hora.',
        ] },
        es: { subject: 'Faltó 1 paso para liberar tus %NUDGE_AMOUNT% créditos', cta: 'Completar mi recarga', paras: [
            'Comenzaste la recarga de <strong>%NUDGE_AMOUNT% créditos</strong> pero el pago no se completó — aún no entraron en tu saldo.',
            'Es rápido: retoma donde lo dejaste y los <strong>%NUDGE_AMOUNT% créditos</strong> entran al instante en tu cuenta.',
            '⚡ Y hay bonus: al completar en las próximas <strong>24h</strong> ganas <strong>créditos bonus extra</strong> — hasta <strong>+50%</strong> en tu 1ª recarga, aplicados al instante.',
        ] },
        en: { subject: 'One step left to unlock your %NUDGE_AMOUNT% credits', cta: 'Finish my recharge', paras: [
            'You started a recharge of <strong>%NUDGE_AMOUNT% credits</strong> but the payment wasn\'t completed — they haven\'t landed in your balance yet.',
            'It\'s quick: pick up where you left off and the <strong>%NUDGE_AMOUNT% credits</strong> hit your balance instantly.',
            '⚡ And there\'s a bonus: complete within the next <strong>24h</strong> and you get <strong>extra bonus credits</strong> — up to <strong>+50%</strong> on your first recharge, applied instantly.',
        ] },
        fr: { subject: 'Il te reste 1 étape pour débloquer tes %NUDGE_AMOUNT% crédits', cta: 'Terminer ma recharge', paras: [
            'Tu as commencé une recharge de <strong>%NUDGE_AMOUNT% crédits</strong> mais le paiement n\'a pas abouti — ils ne sont pas encore arrivés.',
            'C\'est rapide : reprends où tu t\'es arrêté et les <strong>%NUDGE_AMOUNT% crédits</strong> arrivent aussitôt sur ton solde.',
            '⚡ Et il y a un bonus : en terminant dans les <strong>24h</strong>, tu reçois des <strong>crédits bonus</strong> — jusqu\'à <strong>+50%</strong> sur ta 1re recharge, appliqués aussitôt.',
        ] },
        it: { subject: 'Manca 1 passo per sbloccare i tuoi %NUDGE_AMOUNT% crediti', cta: 'Completare la ricarica', paras: [
            'Hai iniziato una ricarica di <strong>%NUDGE_AMOUNT% crediti</strong> ma il pagamento non è stato completato — non sono ancora arrivati.',
            'È veloce: riprendi da dove eri e i <strong>%NUDGE_AMOUNT% crediti</strong> entrano subito nel tuo saldo.',
            '⚡ E c\'è un bonus: completando entro <strong>24h</strong> ricevi <strong>crediti bonus extra</strong> — fino a <strong>+50%</strong> sulla 1ª ricarica, applicati subito.',
        ] },
    },
    low_balance: {
        pt: { subject: 'Seu saldo de créditos está acabando', cta: 'Recarregar créditos', paras: [
            'Seu saldo está baixo (<strong>%NUDGE_AMOUNT% créditos</strong>) — não dá para iniciar uma nova análise completa.',
            'Recarregue agora e continue de onde parou. A recarga vem com bônus extra aplicado na hora.',
        ] },
        es: { subject: 'Tu saldo de créditos se está agotando', cta: 'Recargar créditos', paras: [
            'Tu saldo está bajo (<strong>%NUDGE_AMOUNT% créditos</strong>) — no alcanza para iniciar un nuevo análisis completo.',
            'Recarga ahora y continúa donde lo dejaste. La recarga viene con bono extra al instante.',
        ] },
        en: { subject: 'Your credit balance is running low', cta: 'Recharge credits', paras: [
            'Your balance is low (<strong>%NUDGE_AMOUNT% credits</strong>) — not enough to start a new full analysis.',
            'Top up now and pick up where you left off. Your recharge comes with an extra bonus applied instantly.',
        ] },
        fr: { subject: 'Ton solde de crédits est presque épuisé', cta: 'Recharger des crédits', paras: [
            'Ton solde est bas (<strong>%NUDGE_AMOUNT% crédits</strong>) — insuffisant pour lancer une nouvelle analyse complète.',
            'Recharge maintenant et reprends où tu t\'es arrêté. Ta recharge inclut un bonus supplémentaire immédiat.',
        ] },
        it: { subject: 'Il tuo saldo crediti sta finendo', cta: 'Ricaricare crediti', paras: [
            'Il tuo saldo è basso (<strong>%NUDGE_AMOUNT% crediti</strong>) — non basta per avviare una nuova analisi completa.',
            'Ricarica ora e riprendi da dove eri. La ricarica include un bonus extra applicato subito.',
        ] },
    },
    // 2º toque do carrinho abandonado — mais direto/urgência. Mesmo %NUDGE_AMOUNT%.
    abandoned_cart_2: {
        pt: { subject: 'Últimas horas: seus %NUDGE_AMOUNT% créditos ainda estão reservados', cta: 'Recuperar meus créditos', paras: [
            'Passamos pra lembrar: a recarga de <strong>%NUDGE_AMOUNT% créditos</strong> que você começou <strong>ainda não foi concluída</strong> e o saldo continua fora da sua conta.',
            'Seguramos a reserva pra você, mas não por muito tempo. Conclua agora e os <strong>%NUDGE_AMOUNT% créditos</strong> entram na hora.',
            '⚡ E o bônus ainda vale: concluindo agora você leva <strong>créditos bônus extras</strong> — até <strong>+50%</strong> — mas ele expira junto com a reserva.',
        ] },
        es: { subject: 'Últimas horas: tus %NUDGE_AMOUNT% créditos siguen reservados', cta: 'Recuperar mis créditos', paras: [
            'Solo un recordatorio: la recarga de <strong>%NUDGE_AMOUNT% créditos</strong> que empezaste <strong>aún no se completó</strong> y el saldo sigue fuera de tu cuenta.',
            'Te guardamos la reserva, pero no por mucho. Complétala ahora y los <strong>%NUDGE_AMOUNT% créditos</strong> entran al instante.',
            '⚡ Y el bonus sigue disponible: al completar ahora te llevas <strong>créditos bonus extra</strong> — hasta <strong>+50%</strong> — pero expira junto con la reserva.',
        ] },
        en: { subject: 'Last chance: your %NUDGE_AMOUNT% credits are still reserved', cta: 'Recover my credits', paras: [
            'Quick reminder: the recharge of <strong>%NUDGE_AMOUNT% credits</strong> you started <strong>still isn\'t complete</strong>, so the balance hasn\'t hit your account.',
            'We held the reservation for you — but not for long. Finish now and the <strong>%NUDGE_AMOUNT% credits</strong> land instantly.',
            '⚡ The bonus is still on: complete now and you get <strong>extra bonus credits</strong> — up to <strong>+50%</strong> — but it expires with the reservation.',
        ] },
        fr: { subject: 'Dernière chance : tes %NUDGE_AMOUNT% crédits sont encore réservés', cta: 'Récupérer mes crédits', paras: [
            'Petit rappel : la recharge de <strong>%NUDGE_AMOUNT% crédits</strong> que tu as commencée <strong>n\'est pas encore terminée</strong>, le solde n\'est pas arrivé.',
            'On a gardé ta réservation — mais pas longtemps. Termine maintenant et les <strong>%NUDGE_AMOUNT% crédits</strong> arrivent aussitôt.',
            '⚡ Le bonus est encore valable : en terminant maintenant tu reçois des <strong>crédits bonus</strong> — jusqu\'à <strong>+50%</strong> — mais il expire avec la réservation.',
        ] },
        it: { subject: 'Ultima occasione: i tuoi %NUDGE_AMOUNT% crediti sono ancora riservati', cta: 'Recuperare i crediti', paras: [
            'Un promemoria veloce: la ricarica di <strong>%NUDGE_AMOUNT% crediti</strong> che hai iniziato <strong>non è ancora completata</strong> e il saldo non è arrivato.',
            'Abbiamo tenuto la prenotazione per te — ma non a lungo. Completa ora e i <strong>%NUDGE_AMOUNT% crediti</strong> entrano subito.',
            '⚡ Il bonus è ancora valido: completando ora ricevi <strong>crediti bonus extra</strong> — fino a <strong>+50%</strong> — ma scade con la prenotazione.',
        ] },
    },
    // Nudge de consumo: tem crédito parado, não usa. Empurra a USAR (não recarregar).
    idle_credits: {
        pt: { subject: 'Você tem %NUDGE_AMOUNT% créditos parados — use agora', cta: 'Fazer uma análise', paras: [
            'Você ainda tem <strong>%NUDGE_AMOUNT% créditos</strong> na conta e eles estão parados. Que tal descobrir com quem aquela pessoa mais fala no WhatsApp e no Instagram?',
            'Em menos de 1 minuto você roda uma análise completa — fotos, stories, atividade e muito mais. <strong>100% discreto</strong>, a pessoa nunca é avisada.',
        ] },
        es: { subject: 'Tienes %NUDGE_AMOUNT% créditos sin usar — úsalos ahora', cta: 'Hacer un análisis', paras: [
            'Todavía tienes <strong>%NUDGE_AMOUNT% créditos</strong> en tu cuenta y están sin usar. ¿Quieres descubrir con quién habla más esa persona en WhatsApp e Instagram?',
            'En menos de 1 minuto haces un análisis completo — fotos, historias, actividad y mucho más. <strong>100% discreto</strong>, la persona nunca es notificada.',
        ] },
        en: { subject: 'You have %NUDGE_AMOUNT% credits sitting idle — use them now', cta: 'Run an analysis', paras: [
            'You still have <strong>%NUDGE_AMOUNT% credits</strong> in your account, sitting unused. Want to see who that person talks to most on WhatsApp and Instagram?',
            'In under a minute you can run a full analysis — photos, stories, activity and much more. <strong>100% discreet</strong>, the person is never notified.',
        ] },
        fr: { subject: 'Tu as %NUDGE_AMOUNT% crédits inutilisés — utilise-les', cta: 'Lancer une analyse', paras: [
            'Il te reste <strong>%NUDGE_AMOUNT% crédits</strong> dans ton compte, inutilisés. Envie de voir avec qui cette personne parle le plus sur WhatsApp et Instagram ?',
            'En moins d\'une minute, lance une analyse complète — photos, stories, activité et bien plus. <strong>100% discret</strong>, la personne n\'est jamais prévenue.',
        ] },
        it: { subject: 'Hai %NUDGE_AMOUNT% crediti inutilizzati — usali ora', cta: 'Avviare un\'analisi', paras: [
            'Hai ancora <strong>%NUDGE_AMOUNT% crediti</strong> nel tuo account, inutilizzati. Vuoi scoprire con chi parla di più quella persona su WhatsApp e Instagram?',
            'In meno di un minuto avvii un\'analisi completa — foto, storie, attività e molto altro. <strong>100% discreto</strong>, la persona non viene mai avvisata.',
        ] },
    },
    // Ativação (1ª análise): comprou, criou conta, tem os créditos MAS nunca rodou.
    // É o gatilho de maior alavanca — rodar a 1ª análise multiplica a recarga ~10x.
    // v2: copy emocional (reconecta com a suspeita que motivou a compra) em vez de
    // notificação de produto genérica. v1 tinha 0.4% de conversão (3/702).
    activate_first: {
        pt: { subject: 'Você comprou por um motivo — ainda quer saber?', cta: 'Ver agora — leva 30 segundos', paras: [
            'Você comprou o acesso ao console por um motivo. Algo te incomodava. Uma dúvida, uma suspeita, uma mensagem que não fazia sentido.',
            'Enquanto isso, aquela pessoa continua usando o WhatsApp e o Instagram <strong>agora mesmo</strong>. Conversas, fotos, stories — tudo que você queria ver está acontecendo.',
            'Seus <strong>%NUDGE_AMOUNT% créditos</strong> estão prontos. São <strong>30 segundos</strong>: toque no botão, digite o número e descubra tudo. Ninguém é avisado, <strong>100% anônimo</strong>.',
        ] },
        es: { subject: 'Compraste por una razón — ¿todavía quieres saber?', cta: 'Ver ahora — toma 30 segundos', paras: [
            'Compraste el acceso a la consola por una razón. Algo te inquietaba. Una duda, una sospecha, un mensaje que no tenía sentido.',
            'Mientras tanto, esa persona sigue usando WhatsApp e Instagram <strong>ahora mismo</strong>. Conversaciones, fotos, historias — todo lo que querías ver está pasando.',
            'Tus <strong>%NUDGE_AMOUNT% créditos</strong> están listos. Son <strong>30 segundos</strong>: toca el botón, ingresa el número y descúbrelo todo. Nadie es notificado, <strong>100% anónimo</strong>.',
        ] },
        en: { subject: 'You bought it for a reason — do you still want to know?', cta: 'See it now — takes 30 seconds', paras: [
            'You bought console access for a reason. Something was bothering you. A doubt, a suspicion, a message that didn\'t add up.',
            'Meanwhile, that person is still using WhatsApp and Instagram <strong>right now</strong>. Conversations, photos, stories — everything you wanted to see is happening.',
            'Your <strong>%NUDGE_AMOUNT% credits</strong> are loaded. It takes <strong>30 seconds</strong>: tap the button, enter the number, and find out everything. No one is notified, <strong>100% anonymous</strong>.',
        ] },
        fr: { subject: 'Tu as acheté pour une raison — tu veux toujours savoir ?', cta: 'Voir maintenant — 30 secondes', paras: [
            'Tu as acheté l\'accès à la console pour une raison. Quelque chose te tracassait. Un doute, un soupçon, un message qui ne collait pas.',
            'Pendant ce temps, cette personne continue d\'utiliser WhatsApp et Instagram <strong>en ce moment même</strong>. Conversations, photos, stories — tout ce que tu voulais voir se passe maintenant.',
            'Tes <strong>%NUDGE_AMOUNT% crédits</strong> sont prêts. Ça prend <strong>30 secondes</strong> : appuie sur le bouton, entre le numéro et découvre tout. Personne n\'est prévenu, <strong>100% anonyme</strong>.',
        ] },
        it: { subject: 'Hai comprato per un motivo — vuoi ancora sapere?', cta: 'Guarda ora — bastano 30 secondi', paras: [
            'Hai comprato l\'accesso alla console per un motivo. Qualcosa ti disturbava. Un dubbio, un sospetto, un messaggio che non tornava.',
            'Intanto, quella persona sta ancora usando WhatsApp e Instagram <strong>proprio adesso</strong>. Conversazioni, foto, storie — tutto quello che volevi vedere sta succedendo.',
            'I tuoi <strong>%NUDGE_AMOUNT% crediti</strong> sono pronti. Bastano <strong>30 secondi</strong>: tocca il pulsante, inserisci il numero e scopri tutto. Nessuno viene avvisato, <strong>100% anonimo</strong>.',
        ] },
        de: { subject: 'Du hast es aus einem Grund gekauft — willst du es noch wissen?', cta: 'Jetzt ansehen — dauert 30 Sekunden', paras: [
            'Du hast den Konsolenzugang aus einem Grund gekauft. Etwas hat dich beschäftigt. Ein Zweifel, ein Verdacht, eine Nachricht, die keinen Sinn ergab.',
            'In der Zwischenzeit nutzt diese Person WhatsApp und Instagram <strong>genau jetzt</strong>. Gespräche, Fotos, Stories — alles, was du sehen wolltest, passiert gerade.',
            'Deine <strong>%NUDGE_AMOUNT% Credits</strong> sind geladen. Es dauert <strong>30 Sekunden</strong>: tippe auf den Button, gib die Nummer ein und finde alles heraus. Niemand wird benachrichtigt, <strong>100% anonym</strong>.',
        ] },
    },
    activate_2: {
        pt: { subject: 'Você entrou e a primeira análise ainda não rodou', cta: 'Fazer a primeira análise', paras: [
            'Sua conta está aberta e os <strong>%NUDGE_AMOUNT% créditos</strong> já estão lá.',
            'A primeira análise leva cerca de <strong>30 segundos</strong>. É ela que mostra o que você comprou para ver. Ninguém é avisado.',
        ] },
        es: { subject: 'Entraste y el primer análisis todavía no corrió', cta: 'Hacer el primer análisis', paras: [
            'Tu cuenta está abierta y los <strong>%NUDGE_AMOUNT% créditos</strong> ya están ahí.',
            'El primer análisis toma unos <strong>30 segundos</strong>. Es lo que muestra lo que compraste para ver. Nadie es notificado.',
        ] },
        en: { subject: 'You signed in and the first analysis still has not run', cta: 'Run the first analysis', paras: [
            'Your account is open and the <strong>%NUDGE_AMOUNT% credits</strong> are already there.',
            'The first analysis takes about <strong>30 seconds</strong>. That is what shows you what you paid to see. No one is notified.',
        ] },
        fr: { subject: 'Tu es entré et la première analyse n\'a pas encore tourné', cta: 'Lancer la première analyse', paras: [
            'Ton compte est ouvert et les <strong>%NUDGE_AMOUNT% crédits</strong> sont déjà là.',
            'La première analyse prend environ <strong>30 secondes</strong>. C\'est elle qui montre ce que tu as payé pour voir. Personne n\'est prévenu.',
        ] },
        it: { subject: 'Sei entrato e la prima analisi non è ancora partita', cta: 'Avviare la prima analisi', paras: [
            'Il tuo account è aperto e i <strong>%NUDGE_AMOUNT% crediti</strong> sono già lì.',
            'La prima analisi richiede circa <strong>30 secondi</strong>. È quella che mostra ciò che hai pagato per vedere. Nessuno viene avvisato.',
        ] },
        de: { subject: 'Du bist drin und die erste Analyse ist noch nicht gelaufen', cta: 'Erste Analyse starten', paras: [
            'Dein Konto ist offen und die <strong>%NUDGE_AMOUNT% Credits</strong> liegen schon da.',
            'Die erste Analyse dauert etwa <strong>30 Sekunden</strong>. Sie zeigt, wofür du bezahlt hast. Niemand wird benachrichtigt.',
        ] },
    },
    activate_3: {
        pt: { subject: 'Seus créditos continuam parados no painel', cta: 'Usar meus créditos', paras: [
            'Faz dias que a conta está aberta e a primeira análise não rodou. Os <strong>%NUDGE_AMOUNT% créditos</strong> não mostram nada enquanto ficam parados.',
            'Abra o painel e faça a primeira agora. Leva cerca de 30 segundos e ninguém é avisado.',
        ] },
        es: { subject: 'Tus créditos siguen parados en el panel', cta: 'Usar mis créditos', paras: [
            'Hace días que la cuenta está abierta y el primer análisis no corrió. Los <strong>%NUDGE_AMOUNT% créditos</strong> no muestran nada mientras están parados.',
            'Abre el panel y haz el primero ahora. Toma unos 30 segundos y nadie es notificado.',
        ] },
        en: { subject: 'Your credits are still sitting unused', cta: 'Use my credits', paras: [
            'Your account has been open for days and the first analysis has not run. The <strong>%NUDGE_AMOUNT% credits</strong> show nothing while they sit there.',
            'Open the dashboard and run the first one now. It takes about 30 seconds and no one is notified.',
        ] },
        fr: { subject: 'Tes crédits sont toujours inutilisés', cta: 'Utiliser mes crédits', paras: [
            'Ça fait des jours que le compte est ouvert et la première analyse n\'a pas tourné. Les <strong>%NUDGE_AMOUNT% crédits</strong> ne montrent rien tant qu\'ils restent là.',
            'Ouvre le tableau de bord et lance la première maintenant. Environ 30 secondes, et personne n\'est prévenu.',
        ] },
        it: { subject: 'I tuoi crediti sono ancora fermi', cta: 'Usare i miei crediti', paras: [
            'Sono giorni che l\'account è aperto e la prima analisi non è partita. I <strong>%NUDGE_AMOUNT% crediti</strong> non mostrano nulla finché restano fermi.',
            'Apri il pannello e fai la prima adesso. Circa 30 secondi, e nessuno viene avvisato.',
        ] },
        de: { subject: 'Deine Credits liegen weiter ungenutzt', cta: 'Meine Credits nutzen', paras: [
            'Dein Konto ist seit Tagen offen und die erste Analyse ist nicht gelaufen. Die <strong>%NUDGE_AMOUNT% Credits</strong> zeigen nichts, solange sie liegen bleiben.',
            'Öffne das Panel und starte die erste jetzt. Etwa 30 Sekunden, und niemand wird benachrichtigt.',
        ] },
    },
    first_recharge: {
        pt: { subject: 'Seu saldo não cobre a próxima análise', cta: 'Recarregar créditos', paras: [
            'Você já usou o painel. O saldo atual (<strong>%NUDGE_AMOUNT% créditos</strong>) não cobre uma nova análise completa.',
            'Recarregue e continue de onde parou. A recarga entra na hora e inclui bônus extra — até <strong>+50%</strong> na primeira recarga.',
        ] },
        es: { subject: 'Tu saldo no alcanza para el próximo análisis', cta: 'Recargar créditos', paras: [
            'Ya usaste el panel. El saldo actual (<strong>%NUDGE_AMOUNT% créditos</strong>) no alcanza para un análisis completo nuevo.',
            'Recarga y sigue donde lo dejaste. Entra al instante e incluye bonus extra — hasta <strong>+50%</strong> en la primera recarga.',
        ] },
        en: { subject: 'Your balance does not cover the next analysis', cta: 'Recharge credits', paras: [
            'You already used the dashboard. Your current balance (<strong>%NUDGE_AMOUNT% credits</strong>) is not enough for another full analysis.',
            'Top up and pick up where you left off. It lands instantly and includes an extra bonus — up to <strong>+50%</strong> on the first recharge.',
        ] },
        fr: { subject: 'Ton solde ne couvre pas la prochaine analyse', cta: 'Recharger des crédits', paras: [
            'Tu as déjà utilisé le tableau de bord. Le solde actuel (<strong>%NUDGE_AMOUNT% crédits</strong>) ne couvre pas une nouvelle analyse complète.',
            'Recharge et reprends où tu t\'es arrêté. Ça arrive aussitôt, avec un bonus — jusqu\'à <strong>+50%</strong> sur la première recharge.',
        ] },
        it: { subject: 'Il tuo saldo non copre la prossima analisi', cta: 'Ricaricare crediti', paras: [
            'Hai già usato il pannello. Il saldo attuale (<strong>%NUDGE_AMOUNT% crediti</strong>) non copre una nuova analisi completa.',
            'Ricarica e riprendi da dove eri. Entra subito e include un bonus — fino a <strong>+50%</strong> sulla prima ricarica.',
        ] },
        de: { subject: 'Dein Guthaben reicht nicht für die nächste Analyse', cta: 'Credits aufladen', paras: [
            'Du hast das Panel schon benutzt. Das aktuelle Guthaben (<strong>%NUDGE_AMOUNT% Credits</strong>) reicht nicht für eine neue vollständige Analyse.',
            'Lade auf und mach weiter. Es kommt sofort an und enthält einen Bonus — bis zu <strong>+50%</strong> auf die erste Aufladung.',
        ] },
    },
};

const GREETING = { pt: 'Olá,', es: 'Hola,', en: 'Hi,', fr: 'Bonjour,', it: 'Ciao,', de: 'Hallo,' };
const SIGNOFF = { pt: 'Equipe ZappDetect', es: 'Equipo ZappDetect', en: 'ZappDetect Team', fr: 'L\'équipe ZappDetect', it: 'Il team ZappDetect', de: 'ZappDetect Team' };
const HELP = {
    pt: 'Qualquer dificuldade no pagamento, é só responder este e-mail.',
    es: 'Si tienes alguna dificultad con el pago, solo responde a este correo.',
    en: 'If you had any trouble paying, just reply to this email.',
    fr: 'En cas de souci de paiement, réponds simplement à cet e-mail.',
    it: 'Se hai avuto problemi col pagamento, rispondi a questa email.',
    de: 'Bei Zahlungsproblemen antworte einfach auf diese E-Mail.',
};
const UNSUB = { pt: 'Cancelar inscrição', es: 'Cancelar suscripción', en: 'Unsubscribe', fr: 'Se désabonner', it: 'Annulla iscrizione', de: 'Abmelden' };

function ctaUrlFor(type) {
    // Ativação e consumo: levam a USAR crédito (dashboard). Demais: recarregar.
    if (type === 'idle_credits' || type === 'activate_first' || type === 'activate_2' || type === 'activate_3') return DASHBOARD_URL;
    return RECHARGE_URL;
}

function buildHtml(type, locale) {
    const c = COPY[type][locale];
    const paras = c.paras.map((p) => `<p>${p}</p>`).join('\n');
    const ctaUrl = ctaUrlFor(type);
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px;color:#333;font-size:15px;line-height:1.6;">
<p>${GREETING[locale]}</p>
${paras}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;"><tr>
<td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5);border-radius:6px;">
<a href="${ctaUrl}" target="_blank" style="display:inline-block;padding:15px 34px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;">${c.cta}</a>
</td></tr></table>
<p style="color:#777;font-size:13px;">${HELP[locale]}</p>
<p>${SIGNOFF[locale]}</p>
</td></tr>
<tr><td style="padding:0 40px 30px 40px;color:#999;font-size:11px;line-height:1.4;text-align:center;">
<p>ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999;">${UNSUB[locale]}</a></p>
</td></tr></table>
</td></tr></table></body></html>`;
}

// ==================== assets ====================

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS nudge_assets (
            type VARCHAR(24) NOT NULL,
            locale VARCHAR(8) NOT NULL,
            list_id INTEGER,
            message_id INTEGER,
            campaign_id INTEGER,
            updated_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (type, locale)
        );
    `);
}

async function ensureField() {
    if (fieldIdCache) return fieldIdCache;
    let offset = 0;
    while (true) {
        const d = await acService.apiRequest('GET', `fields?limit=100&offset=${offset}`);
        const fields = d?.fields || [];
        const hit = fields.find((f) => (f.perstag || '').toUpperCase() === FIELD_PERSTAG);
        if (hit) { fieldIdCache = hit.id; return fieldIdCache; }
        if (fields.length < 100) break;
        offset += 100;
    }
    const created = await acService.apiRequest('POST', 'fields', { field: { type: 'text', title: 'Nudge Amount', perstag: FIELD_PERSTAG, visible: 1 } });
    fieldIdCache = created?.field?.id;
    if (!fieldIdCache) throw new Error('failed to create NUDGE_AMOUNT field');
    await acService.apiRequest('POST', 'fieldRels', { fieldRel: { field: fieldIdCache, relid: 0 } });
    return fieldIdCache;
}

let sharedListId = null;
async function ensureList() {
    if (sharedListId) return sharedListId;
    sharedListId = await acService.getOrCreateList(LIST_NAME);
    if (!sharedListId) throw new Error('failed to create nudge list');
    return sharedListId;
}

async function ensureAssets(type, locale, force = false) {
    const key = `${type}:${locale}`;
    // force=true: recria a mensagem+campanha no AC com o HTML atual (usado quando
    // o link do console muda — a campanha persistida em nudge_assets fica congelada
    // com o link antigo, entao um resend so corrige apos recriar o asset).
    if (!force && assetCache[key]?.campaignId) return assetCache[key];
    await ensureAssetsTable();

    if (!force) {
        const row = await pool.queryRetry('SELECT list_id, message_id, campaign_id FROM nudge_assets WHERE type=$1 AND locale=$2', [type, locale]);
        if (row.rows[0]?.campaign_id) {
            assetCache[key] = { listId: row.rows[0].list_id, messageId: row.rows[0].message_id, campaignId: row.rows[0].campaign_id };
            return assetCache[key];
        }
    }

    const listId = await ensureList();
    const c = COPY[type][locale];

    const msgPayload = {
        format: 'html', htmlconstructor: 'editor', subject: c.subject,
        fromemail: NUDGE_FROM_EMAIL, fromname: NUDGE_FROM_NAME, reply2: NUDGE_FROM_EMAIL,
        priority: '3', charset: 'utf-8', encoding: 'quoted-printable', html: buildHtml(type, locale), textcopy: '',
    };
    msgPayload[`p[${listId}]`] = String(listId);
    const msg = await acV1Post('message_add', msgPayload);
    if (!msg?.id) throw new Error(`message_add failed (${key}): ${msg?.result_message || JSON.stringify(msg).slice(0, 200)}`);

    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const campPayload = {
        type: 'single', name: `Nudge ${type} ${locale.toUpperCase()}`, sdate, status: '0', public: '1',
        tracklinks: 'all', tracklinksanalytics: '0', trackreads: '1', trackreadsanalytics: '0', htmlunsub: '1', textunsub: '1',
    };
    campPayload[`p[${listId}]`] = String(listId);
    campPayload[`m[${msg.id}]`] = '100';
    const camp = await acV1Post('campaign_create', campPayload);
    if (!camp?.id) throw new Error(`campaign_create failed (${key}): ${camp?.result_message || JSON.stringify(camp).slice(0, 200)}`);

    assetCache[key] = { listId: parseInt(listId, 10), messageId: parseInt(msg.id, 10), campaignId: parseInt(camp.id, 10) };
    await pool.queryRetry(
        `INSERT INTO nudge_assets (type, locale, list_id, message_id, campaign_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (type, locale) DO UPDATE SET list_id=$3, message_id=$4, campaign_id=$5, updated_at=NOW()`,
        [type, locale, assetCache[key].listId, assetCache[key].messageId, assetCache[key].campaignId],
    );
    return assetCache[key];
}

// ==================== send ====================

// Unsub por mailto (mesmo padrão do delivery-content) — nudge no domínio limpo.
const NUDGE_UNSUB = `mailto:${(process.env.ADMIN_EMAIL || 'suportwhatsdetect@gmail.com')}?subject=unsubscribe`;

// Envio do nudge via Resend: mesmo HTML/subject do AC, mas com %NUDGE_AMOUNT%
// já resolvido e unsub por mailto. Sai do domínio limpo (RESEND_FROM_RECOVERY).
async function sendNudgeResend(email, amount, type, locale, name = '') {
    const c = COPY[type][locale];
    const formatted = Number(amount || 0).toLocaleString(locale);
    const subject = c.subject.replace(/%NUDGE_AMOUNT%/g, formatted);
    const html = buildHtml(type, locale)
        .replace(/%NUDGE_AMOUNT%/g, formatted)
        .replace(/%UNSUBSCRIBELINK%/g, NUDGE_UNSUB);
    const text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const r = await sendResendEmail({ to: email, from: RECOVERY_FROM(), subject, html, text });
    if (!r.sent) throw new Error(`resend: ${r.reason || 'fail'}`);
    await pool.queryRetry(`
        INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at, sent_at)
        VALUES (lower($1), 'nudge_credits', $2, $3, 'sent', NOW(), NOW())
        ON CONFLICT (email, category, language, email_num)
        DO UPDATE SET status='sent', sent_at=NOW()
    `, [email, locale, TYPES.indexOf(type) + 1]).catch(() => {});
    return true;
}

async function sendNudge(email, amount, type, locale, name = '') {
    // Caminho Resend (domínio limpo) quando ligado; senão segue o fluxo AC.
    if (NUDGE_VIA_RESEND() && resendConfigured()) {
        return sendNudgeResend(email, amount, type, locale, name);
    }
    const fieldId = await ensureField();
    const assets = await ensureAssets(type, locale);
    const formatted = Number(amount || 0).toLocaleString(locale);

    const sync = await acService.apiRequest('POST', 'contact/sync', {
        contact: { email, firstName: name || '', fieldValues: [{ field: String(fieldId), value: formatted }] },
    });
    const contactId = sync?.contact?.id;
    if (!contactId) throw new Error('contact/sync failed');

    let subOk = false;
    for (let a = 1; a <= 4 && !subOk; a++) {
        subOk = await acService.subscribeToList(contactId, assets.listId);
        if (!subOk && a < 4) await new Promise((r) => setTimeout(r, 800 * a));
    }
    if (!subOk) throw new Error('subscribeToList failed');

    const res = await acV1Get('campaign_send', { email, campaignid: assets.campaignId, messageid: 0, type: 'mime', action: 'send' });
    if (res?.result_code !== 1) throw new Error(res?.result_message || 'campaign_send failed');

    // Remove da lista ativa após enviar (unsubscribe + delete + noteSelfRelease),
    // igual a todo blast (releaseAfterSend). Sem isto o contato ficava preso na
    // "ZapSpy - Credit Nudges" pra sempre: era a 2ª maior fonte de cota de
    // contatos ativos estourada (3.486), atrás só do lead_captured. O envio já
    // saiu; a inscrição na lista não serve pra mais nada depois disso.
    try { await acService.releaseAfterSend(contactId, assets.listId, email); } catch (_) {}

    // Registra no log central. Sem isto o nudge era invisível: os marcadores
    // (recovery_emailed_at, low_balance_emailed_at) provam que um e-mail saiu,
    // mas ficam em tabelas próprias, fora do teto global e do controle de
    // frequência — então a mesma pessoa podia levar nudge e blast no mesmo dia,
    // e não dava pra medir receita por mil envios deste fluxo. Custou uma
    // conclusão errada hoje: olhando só o log, o nudge "nunca tinha enviado
    // nada", quando na verdade já tinha tocado 857 carrinhos e 1.329 saldos.
    //
    // `email_num` recebe o índice do tipo pra caber na chave única
    // (email, category, language, email_num): assim carrinho, saldo baixo e
    // consumo parado convivem como linhas distintas do mesmo fluxo.
    await pool.queryRetry(`
        INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at, sent_at)
        VALUES (lower($1), 'nudge_credits', $2, $3, 'sent', NOW(), NOW())
        ON CONFLICT (email, category, language, email_num)
        DO UPDATE SET status='sent', sent_at=NOW()
    `, [email, locale, TYPES.indexOf(type) + 1]).catch(() => {});

    return true;
}

// ==================== audiences (banco compartilhado) ====================

// Marcadores locais dos toques que NÃO cabem nas colunas do console
// (2º toque do carrinho, nudge de consumo). Evita ALTER em zapspy_*.
async function ensureFollowupTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS nudge_followups (
            email VARCHAR(254) NOT NULL,
            kind VARCHAR(24) NOT NULL,
            sent_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (email, kind)
        );
    `);
}
async function markFollowup(email, kind) {
    await ensureFollowupTable();
    await pool.queryRetry(
        `INSERT INTO nudge_followups (email, kind, sent_at) VALUES (lower($1), $2, NOW())
         ON CONFLICT (email, kind) DO UPDATE SET sent_at = NOW()`,
        [email, kind],
    );
}

async function fetchCarts(limit) {
    const r = await pool.queryRetry(
        `SELECT DISTINCT ON (lower(r.email)) r.email, r.credits, u.name, u.locale
           FROM zapspy_recharges r
           LEFT JOIN zapspy_users u ON u.id::text = r.user_id
          WHERE r.status = 'pending'
            AND r.created_at < now() - interval '1 hour'
            AND r.created_at > now() - ($2 || ' days')::interval
            AND r.recovery_emailed_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_recharges a
               WHERE lower(a.email) = lower(r.email) AND a.status='approved' AND a.created_at >= r.created_at)
          ORDER BY lower(r.email), r.created_at DESC
          LIMIT $1`,
        [limit, String(CART_WINDOW_DAYS)],
    );
    return r.rows;
}

// 2º toque: recebeu o 1º há >= CART2_GAP_DAYS, segue pendente, não aprovou depois,
// e ainda não recebeu o 2º toque (nudge_followups kind='cart_2').
async function fetchCarts2(limit) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT DISTINCT ON (lower(r.email)) r.email, r.credits, u.name, u.locale
           FROM zapspy_recharges r
           LEFT JOIN zapspy_users u ON u.id::text = r.user_id
          WHERE r.status = 'pending'
            AND r.recovery_emailed_at IS NOT NULL
            AND r.recovery_emailed_at < now() - ($2 || ' days')::interval
            AND r.created_at > now() - ($3 || ' days')::interval
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_recharges a
               WHERE lower(a.email) = lower(r.email) AND a.status='approved' AND a.created_at >= r.created_at)
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f WHERE f.email = lower(r.email) AND f.kind='cart_2')
          ORDER BY lower(r.email), r.created_at DESC
          LIMIT $1`,
        [limit, String(CART2_GAP_DAYS), String(CART_WINDOW_DAYS + 30)],
    );
    return r.rows;
}

// Consumo: tem crédito parado (RUN_COST..IDLE_MAX), conta ativa nos últimos 30d,
// mas sem rodar análise há IDLE_INACTIVE_DAYS, e fora do cooldown do nudge.
async function fetchIdle(limit) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT u.id, u.email, u.locale, u.credits, u.name
           FROM zapspy_users u
          WHERE u.email IS NOT NULL
            AND u.credits >= $1 AND u.credits <= $2
            AND u.last_seen_at > now() - interval '30 days'
            AND u.created_at < now() - ($6 || ' days')::interval
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_analyses a
               WHERE lower(a.email) = lower(u.email) AND a.created_at > now() - ($4 || ' days')::interval)
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f
               WHERE f.email = lower(u.email) AND f.kind='idle'
                 AND f.sent_at > now() - ($5 || ' days')::interval)
          ORDER BY u.last_seen_at DESC
          LIMIT $3`,
        [RUN_COST, IDLE_MAX, limit, String(IDLE_INACTIVE_DAYS), String(IDLE_COOLDOWN_DAYS), String(ACT_WINDOW_DAYS)],
    );
    return r.rows;
}

// Ativação: comprou e criou conta, tem crédito p/ rodar (>= RUN_COST), NUNCA
// rodou análise, conta entre ACT_MIN_HOURS e ACT_WINDOW_DAYS, e ainda não
// recebeu o toque de ativação (nudge_followups kind='activate', toque único).
async function fetchActivate(limit) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT u.id, u.email, u.locale, u.credits, u.name
           FROM zapspy_users u
          WHERE u.email IS NOT NULL
            AND u.credits >= $1
            AND u.created_at < now() - ($2 || ' hours')::interval
            AND u.created_at > now() - ($3 || ' days')::interval
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email))
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f WHERE f.email = lower(u.email) AND f.kind='activate')
          ORDER BY u.created_at DESC
          LIMIT $4`,
        [RUN_COST, String(ACT_MIN_HOURS), String(ACT_WINDOW_DAYS), limit],
    );
    return r.rows;
}

// 2º e 3º toques: ainda nunca rodou análise, já recebeu o toque anterior
// há tempo suficiente, e ainda não recebeu este.
async function fetchActivateStep(limit, prevKind, thisKind, gapHours) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT u.id, u.email, u.locale, u.credits, u.name
           FROM zapspy_users u
           JOIN nudge_followups prev ON prev.email = lower(u.email) AND prev.kind = $5
          WHERE u.email IS NOT NULL
            AND u.credits >= $1
            AND prev.sent_at < now() - ($2 || ' hours')::interval
            AND u.created_at > now() - ($3 || ' days')::interval
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email))
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f WHERE f.email = lower(u.email) AND f.kind = $6)
          ORDER BY prev.sent_at ASC
          LIMIT $4`,
        [RUN_COST, String(gapHours), String(ACT_WINDOW_DAYS), limit, prevKind, thisKind],
    );
    return r.rows;
}

// Usou o painel, saldo não cobre outra análise, e nunca pagou recarga.
// Quem já tem carrinho aberto fica no nudge de carrinho, que cita o valor.
async function fetchFirstRecharge(limit) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT u.id, u.email, u.locale, u.credits, u.name
           FROM zapspy_users u
          WHERE u.email IS NOT NULL
            AND u.credits < $1
            AND u.created_at > now() - ($2 || ' days')::interval
            AND EXISTS (
              SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email))
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_recharges r
               WHERE lower(r.email) = lower(u.email) AND r.status = 'approved')
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_recharges p
               WHERE lower(p.email) = lower(u.email) AND p.status = 'pending'
                 AND p.created_at > now() - interval '7 days')
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f WHERE f.email = lower(u.email) AND f.kind = 'first_recharge')
          ORDER BY u.created_at DESC
          LIMIT $3`,
        [RUN_COST, String(FIRST_RECHARGE_DAYS), limit],
    );
    return r.rows;
}

async function markCart(email) {
    await pool.queryRetry(
        `UPDATE zapspy_recharges SET recovery_emailed_at = now()
          WHERE lower(email) = lower($1) AND status='pending' AND recovery_emailed_at IS NULL`,
        [email],
    );
}

async function fetchLow(limit) {
    await ensureFollowupTable();
    const r = await pool.queryRetry(
        `SELECT id, email, locale, credits, name
           FROM zapspy_users
          WHERE credits < $1 AND email IS NOT NULL
            AND last_seen_at > now() - interval '30 days'
            AND (low_balance_emailed_at IS NULL OR low_balance_emailed_at < now() - interval '14 days')
            AND NOT EXISTS (
              SELECT 1 FROM nudge_followups f
               WHERE f.email = lower(zapspy_users.email) AND f.kind = 'first_recharge'
                 AND f.sent_at > now() - interval '2 days')
            AND NOT EXISTS (
              SELECT 1 FROM zapspy_analyses a
               WHERE lower(a.email) = lower(zapspy_users.email)
                 AND zapspy_users.created_at > now() - ($3 || ' days')::interval
                 AND NOT EXISTS (
                   SELECT 1 FROM zapspy_recharges r
                    WHERE lower(r.email) = lower(zapspy_users.email) AND r.status = 'approved')
                 AND NOT EXISTS (
                   SELECT 1 FROM zapspy_recharges p
                    WHERE lower(p.email) = lower(zapspy_users.email) AND p.status = 'pending'
                      AND p.created_at > now() - interval '7 days')
                 AND NOT EXISTS (
                   SELECT 1 FROM nudge_followups f2
                    WHERE f2.email = lower(zapspy_users.email) AND f2.kind = 'first_recharge'))
          ORDER BY last_seen_at DESC
          LIMIT $2`,
        [RUN_COST, limit, String(FIRST_RECHARGE_DAYS)],
    );
    return r.rows;
}

async function markLow(id) {
    await pool.queryRetry('UPDATE zapspy_users SET low_balance_emailed_at = now() WHERE id = $1', [id]);
}

// ==================== drip core ====================

function isValidEmail(e) {
    if (!e || typeof e !== 'string') return false;
    const s = e.trim();
    if (s.length < 6 || s.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(s)) return false;
    return /^[^@]+@[^@]+\.[a-z]{2,}$/i.test(s);
}

// Recusas definitivas do ESP (descadastro, spam, bounce): tentar de novo nunca
// funciona e cada retry consome uma vaga do batch.
function isPermanentRefusal(msg) {
    return /requested not to receive|unsubscrib|opted?[ -]out|marked as spam|bounce/i.test(String(msg || ''));
}

// Segmentos do drip. `share` = fatia do budget do lote, pra um segmento cheio
// (ex.: 1º toque de carrinho após alargar a janela) não engolir o lote inteiro e
// deixar consumo/2º toque na fome. Sobra de quem não tem fila é redistribuída.
const SEGMENTS = [
    { key: 'activate', share: 0.16, type: 'activate_first', fetch: fetchActivate, mark: (row) => markFollowup(row.email, 'activate'), on: () => process.env.NUDGE_ACTIVATE !== '0' },
    { key: 'activate2', share: 0.12, type: 'activate_2', fetch: (n) => fetchActivateStep(n, 'activate', 'activate_2', ACT2_HOURS), mark: (row) => markFollowup(row.email, 'activate_2'), on: () => process.env.NUDGE_ACTIVATE2 !== '0' },
    { key: 'cart', share: 0.20, type: 'abandoned_cart', fetch: fetchCarts, mark: (row) => markCart(row.email), on: () => true },
    { key: 'firstRecharge', share: 0.14, type: 'first_recharge', fetch: fetchFirstRecharge, mark: (row) => markFollowup(row.email, 'first_recharge'), on: () => process.env.NUDGE_FIRST_RECHARGE !== '0' },
    { key: 'cart2', share: 0.10, type: 'abandoned_cart_2', fetch: fetchCarts2, mark: (row) => markFollowup(row.email, 'cart_2'), on: () => process.env.NUDGE_CART2 !== '0' },
    { key: 'activate3', share: 0.08, type: 'activate_3', fetch: (n) => fetchActivateStep(n, 'activate_2', 'activate_3', ACT3_HOURS), mark: (row) => markFollowup(row.email, 'activate_3'), on: () => process.env.NUDGE_ACTIVATE3 !== '0' },
    { key: 'idle', share: 0.12, type: 'idle_credits', fetch: fetchIdle, mark: (row) => markFollowup(row.email, 'idle'), on: () => process.env.NUDGE_IDLE === '1' },
    { key: 'low', share: 0.08, type: 'low_balance', fetch: fetchLow, mark: (row) => markLow(row.id), on: () => true },
];

async function processSegment(seg, cap, out, dryRun) {
    if (cap <= 0 || !seg.on()) return 0;
    const rows = await seg.fetch(cap);
    let used = 0;
    for (const row of rows) {
        if (used >= cap) break;
        if (!isValidEmail(row.email)) { await seg.mark(row).catch(() => {}); continue; }
        try {
            if (!dryRun) { await sendNudge(row.email, row.credits, seg.type, narrow(row.locale), row.name || ''); await seg.mark(row); }
            out[seg.key]++; used++;
        } catch (e) {
            if (isPermanentRefusal(e.message)) { out.optedOut++; await seg.mark(row).catch(() => {}); }
            else { out.failed++; if (out.errors.length < 20) out.errors.push(`${seg.key} ${row.email}: ${e.message}`); }
        }
        await new Promise((r) => setTimeout(r, 450));
    }
    return used;
}

// Envia até `batch` e-mails distribuídos entre os segmentos por cota, e usa a
// sobra em ordem de prioridade. Idempotente via marcadores
// (recovery_emailed_at / nudge_followups / low_balance_emailed_at).
async function runNudgeBatch({ batch = 25, dryRun = false } = {}) {
    // Precisa de PELO MENOS um remetente: AC (padrão) ou Resend (se a flag liga).
    if (!acService.isConfigured() && !(NUDGE_VIA_RESEND() && resendConfigured())) return { skipped: 'no_sender' };
    const out = { activate: 0, activate2: 0, activate3: 0, cart: 0, cart2: 0, firstRecharge: 0, idle: 0, low: 0, failed: 0, optedOut: 0, dryRun, errors: [] };
    const total = Math.max(1, batch);

    // 1ª passada: cada segmento até sua cota.
    let used = 0;
    for (const seg of SEGMENTS) {
        const cap = Math.max(1, Math.floor(total * seg.share));
        used += await processSegment(seg, Math.min(cap, total - used), out, dryRun);
        if (used >= total) break;
    }
    // 2ª passada: sobra (segmentos sem fila liberam budget) na ordem de prioridade.
    for (const seg of SEGMENTS) {
        if (used >= total) break;
        used += await processSegment(seg, total - used, out, dryRun);
    }
    return out;
}

// ==================== cron (drip espaçado) ====================

async function autoDriveNudge() {
    if (process.env.NUDGE_CREDITS_AUTO !== '1') return;
    const gapMin = Math.max(parseInt(process.env.NUDGE_GAP_MIN || '180', 10), 5);
    const batch = Math.max(parseInt(process.env.NUDGE_BATCH || '25', 10), 1);
    if (Date.now() - lastBatchAt < gapMin * 60 * 1000) return;
    lastBatchAt = Date.now();
    try {
        const res = await runNudgeBatch({ batch, dryRun: false });
        const enviados = ['activate', 'activate2', 'activate3', 'cart', 'cart2', 'firstRecharge', 'idle', 'low']
            .reduce((s, k) => s + (res[k] || 0), 0);
        if (enviados > 0 || res.failed || res.optedOut) {
            console.log(`[nudge-credits] batch activate=${res.activate} activate2=${res.activate2} activate3=${res.activate3} cart=${res.cart} cart2=${res.cart2} firstRecharge=${res.firstRecharge} idle=${res.idle} low=${res.low} optedOut=${res.optedOut || 0} failed=${res.failed}`);
        }
    } catch (e) {
        console.error('[nudge-credits] batch error:', e.message);
    }
}

// ==================== admin endpoints (QA) ====================

router.post('/api/admin/nudge-credits/create-assets', authenticateToken, async (req, res) => {
    try {
        const force = req.body?.force === true;
        await ensureField();
        const results = [];
        for (const type of TYPES) for (const locale of LOCALES) {
            const a = await ensureAssets(type, locale, force);
            results.push({ type, locale, ...a });
        }
        res.json({ success: true, force, field: fieldIdCache, results });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Reabre a audiencia p/ REENVIO apos corrigir o link do console: zera os
// marcadores de dedupe dos que foram e-mailados na janela informada (default 14d).
// Seguro: fetchCarts ainda exclui quem ja aprovou a recarga, e fetchLow recheca
// o saldo atual — quem ja recarregou nao volta a receber.
router.post('/api/admin/nudge-credits/reset-markers', authenticateToken, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.body?.days, 10) || 14, 1), 60);
        const carts = await pool.queryRetry(
            `UPDATE zapspy_recharges SET recovery_emailed_at = NULL
              WHERE status = 'pending' AND recovery_emailed_at IS NOT NULL
                AND recovery_emailed_at > now() - ($1 || ' days')::interval`,
            [String(days)],
        );
        const low = await pool.queryRetry(
            `UPDATE zapspy_users SET low_balance_emailed_at = NULL
              WHERE low_balance_emailed_at IS NOT NULL
                AND low_balance_emailed_at > now() - ($1 || ' days')::interval`,
            [String(days)],
        );
        res.json({ success: true, days, cartsReset: carts.rowCount || 0, lowReset: low.rowCount || 0 });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

router.post('/api/admin/nudge-credits/test', authenticateToken, async (req, res) => {
    try {
        const { email, type = 'abandoned_cart', locale = 'en', amount = 600 } = req.body || {};
        if (!email || !TYPES.includes(type)) return res.status(400).json({ error: 'email + valid type required' });
        await sendNudge(email, amount, type, narrow(locale));
        res.json({ success: true, sentTo: email, type, locale: narrow(locale) });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

router.get('/api/admin/nudge-credits/audience', authenticateToken, async (_req, res) => {
    try {
        const carts = await fetchCarts(100000);
        const carts2 = await fetchCarts2(100000);
        const idle = await fetchIdle(100000);
        const low = await fetchLow(100000);
        const activate = await fetchActivate(100000);
        const activate2 = await fetchActivateStep(100000, 'activate', 'activate_2', ACT2_HOURS);
        const activate3 = await fetchActivateStep(100000, 'activate_2', 'activate_3', ACT3_HOURS);
        const firstRecharge = await fetchFirstRecharge(100000);
        res.json({
            success: true,
            activate: activate.length,
            activate2: activate2.length,
            activate3: activate3.length,
            firstRecharge: firstRecharge.length,
            carts: carts.length,
            carts2: carts2.length,
            idle: idle.length,
            low: low.length,
            run_cost: RUN_COST,
            config: { cart_window_days: CART_WINDOW_DAYS, cart2_gap_days: CART2_GAP_DAYS, idle_max: IDLE_MAX, idle_inactive_days: IDLE_INACTIVE_DAYS, idle_cooldown_days: IDLE_COOLDOWN_DAYS, activate_window_days: ACT_WINDOW_DAYS, activate_min_hours: ACT_MIN_HOURS },
            flags: { cart2_on: process.env.NUDGE_CART2 !== '0', idle_on: process.env.NUDGE_IDLE === '1', activate_on: process.env.NUDGE_ACTIVATE !== '0' },
        });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

router.post('/api/admin/nudge-credits/run', authenticateToken, async (req, res) => {
    try {
        const batch = Math.min(Math.max(parseInt(req.body?.batch, 10) || 25, 1), 500);
        const dryRun = req.body?.dryRun === true;
        const out = await runNudgeBatch({ batch, dryRun });
        res.json({ success: true, ...out });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Métricas do CICLO do console (banco compartilhado zapspy_*): registros,
// recargas (pending/approved), recompra e atividade/consumo. Somente leitura;
// cada consulta é isolada (try/catch) para tolerar diferenças de schema.
router.get('/api/admin/nudge-credits/console-metrics', authenticateToken, async (_req, res) => {
    const out = { schema: {}, metrics: {} };
    const safe = async (key, sql, params = []) => {
        try { const r = await pool.queryRetry(sql, params); out.metrics[key] = r.rows.length === 1 ? r.rows[0] : r.rows; }
        catch (e) { out.metrics[key] = { error: e.message }; }
    };
    try {
        const s = await pool.queryRetry(
            `SELECT table_name, column_name FROM information_schema.columns
              WHERE table_schema='public' AND table_name LIKE 'zapspy%'
              ORDER BY table_name, ordinal_position`);
        for (const row of s.rows) { (out.schema[row.table_name] = out.schema[row.table_name] || []).push(row.column_name); }
    } catch (e) { out.schema = { error: e.message }; }

    await safe('users', `SELECT count(*) AS total,
        count(*) FILTER (WHERE created_at > now()-interval '24 hours') AS d1,
        count(*) FILTER (WHERE created_at > now()-interval '7 days')  AS d7,
        count(*) FILTER (WHERE created_at > now()-interval '30 days') AS d30
        FROM zapspy_users`);
    await safe('recharges_by_status', `SELECT status, count(*) AS n,
        count(*) FILTER (WHERE created_at > now()-interval '24 hours') AS d1,
        count(*) FILTER (WHERE created_at > now()-interval '7 days')  AS d7
        FROM zapspy_recharges GROUP BY status ORDER BY n DESC`);
    await safe('approved_recent', `SELECT
        count(*) FILTER (WHERE created_at > now()-interval '24 hours') AS approved_24h,
        count(*) FILTER (WHERE created_at > now()-interval '7 days')  AS approved_7d,
        count(*) FILTER (WHERE created_at > now()-interval '30 days') AS approved_30d
        FROM zapspy_recharges WHERE status='approved'`);
    await safe('repurchasers', `SELECT count(*) AS n FROM (
        SELECT lower(email) FROM zapspy_recharges WHERE status='approved'
        GROUP BY lower(email) HAVING count(*) > 1) t`);
    await safe('activity_and_balance', `SELECT
        count(*) FILTER (WHERE credits > 0)  AS with_balance,
        count(*) FILTER (WHERE credits <= 0) AS zero_balance,
        count(*) FILTER (WHERE last_seen_at > now()-interval '24 hours') AS active_24h,
        count(*) FILTER (WHERE last_seen_at > now()-interval '7 days')  AS active_7d
        FROM zapspy_users`);
    // Consumo de créditos (gasto) via ledger — delta negativo em reason='spend'.
    await safe('credits_spent', `SELECT
        count(*) FILTER (WHERE created_at > now()-interval '24 hours') AS spend_events_24h,
        count(*) FILTER (WHERE created_at > now()-interval '7 days')  AS spend_events_7d,
        COALESCE(-SUM(delta) FILTER (WHERE created_at > now()-interval '7 days'),0) AS credits_spent_7d,
        COALESCE(-SUM(delta) FILTER (WHERE created_at > now()-interval '30 days'),0) AS credits_spent_30d,
        count(DISTINCT user_id) FILTER (WHERE created_at > now()-interval '7 days') AS spenders_7d
        FROM zapspy_credit_ledger WHERE delta < 0`);
    // Análises rodadas (consumo do produto principal).
    await safe('analyses', `SELECT
        count(*) AS total,
        count(*) FILTER (WHERE created_at > now()-interval '24 hours') AS d1,
        count(*) FILTER (WHERE created_at > now()-interval '7 days')  AS d7
        FROM zapspy_analyses`);
    // Créditos aplicados por recarga (entrada) — para comparar com o gasto.
    await safe('credits_recharged_7d', `SELECT
        COALESCE(SUM(delta) FILTER (WHERE created_at > now()-interval '7 days'),0) AS credits_in_7d,
        count(*) FILTER (WHERE created_at > now()-interval '7 days') AS recharge_events_7d
        FROM zapspy_credit_ledger WHERE delta > 0 AND reason = 'recharge'`);
    res.json({ success: true, ...out });
});

// Funil de recarga do console (pending -> approved) com janelas, taxa de
// aprovacao, receita, abandono recuperavel, mix de pacotes e serie diaria.
// Somente leitura sobre zapspy_recharges/zapspy_users (banco compartilhado).
router.get('/api/admin/nudge-credits/recharge-funnel', authenticateToken, async (_req, res) => {
    const out = {};
    const one = async (key, sql, params = []) => {
        try { const r = await pool.queryRetry(sql, params); out[key] = r.rows; }
        catch (e) { out[key] = { error: e.message }; }
    };

    await one('windows', `
        SELECT w.label,
          count(rc.*) AS started,
          count(rc.*) FILTER (WHERE rc.status='approved')   AS approved,
          count(rc.*) FILTER (WHERE rc.status='pending')    AS pending,
          count(rc.*) FILTER (WHERE rc.status='refunded')   AS refunded,
          count(rc.*) FILTER (WHERE rc.status='chargeback') AS chargeback,
          COALESCE(SUM(rc.amount_cents) FILTER (WHERE rc.status='approved'),0) AS revenue_cents
        FROM (VALUES ('24h', interval '24 hours'), ('7d', interval '7 days'), ('30d', interval '30 days')) AS w(label, span)
        LEFT JOIN zapspy_recharges rc ON rc.created_at > now() - w.span
        GROUP BY w.label`);

    await one('abandoned7d', `
        SELECT count(*) AS n FROM zapspy_recharges r
         WHERE r.status='pending' AND r.created_at > now()-interval '7 days'
           AND NOT EXISTS (SELECT 1 FROM zapspy_recharges a
                            WHERE lower(a.email)=lower(r.email) AND a.status='approved' AND a.created_at >= r.created_at)`);

    await one('zero_balance', `SELECT count(*) AS n FROM zapspy_users WHERE credits <= 0`);

    await one('repurchasers', `SELECT count(*) AS n FROM (
        SELECT lower(email) FROM zapspy_recharges WHERE status='approved'
        GROUP BY lower(email) HAVING count(*) > 1) t`);

    await one('packages', `
        SELECT COALESCE(package_id,'(sem pacote)') AS package_id,
          count(*) AS started,
          count(*) FILTER (WHERE status='approved') AS approved,
          COALESCE(SUM(amount_cents) FILTER (WHERE status='approved'),0) AS revenue_cents
        FROM zapspy_recharges WHERE created_at > now()-interval '30 days'
        GROUP BY package_id ORDER BY approved DESC, started DESC`);

    await one('daily', `
        SELECT to_char(date_trunc('day', created_at),'YYYY-MM-DD') AS day,
          count(*) AS started,
          count(*) FILTER (WHERE status='approved') AS approved,
          COALESCE(SUM(amount_cents) FILTER (WHERE status='approved'),0) AS revenue_cents
        FROM zapspy_recharges WHERE created_at > now()-interval '30 days'
        GROUP BY 1 ORDER BY 1`);

    let currency = 'USD';
    try {
        const c = await pool.queryRetry(`SELECT currency, count(*) n FROM zapspy_recharges
            WHERE currency IS NOT NULL AND created_at > now()-interval '30 days'
            GROUP BY currency ORDER BY n DESC LIMIT 1`);
        if (c.rows[0]?.currency) currency = c.rows[0].currency;
    } catch (_) { /* keep default */ }

    res.json({ success: true, currency, ...out });
});

module.exports = router;
module.exports.autoDriveNudge = autoDriveNudge;
module.exports.runNudgeBatch = runNudgeBatch;
module.exports.sendNudge = sendNudge;
module.exports.ensureAssets = ensureAssets;
module.exports.ensureField = ensureField;
module.exports.fetchCarts = fetchCarts;
module.exports.fetchCarts2 = fetchCarts2;
module.exports.fetchIdle = fetchIdle;
module.exports.fetchLow = fetchLow;
module.exports.fetchActivate = fetchActivate;
module.exports.fetchFirstRecharge = fetchFirstRecharge;
