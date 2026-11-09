/**
 * Blast Recovery Wave 4 — nova copy, mesma base.
 *
 * Independente de v1/v2/v3: categoria `blast_recovery_v4` na email_dispatch_log.
 * Quem já recebeu as ondas anteriores VOLTA a receber — e-mail diferente.
 * Ciclo AC: inscreve na lista → envia → tira da lista + deleta o contato
 * (releaseAfterSend), pra não estourar o limite de contatos.
 *
 * 3 e-mails EN + 3 ES. Auto-drive (BLAST_V4_AUTO, default ligado; =0 desliga).
 * Audiência ordenada por recência. Lote grande (BLAST_V4_BATCH, default 8000).
 *
 * Rotas /api/admin/dispatch/blast4/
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

// Antes do primeiro uso de proposito: os destinos de remarketing sao montados
// no topo do modulo, e `const` nao hoista valor — declarar depois quebra o load.
const TRACKING_BASE = baseLinks();

const BLAST_CATEGORY = 'blast_recovery_v4';
const LANGS = ['en', 'es'];
const MAX_EMAIL = { en: 6, es: 6 };

// ── A/B PREÇO CHEIO (front) ──────────────────────────────────────────────
// O e-mail #1 é o "front". Uma fatia estável (BLAST_V4_FP_PCT) recebe a variante
// de PREÇO CHEIO: copy sem desconto + botão direto pro checkout cheio (PPU). O
// resto segue o fluxo de desconto. A sequência 2–6 recupera TODOS igual. Coorte
// determinística por hash do e-mail → o mesmo lead cai sempre no mesmo grupo e
// dá pra reconstruir a atribuição. Categoria própria pra medir lado a lado.
const FP_CATEGORY = 'blast_recovery_v4_fp';
const FP_VARIANT_NUM = 7;                 // slot de asset da campanha de preço cheio (fora do laço 1..6)
const FP_PCT = Math.max(0, Math.min(100, parseInt(process.env.BLAST_V4_FP_PCT || '0', 10)));
// EN migrou pro PAGGINS (50% OFF). Antes apontava pro PerfectPay (go.centerpag.com/PPU38CQ848P).
// ES segue no PerfectPay via FP_CHECKOUT_ES.
const FP_CHECKOUT = process.env.BLAST_V4_FP_CHECKOUT || 'https://paggins.com/checkout/5fe0b9b8-98d9-4d76-94c6-44502419724c';
const FP_CHECKOUT_ES = process.env.BLAST_V4_FP_CHECKOUT_ES || 'https://go.centerpag.com/PPU38CQ848P';

// Fatia das rodadas do auto-driver que prioriza a SEQUÊNCIA (e-mails 2–6) em vez
// de puxar mais gente nova pro #1. Ver o comentário em autoDriveBlastsV4.
const FOLLOWUP_PCT = Math.max(0, Math.min(100,
    parseInt(process.env.BLAST_V4_FOLLOWUP_PCT || '60', 10)));
// hash estável (FNV-1a) → 0..99. Igual em envio e medição.
function fpCohort(email) {
    if (FP_PCT <= 0) return false;
    const e = String(email || '').trim().toLowerCase();
    let h = 0x811c9dc5;
    for (let i = 0; i < e.length; i++) { h ^= e.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return ((h >>> 0) % 100) < FP_PCT;
}

// ── A/B DE ASSUNTO (front #1) ────────────────────────────────────────────
// Mesma copy do #1, muda SÓ o assunto (a linha que decide a abertura). Coorte
// estável por hash com salt próprio (independente do A/B de preço). Categoria e
// slot próprios pra medir abertura/venda lado a lado. DESLIGADO por padrão
// (BLAST_V4_SUBJECT_B_PCT=0): enquanto for 0, o envio é idêntico ao atual —
// subjCohort() sempre retorna false e nenhum caminho novo é executado.
const SB_CATEGORY = 'blast_recovery_v4_sb';
const SB_VARIANT_NUM = 8;                 // slot de asset da variante de assunto (fora do laço 1..6)
const SB_PCT = Math.max(0, Math.min(100, parseInt(process.env.BLAST_V4_SUBJECT_B_PCT || '0', 10)));
const SUBJECTS_B = {
    en: { 1: 'That number left a trail — here’s what we found' },
    es: { 1: 'Ese número dejó rastro — mira lo que encontramos' },
};
// hash estável (FNV-1a) com salt 'subj:' pra não coincidir com a coorte do FP.
function subjCohort(email) {
    if (SB_PCT <= 0) return false;
    const e = 'subj:' + String(email || '').trim().toLowerCase();
    let h = 0x811c9dc5;
    for (let i = 0; i < e.length; i++) { h ^= e.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return ((h >>> 0) % 100) < SB_PCT;
}
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const COUPON_PAGE_EN = `${TRACKING_BASE}/ingles/remarketing/unlock/`;
const PREVIEW_KEY = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';

// Vazão. Cada e-mail custa ~4 chamadas no AC (resolve contato, inscreve, envia,
// solta), então subir concorrência sem freio derruba em 5xx. O teto vai até 10,
// mas o default segue 4 — quem sobe é a env, e o freio adaptativo do runBlast
// recua sozinho se o AC reclamar.
function clampConcurrency(v) {
    const n = parseInt(v, 10);
    return Math.min(Math.max(Number.isFinite(n) && n > 0 ? n : 4, 1), 10);
}
const BASE_DELAY_MS = (() => {
    const n = parseInt(process.env.BLAST_V4_DELAY_MS || '400', 10);
    return Number.isFinite(n) && n >= 100 && n <= 3000 ? n : 400;
})();

// Entregabilidade. O domínio queima de dois jeitos: (1) um punhado de contatos
// recebe e-mail demais — reclamação de spam derruba a caixa de entrada de TODA a
// base — e (2) insistimos em quem nunca abre. Dois freios no seletor de audiência:
//  - teto de frequência: pula quem já recebeu FREQ_CAP e-mails (qualquer campanha)
//    na janela FREQ_WINDOW_HOURS.
//  - supressão de morto: pula quem recebeu SUPPRESS_MIN+ e-mails rastreados da v4
//    em SUPPRESS_DAYS dias sem abrir nenhum.
// Zerar FREQ_CAP ou SUPPRESS_MIN desliga o freio correspondente.
const FREQ_CAP = (() => {
    const n = parseInt(process.env.BLAST_FREQ_CAP ?? '4', 10);
    return Number.isFinite(n) && n >= 0 ? n : 4;
})();
const FREQ_WINDOW_HOURS = (() => {
    const n = parseInt(process.env.BLAST_FREQ_WINDOW_HOURS || '24', 10);
    return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
})();
const SUPPRESS_MIN = (() => {
    const n = parseInt(process.env.BLAST_V4_SUPPRESS_MIN ?? '6', 10);
    return Number.isFinite(n) && n >= 0 ? n : 6;
})();
const SUPPRESS_DAYS = (() => {
    const n = parseInt(process.env.BLAST_V4_SUPPRESS_DAYS || '14', 10);
    return Number.isFinite(n) && n >= 1 && n <= 90 ? n : 14;
})();

const BLAST_ASSETS = {
    en: {},
    es: {},
};

function emptyStatus() {
    return {
        running: false, language: null, emailNum: null, total: 0, processed: 0,
        success: 0, failed: 0, invalid: 0, skipped: 0, softFailed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = { en: emptyStatus(), es: emptyStatus() };

async function parseAcResponse(r, action) {
    const txt = await r.text();
    if (!txt || !txt.trim()) {
        return { result_code: 0, result_message: `AC ${action} empty response (HTTP ${r.status})`, _empty: true };
    }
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

function getLanguageVariants(lang) {
    if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
    if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
    return [lang];
}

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

function buildRecoveryUrl(language, emailNum = 1) {
    // Variante de PREÇO CHEIO (front): manda direto pro checkout cheio (PPU),
    // com o e-mail no parâmetro pra atribuição/pré-preenchimento.
    if (emailNum === FP_VARIANT_NUM) {
        const cp = new URLSearchParams({
            email: '%EMAIL%',
            utm_source: `email_blast_v4_${language}`,
            utm_medium: 'email',
            utm_campaign: FP_CATEGORY,
            utm_content: 'blast_v4_front_fullprice',
            src: 'ac_blast_v4_fp',
        });
        if (AD_TOKEN) cp.set('utm_term', AD_TOKEN);
        return `${language === 'es' ? FP_CHECKOUT_ES : FP_CHECKOUT}?${cp.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
    }
    if ((emailNum === 3 || emailNum === 4 || emailNum === 5 || emailNum === 6) && language === 'en') {
        const cp = new URLSearchParams({
            email: '%EMAIL%',
            utm_source: `email_blast_v4_${language}`,
            utm_medium: 'email',
            utm_campaign: BLAST_CATEGORY,
            utm_content: `blast_v4_email${emailNum}`,
            src: 'ac_blast_v4',
        });
        if (AD_TOKEN) cp.set('utm_term', AD_TOKEN);
        return `${COUPON_PAGE_EN}?${cp.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
    }
    const pages = { 1: 'offer', 2: 'lastchance', 3: 'expired' };
    const page = pages[emailNum] || 'offer';
    const base = language === 'es'
        ? `${TRACKING_BASE}/espanhol/remarketing/${page}/`
        : `${TRACKING_BASE}/ingles/remarketing/${page}/`;
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: `email_blast_v4_${language}`,
        utm_medium: 'email',
        utm_campaign: BLAST_CATEGORY,
        utm_content: `blast_v4_email${emailNum}`,
        src: 'ac_blast_v4',
    });
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

// Rastreio próprio (o do AC não chega no nosso banco). O %EMAIL% é resolvido
// pelo AC no envio, então /t/click sabe QUEM clicou — é isso que alimenta a
// audiência de clickers e a atribuição.

function trackedHref(url, language, emailNum) {
    if (process.env.BLAST_V4_TRACKING === '0') return url;
    const qs = new URLSearchParams({
        e: '%EMAIL%', c: BLAST_CATEGORY, l: language, n: String(emailNum), url,
    });
    return `${TRACKING_BASE}/t/click?${qs.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

function openPixel(language, emailNum) {
    if (process.env.BLAST_V4_TRACKING === '0') return '';
    return `<img src="${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}" width="1" height="1" style="display:none;border:0;height:1px;width:1px;" alt="" />`;
}

const SUBJECTS = {
    en: {
        1: 'Your scan on that number is ready',
        2: '3 new patterns showed up since last time',
        3: 'Your updated report is $23 (was $47)',
        4: 'Still sitting on that number?',
        5: 'What most people see in the full report',
        6: 'We held the $23 price one more time',
        7: 'Your full report is ready to open',
    },
    es: {
        1: 'Tu escaneo de ese número está listo',
        2: 'Aparecieron 3 patrones nuevos',
        3: 'Tu reporte actualizado está a $9 (era $47)',
        4: '¿Sigues con ese número en la cabeza?',
        5: 'Lo que la mayoría ve en el reporte completo',
        6: 'Dejamos el precio de $9 una vez más',
        7: 'Tu informe completo está listo para abrir',
    },
};

const LIST_NAMES = {
    en: 'ZapSpy - Recovery Blast v4 EN',
    es: 'ZapSpy - Recovery Blast v4 ES',
};

function buildEmailHtml(language, emailNum = 1) {
    const ctaHref = trackedHref(buildRecoveryUrl(language, emailNum), language, emailNum);
    const copy = {
        en: {
            1: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `You searched a number on ZapSpy — the scan finished and your report is ready on your account.`,
                    `It picked up activity patterns tied to that number. We can't put the details in an email (privacy rules), so they're saved to your report instead.`,
                    `Tap below to see what the scan found. Backed by our satisfaction guarantee.`,
                ],
                cta: `See What We Found`,
                signoff: `— The ZapSpy.ai Team`,
            },
            2: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `Quick follow-up on the rescan: three new patterns showed up that weren't there on your first search.`,
                    `A lot of people who came back this week told us the second pass was the one that actually answered the question they had.`,
                    `Your updated report is still reserved. If you want it, it's one tap — we don't keep unclaimed scans forever.`,
                ],
                cta: `See The 3 New Patterns`,
                signoff: `Take care,<br>The ZapSpy.ai Team`,
            },
            3: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `Last note on the updated scan for the number you searched.`,
                    `We applied our lowest price to your account: <strong>23 dollars instead of 47</strong>. Nothing to type in — it's already linked.`,
                    `After this, the rescan gets archived with the rest of unclaimed reports. If you still want to see it, this is the window.`,
                ],
                cta: `Unlock For $23`,
                signoff: `— The ZapSpy.ai Team`,
            },
            4: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `You searched a number on ZapSpy and still haven't opened the full report.`,
                    `Most people who come back tell us the same thing: they wish they had opened it sooner. The scan is still saved to your account.`,
                    `One tap. Same guarantee.`,
                ],
                cta: `Open The Report`,
                signoff: `— The ZapSpy.ai Team`,
            },
            5: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `The full report shows activity patterns, linked signals and a timeline for the number you searched — the parts we can't put in an email.`,
                    `That's why the people who unlock it usually do it in one sitting.`,
                    `Your copy is still reserved at the lower price.`,
                ],
                cta: `See The Full Report`,
                signoff: `Take care,<br>The ZapSpy.ai Team`,
            },
            6: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `Last ping: we held <strong>23 dollars instead of 47</strong> on your account one more time.`,
                    `If you still want to see what the scan found on that number, this is the window. After this we archive unclaimed reports.`,
                    `Covered by the satisfaction guarantee either way.`,
                ],
                cta: `Unlock For $23`,
                signoff: `— The ZapSpy.ai Team`,
            },
            7: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `You searched a number on ZapSpy and your full report just finished — it's ready to open on your account right now.`,
                    `This is full access to everything the scan pulled: activity patterns, linked signals and the complete timeline for that number. Backed by our satisfaction guarantee.`,
                    `Your report is reserved for the next <strong>24 hours</strong>. Tap below to open it now — after that, access expires.`,
                ],
                cta: `Open Full Report`,
                signoff: `— The ZapSpy.ai Team`,
            },
        },
        es: {
            1: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Buscaste un número en ZapSpy — el escaneo terminó y tu reporte ya está listo en tu cuenta.`,
                    `Detectó patrones de actividad ligados a ese número. Por privacidad no podemos poner los detalles en el correo, así que quedaron guardados en tu reporte.`,
                    `Toca abajo para ver lo que encontró el escaneo. Con nuestra garantía de satisfacción.`,
                ],
                cta: `Ver Lo Que Encontramos`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
            2: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `Seguimiento rápido del re-escaneo: aparecieron tres patrones nuevos que no estaban en tu primera búsqueda.`,
                    `Varias personas que volvieron esta semana nos dijeron que la segunda pasada fue la que realmente respondió su pregunta.`,
                    `Tu reporte actualizado sigue reservado. Si lo quieres, es un toque — no guardamos escaneos sin reclamar para siempre.`,
                ],
                cta: `Ver Los 3 Patrones Nuevos`,
                signoff: `Cuídate,<br>El equipo de ZapSpy.ai`,
            },
            3: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Último aviso sobre el escaneo actualizado del número que buscaste.`,
                    `Dejamos el precio más bajo ya aplicado a tu cuenta: <strong>9 dólares en vez de 47</strong>. No tienes que ingresar nada.`,
                    `Después de esto, el re-escaneo se archiva con el resto de reportes sin reclamar. Si aún quieres verlo, esta es la ventana.`,
                ],
                cta: `Desbloquear Por $9`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
            4: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Buscaste un número en ZapSpy y todavía no abriste el reporte completo.`,
                    `La mayoría de quienes vuelven nos dicen lo mismo: ojalá lo hubieran abierto antes. El escaneo sigue guardado en tu cuenta.`,
                    `Un toque. Misma garantía.`,
                ],
                cta: `Abrir El Reporte`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
            5: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `El reporte completo muestra patrones de actividad, señales vinculadas y una línea de tiempo del número que buscaste — lo que no podemos poner en un correo.`,
                    `Por eso quienes lo desbloquean suelen hacerlo de una vez.`,
                    `Tu copia sigue reservada al precio más bajo.`,
                ],
                cta: `Ver El Reporte Completo`,
                signoff: `Cuídate,<br>El equipo de ZapSpy.ai`,
            },
            6: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Último aviso: dejamos <strong>9 dólares en vez de 47</strong> en tu cuenta una vez más.`,
                    `Si aún quieres ver lo que encontró el escaneo, esta es la ventana. Después archivamos los reportes sin reclamar.`,
                    `Cubierto por la garantía de satisfacción.`,
                ],
                cta: `Desbloquear Por $9`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
            7: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Buscaste un número en ZapSpy y tu informe completo acaba de terminar — ya está listo para abrir en tu cuenta.`,
                    `Esto es acceso completo a todo lo que encontró el escaneo: patrones de actividad, señales vinculadas y la línea de tiempo completa de ese número. Con nuestra garantía de satisfacción.`,
                    `Tu informe está reservado por las próximas <strong>24 horas</strong>. Toca abajo para abrirlo ahora — después de eso, el acceso expira.`,
                ],
                cta: `Abrir Informe Completo`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
        },
    };

    const t = (copy[language] || copy.en)[emailNum] || copy.en[1];
    // Bônus de créditos da cauda (recovery_v4): injeta uma linha extra nos
    // e-mails 4-6 quando ligado. A MESMA fonte (recovery-front-bonus) decide o
    // valor, então o que o e-mail promete é exatamente o que o postback credita.
    let paras = t.paragraphs;
    try {
        const rb = require('../services/recovery-front-bonus');
        const n = rb.bonusForEmail(emailNum);
        if (n > 0) {
            const lang = (language === 'es') ? 'es' : 'en';
            const nFmt = n.toLocaleString(lang === 'es' ? 'es-ES' : 'en-US');
            const BONUS_LINE = {
                en: `🎁 <strong>Plus ${nFmt} free credits</strong> added to your account when you unlock now — enough to run deeper checks on that number (reveal more activity, linked profiles and photos) at no extra cost. They're yours the moment you open your report.`,
                es: `🎁 <strong>Además ${nFmt} créditos gratis</strong> en tu cuenta al desbloquear ahora — suficientes para análisis más profundos de ese número (más actividad, perfiles vinculados y fotos) sin costo extra. Son tuyos en cuanto abras tu reporte.`,
            };
            // Insere antes do último parágrafo (fecho/garantia), no corpo da copy.
            paras = [...t.paragraphs.slice(0, -1), BONUS_LINE[lang], t.paragraphs[t.paragraphs.length - 1]];
        }
    } catch (_e) { /* fail-open: sem bônus, copy normal */ }
    const paragraphsHtml = paras.map(s => `<p>${s}</p>`).join('\n');
    const supportEmail = 'suportwhatsdetect@gmail.com';
    const helpLabel = language === 'en' ? 'Need Help?' : '¿Necesitas ayuda?';
    const helpText = language === 'en'
        ? `If you have any questions or need assistance, please don't hesitate to contact us:`
        : `Si tienes alguna pregunta o necesitas ayuda, no dudes en contactarnos:`;
    const unsubLabel = language === 'en' ? 'Unsubscribe' : 'Cancelar suscripción';
    const privacyLabel = language === 'en' ? 'Privacy Policy' : 'Política de privacidad';
    const address = 'ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR';

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f4f4f4; font-family:Arial, Helvetica, sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;">
<tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff; border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px; color:#333333; font-size:15px; line-height:1.6;">
<p>${t.greeting}</p>
${paragraphsHtml}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background-color:#1a56db; border-radius:4px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block; padding:14px 30px; color:#ffffff; text-decoration:none; font-size:14px; font-weight:bold; letter-spacing:0.5px;">${t.cta}</a>
</td></tr>
</table>
<p>${t.signoff}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none; border-top:1px solid #eeeeee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px; color:#333333; font-size:13px; line-height:1.5;">
<p><strong>${helpLabel}</strong></p>
<p>${helpText} <a href="mailto:${supportEmail}" style="color:#1a56db;">${supportEmail}</a></p>
</td></tr>
<tr><td style="padding:20px 40px 30px 40px; color:#999999; font-size:11px; line-height:1.4; text-align:center;">
<p>${address}</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999999;">${unsubLabel}</a> | <a href="https://zapspy.ai/privacy" style="color:#999999;">${privacyLabel}</a></p>
</td></tr>
</table>
</td></tr>
</table>
${openPixel(language, emailNum)}
</body>
</html>`;
}

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_v4 (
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
    const r = await pool.queryRetry(`SELECT language, email_num, list_id, message_id, campaign_id FROM blast_assets_v4`);
    for (const l of LANGS) BLAST_ASSETS[l] = {};
    for (const row of r.rows) {
        if (!BLAST_ASSETS[row.language]) BLAST_ASSETS[row.language] = {};
        BLAST_ASSETS[row.language][row.email_num] = {
            listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id,
        };
    }
}

async function createAssetsForEmail(language, emailNum) {
    await ensureAssetsTable();
    const existing = await pool.queryRetry(
        `SELECT list_id, message_id, campaign_id FROM blast_assets_v4 WHERE language=$1 AND email_num=$2`,
        [language, emailNum]
    );
    if (existing.rows[0]?.campaign_id) {
        BLAST_ASSETS[language][emailNum] = {
            listId: existing.rows[0].list_id,
            messageId: existing.rows[0].message_id,
            campaignId: existing.rows[0].campaign_id,
        };
        return BLAST_ASSETS[language][emailNum];
    }

    const listRow = await pool.queryRetry(
        `SELECT list_id FROM blast_assets_v4 WHERE language=$1 AND list_id IS NOT NULL ORDER BY email_num LIMIT 1`,
        [language]
    );
    let listId = listRow.rows[0]?.list_id || existing.rows[0]?.list_id || null;
    if (!listId) {
        const senderInfo = language === 'en'
            ? { url: 'https://xaimonitor.com', reminder: 'You signed up for ZapSpy phone-number monitoring.' }
            : { url: 'https://zapspy.ai', reminder: 'Te registraste en el servicio de monitoreo ZapSpy.ai.' };
        const created = await acService.apiRequest('POST', 'lists', {
            list: {
                name: LIST_NAMES[language],
                stringid: LIST_NAMES[language].toLowerCase().replace(/[^a-z0-9]/g, '-'),
                sender_url: senderInfo.url,
                sender_reminder: senderInfo.reminder,
            },
        });
        listId = created?.list?.id ? parseInt(created.list.id, 10) : null;
        if (!listId) throw new Error(`Failed to create AC list: ${JSON.stringify(created).slice(0, 200)}`);
    }

    // Variante de assunto (slot 8): corpo/tracking IDÊNTICOS ao #1 — só o assunto muda.
    const html = buildEmailHtml(language, emailNum === SB_VARIANT_NUM ? 1 : emailNum);
    const subject = emailNum === SB_VARIANT_NUM
        ? (SUBJECTS_B[language] || SUBJECTS_B.en)[1]
        : SUBJECTS[language][emailNum];
    const msgPayload = {
        format: 'html', subject,
        fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
        priority: '0', charset: 'utf-8', encoding: 'quoted-printable', html, textcopy: '',
    };
    msgPayload[`p[${listId}]`] = String(listId);
    const mr = await acApiV1Post('message_add', msgPayload);
    if (!mr || mr.result_code === 0 || !mr.id) {
        throw new Error(`message_add failed: ${mr?.result_message || JSON.stringify(mr).slice(0, 200)}`);
    }
    const messageId = parseInt(mr.id, 10);

    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const cpPayload = {
        type: 'single', name: `Recovery Blast v4 ${language.toUpperCase()} #${emailNum}`, sdate,
        status: '0', public: '1', tracklinks: 'all', tracklinksanalytics: '0',
        trackreads: '1', trackreadsanalytics: '0', htmlunsub: '1', textunsub: '1',
    };
    cpPayload[`p[${listId}]`] = String(listId);
    cpPayload[`m[${messageId}]`] = '100';
    const cr = await acApiV1Post('campaign_create', cpPayload);
    if (!cr || cr.result_code === 0 || !cr.id) {
        throw new Error(`campaign_create failed: ${cr?.result_message || JSON.stringify(cr).slice(0, 200)}`);
    }
    const campaignId = parseInt(cr.id, 10);

    await pool.queryRetry(`
        INSERT INTO blast_assets_v4 (language, email_num, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (language, email_num) DO UPDATE
        SET list_id=$3, message_id=$4, campaign_id=$5, updated_at=NOW()
    `, [language, emailNum, listId, messageId, campaignId]);

    BLAST_ASSETS[language][emailNum] = { listId, messageId, campaignId };
    console.log(`✓ blast_assets_v4 ${language}#${emailNum}: list=${listId} msg=${messageId} camp=${campaignId}`);
    return BLAST_ASSETS[language][emailNum];
}

const DRIP_GAP_HOURS = {
    2: parseInt(process.env.BLAST_V4_DRIP_GAP_2 || '8', 10),
    3: parseInt(process.env.BLAST_V4_DRIP_GAP_3 || '16', 10),
    4: parseInt(process.env.BLAST_V4_DRIP_GAP_4 || '24', 10),
    5: parseInt(process.env.BLAST_V4_DRIP_GAP_5 || '36', 10),
    6: parseInt(process.env.BLAST_V4_DRIP_GAP_6 || '48', 10),
};

// `soAbridores` restringe o follow-up a quem abriu algum e-mail nosso. O piloto
// automático liga isso; o disparo manual não, pra continuar dando pra alcançar
// a fila inteira quando alguém quiser. Ver o comentário em openJoin.
// Os endereços que devolvemos pra base em 1º/set não eram descadastro de
// verdade (era a nossa própria faxina do AC bloqueando quem recebia), mas são
// leads antigos que já viram a oferta muitas vezes: medido no blast frio,
// 0,021% de conversão contra 0,108% do resto — 5x pior, ocupando 66% do envio.
// Continuam elegíveis; só vão pro fim da fila. A tabela é garantida vazia se não
// existir pra consulta nunca quebrar por causa disto.
let devolvidosProntos = false;
async function ensureDevolvidos() {
    if (devolvidosProntos) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_suppressions_devolvidos (
        email TEXT PRIMARY KEY
    )`).catch(() => {});
    devolvidosProntos = true;
}

async function getBlastAudience(language, emailNum, limit = null, { soAbridores = false } = {}) {
    await ensureDevolvidos();
    const cap = Math.max(parseInt(limit || '20000', 10), 1);
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const catIdx = variants.length + 1;
    const langIdx = variants.length + 2;
    const numIdx = variants.length + 3;
    const fpCatIdx = variants.length + 4; // categoria da variante preço cheio (só existe no #1)
    const sbCatIdx = variants.length + 5; // categoria da variante de assunto (só existe no #1)
    const params = [...variants, BLAST_CATEGORY, language, emailNum, FP_CATEGORY, SB_CATEGORY];

    const dripGap = DRIP_GAP_HOURS[emailNum] || 0;
    const prevJoin = emailNum > 1 ? `JOIN prev p ON p.email = l.email` : '';
    // O #1 pode ter saído como controle (desconto) OU preço cheio: a sequência
    // considera as duas categorias pra recuperar TODOS.
    const prevCte = emailNum > 1 ? `,
        prev AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE category IN ($${catIdx}, $${fpCatIdx}, $${sbCatIdx}) AND language = $${langIdx} AND email_num = ${emailNum - 1} AND status = 'sent'
              AND sent_at <= NOW() - INTERVAL '${dripGap} hours'
            GROUP BY 1
        )` : '';

    // Freios de entregabilidade (configuráveis, ver topo do arquivo).
    const freqCte = FREQ_CAP > 0 ? `,
        freqcap AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE status = 'sent' AND sent_at > NOW() - INTERVAL '${FREQ_WINDOW_HOURS} hours'
            GROUP BY 1
            HAVING COUNT(*) >= ${FREQ_CAP}
        )` : '';
    const freqJoin = FREQ_CAP > 0 ? `LEFT JOIN freqcap fc ON fc.email = l.email` : '';
    const freqWhere = FREQ_CAP > 0 ? `AND fc.email IS NULL` : '';

    // Quem abriu algum e-mail nosso na janela. Serve pra DOIS usos — cortar peso
    // morto e ordenar o follow-up —, então fica definido uma vez só, pra não
    // varrer as tabelas de rastreio duas vezes no mesmo tick.
    const precisaOpens = SUPPRESS_MIN > 0 || emailNum > 1;
    const opensCte = precisaOpens ? `,
        v4opens AS (
            SELECT DISTINCT LOWER(t.email) AS email
            FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            WHERE e.event_type = 'open' AND e.created_at > NOW() - INTERVAL '${SUPPRESS_DAYS} days'
        )` : '';

    const suppCte = SUPPRESS_MIN > 0 ? `,
        v4hits AS (
            SELECT LOWER(email) AS email, COUNT(*) AS n
            FROM email_dispatch_log
            WHERE category = $${catIdx} AND status = 'sent' AND sent_at > NOW() - INTERVAL '${SUPPRESS_DAYS} days'
            GROUP BY 1
        ), deadweight AS (
            SELECT v.email FROM v4hits v
            LEFT JOIN v4opens o ON o.email = v.email
            WHERE v.n >= ${SUPPRESS_MIN} AND o.email IS NULL
        )` : '';
    const suppJoin = SUPPRESS_MIN > 0 ? `LEFT JOIN deadweight dw ON dw.email = l.email` : '';
    const suppWhere = SUPPRESS_MIN > 0 ? `AND dw.email IS NULL` : '';

    // O follow-up vale MUITO mais pra quem abriu o e-mail anterior: medido no #2,
    // 0,135% de conversão contra 0,010% de quem não abriu — 13x de diferença, e
    // 81% do volume estava indo pro lado errado (9.801 envios, 1 venda). Aqui a
    // fila é ordenada por isso. Não excluímos o não-abridor de propósito: o pixel
    // não enxerga quem bloqueia imagem, e como o estoque do #1 é grande ele
    // raramente chega a ser alcançado de qualquer forma.
    // Só ordenar não bastaria: a fila do #2 tem 16.120 pessoas e apenas 1.692
    // abriram, então depois de servir os abridores o lote voltaria a cair no
    // não-abridor. Por isso o piloto automático corta a fila nos abridores
    // (soAbridores) e volta a puxar lead novo pro #1, que rende 15x mais.
    const openJoin = emailNum > 1
        ? `${soAbridores ? 'JOIN' : 'LEFT JOIN'} v4opens op ON op.email = l.email`
        : '';
    const openOrder = emailNum > 1 && !soAbridores ? `BOOL_OR(op.email IS NOT NULL) DESC,` : '';

    // Devolvido por último — ver ensureDevolvidos.
    const devJoin = `LEFT JOIN resend_suppressions_devolvidos dv ON dv.email = l.email`;
    const devOrder = `BOOL_OR(dv.email IS NOT NULL) ASC,`;

    // Anti-join + LIMIT — sem UNION da tabela de transações e sem agrupar
    // 100k+ leads 6 vezes por tick (isso estourava statement_timeout=20s e
    // atrasava postback de venda).
    const sql = `
        WITH buyers AS (
            SELECT DISTINCT LOWER(email) AS email
            FROM transactions
            WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE category IN ($${catIdx}, $${fpCatIdx}, $${sbCatIdx}) AND language = $${langIdx} AND email_num = $${numIdx}
              AND status IN ${TERMINAL_STATUSES}
            GROUP BY 1
        )${prevCte}${freqCte}${opensCte}${suppCte}
        SELECT l.email, MAX(l.name) AS name, MAX(l.phone) AS phone
        FROM (
            SELECT LOWER(le.email) AS email, le.name, le.whatsapp AS phone, le.created_at
            FROM leads le
            WHERE le.email IS NOT NULL AND le.email <> ''
              AND le.funnel_language IN (${placeholders})
        ) l
        LEFT JOIN buyers b ON b.email = l.email
        LEFT JOIN already a ON a.email = l.email
        ${prevJoin}
        ${freqJoin}
        ${suppJoin}
        ${openJoin}
        ${devJoin}
        WHERE b.email IS NULL AND a.email IS NULL ${freqWhere} ${suppWhere}
          AND ${blastGuard.hygieneClause('l.email')}
        GROUP BY l.email
        ORDER BY ${openOrder} ${devOrder} MAX(l.created_at) DESC NULLS LAST
        LIMIT ${cap}
    `;
    const r = await pool.queryRetry(sql, params);
    return r.rows;
}

router.post('/api/admin/dispatch/blast4/create-assets', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : null;
        const langs = language ? [language] : LANGS;
        const force = !!req.body?.force;
        const results = [];
        for (const lang of langs) {
            const maxN = MAX_EMAIL[lang] || 3;
            for (let n = 1; n <= maxN; n++) {
                if (force) {
                    await pool.queryRetry(`DELETE FROM blast_assets_v4 WHERE language=$1 AND email_num=$2`, [lang, n]).catch(() => {});
                    if (BLAST_ASSETS[lang]) BLAST_ASSETS[lang][n] = null;
                }
                const out = await createAssetsForEmail(lang, n);
                results.push({ language: lang, emailNum: n, ...out });
            }
        }
        res.json({ success: true, results });
    } catch (error) {
        console.error('blast4/create-assets error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast4/assets', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        res.json({ success: true, assets: BLAST_ASSETS });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/api/admin/dispatch/blast4/preview/:language', authenticateToken, (req, res) => {
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), FP_VARIANT_NUM);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

router.get('/api/admin/dispatch/blast4/preview-public/:language', (req, res) => {
    if (req.query.key !== PREVIEW_KEY) return res.status(403).send('Forbidden');
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), FP_VARIANT_NUM);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

// Resultado do A/B de PREÇO CHEIO no front (#1). Compara o grupo controle
// (desconto → blast_recovery_v4) com o grupo preço cheio (blast_recovery_v4_fp),
// só a partir do 1º envio fp (janela concorrente e justa). Atribui compra
// aprovada até 7d após o envio do #1. A métrica que decide é receita/1k enviados.
router.get('/api/admin/dispatch/blast4/ab-fullprice', authenticateToken, async (_req, res) => {
    const APPROVED = `lower(status) IN ('approved','paid','completed')`;
    const TX_VAL = `coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;
    try {
        const q = await pool.queryRetry(`
            WITH launch AS (
                SELECT min(sent_at) AS since FROM email_dispatch_log
                WHERE category = '${FP_CATEGORY}' AND status = 'sent'
            ), s AS (
                SELECT d.category, lower(d.email) AS email, min(d.sent_at) AS t
                FROM email_dispatch_log d, launch
                WHERE d.email_num = 1 AND d.status = 'sent'
                  AND d.category IN ('${BLAST_CATEGORY}', '${FP_CATEGORY}')
                  AND d.sent_at >= COALESCE(launch.since, now())
                GROUP BY d.category, lower(d.email)
            ), c AS (
                SELECT s.category, s.email,
                    (SELECT coalesce(sum(${TX_VAL}),0) FROM transactions tx
                       WHERE lower(tx.email)=s.email AND ${APPROVED}
                         AND tx.created_at BETWEEN s.t AND s.t + interval '7 days') AS val,
                    EXISTS (SELECT 1 FROM transactions tx
                       WHERE lower(tx.email)=s.email AND ${APPROVED}
                         AND tx.created_at BETWEEN s.t AND s.t + interval '7 days') AS bought
                FROM s
            )
            SELECT category,
                   count(*)::int AS sent,
                   count(*) FILTER (WHERE bought)::int AS buyers,
                   round(coalesce(sum(val),0),2)::float AS revenue
            FROM c GROUP BY category`);
        const since = await pool.queryRetry(
            `SELECT min(sent_at) AS since FROM email_dispatch_log WHERE category='${FP_CATEGORY}' AND status='sent'`
        ).then(r => r.rows[0]?.since || null).catch(() => null);

        const byCat = {};
        for (const r of q.rows) byCat[r.category] = r;
        const shape = (cat, label) => {
            const r = byCat[cat] || { sent: 0, buyers: 0, revenue: 0 };
            const conv = r.sent ? (100 * r.buyers / r.sent) : 0;
            const revPer1k = r.sent ? (1000 * r.revenue / r.sent) : 0;
            return { label, category: cat, sent: r.sent, buyers: r.buyers, revenue: r.revenue, conv_pct: +conv.toFixed(2), rev_per_1k: +revPer1k.toFixed(2) };
        };
        const control = shape(BLAST_CATEGORY, 'Desconto (controle)');
        const fullprice = shape(FP_CATEGORY, 'Preço cheio');
        let winner = null;
        if (control.sent >= 200 && fullprice.sent >= 200) {
            winner = fullprice.rev_per_1k > control.rev_per_1k ? 'fullprice' : 'control';
        }
        res.json({ success: true, active_pct: FP_PCT, since, control, fullprice, winner });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Resultado do A/B de ASSUNTO no front (#1). Mesma copy, só o assunto muda —
// então a métrica que decide é TAXA DE ABERTURA (o assunto é o que faz abrir).
// Também mostra conversão/receita em 7d, pra garantir que um assunto mais aberto
// não venda menos. Janela concorrente a partir do 1º envio da variante B.
router.get('/api/admin/dispatch/blast4/ab-subject', authenticateToken, async (_req, res) => {
    const APPROVED = `lower(status) IN ('approved','paid','completed')`;
    const TX_VAL = `coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;
    try {
        const q = await pool.queryRetry(`
            WITH launch AS (
                SELECT min(sent_at) AS since FROM email_dispatch_log
                WHERE category = '${SB_CATEGORY}' AND status = 'sent'
            ), s AS (
                SELECT d.category, lower(d.email) AS email, min(d.sent_at) AS t
                FROM email_dispatch_log d, launch
                WHERE d.email_num = 1 AND d.status = 'sent'
                  AND d.category IN ('${BLAST_CATEGORY}', '${SB_CATEGORY}')
                  AND d.sent_at >= COALESCE(launch.since, now())
                GROUP BY d.category, lower(d.email)
            ), openers AS (
                SELECT DISTINCT lower(t.email) AS email
                FROM email_tracking t
                JOIN email_tracking_events e ON e.track_id = t.track_id
                WHERE e.event_type = 'open' AND t.email_num = 1
                  AND t.category IN ('${BLAST_CATEGORY}', '${SB_CATEGORY}')
            ), c AS (
                SELECT s.category, s.email,
                    EXISTS (SELECT 1 FROM openers o WHERE o.email = s.email) AS opened,
                    (SELECT coalesce(sum(${TX_VAL}),0) FROM transactions tx
                       WHERE lower(tx.email)=s.email AND ${APPROVED}
                         AND tx.created_at BETWEEN s.t AND s.t + interval '7 days') AS val,
                    EXISTS (SELECT 1 FROM transactions tx
                       WHERE lower(tx.email)=s.email AND ${APPROVED}
                         AND tx.created_at BETWEEN s.t AND s.t + interval '7 days') AS bought
                FROM s
            )
            SELECT category,
                   count(*)::int AS sent,
                   count(*) FILTER (WHERE opened)::int AS opens,
                   count(*) FILTER (WHERE bought)::int AS buyers,
                   round(coalesce(sum(val),0),2)::float AS revenue
            FROM c GROUP BY category`);
        const since = await pool.queryRetry(
            `SELECT min(sent_at) AS since FROM email_dispatch_log WHERE category='${SB_CATEGORY}' AND status='sent'`
        ).then(r => r.rows[0]?.since || null).catch(() => null);

        const byCat = {};
        for (const r of q.rows) byCat[r.category] = r;
        const shape = (cat, label) => {
            const r = byCat[cat] || { sent: 0, opens: 0, buyers: 0, revenue: 0 };
            const openPct = r.sent ? (100 * r.opens / r.sent) : 0;
            const conv = r.sent ? (100 * r.buyers / r.sent) : 0;
            const revPer1k = r.sent ? (1000 * r.revenue / r.sent) : 0;
            return { label, category: cat, sent: r.sent, opens: r.opens, open_pct: +openPct.toFixed(2),
                buyers: r.buyers, revenue: r.revenue, conv_pct: +conv.toFixed(2), rev_per_1k: +revPer1k.toFixed(2) };
        };
        const control = shape(BLAST_CATEGORY, 'Assunto A (controle)');
        const variantB = shape(SB_CATEGORY, 'Assunto B');
        let winner = null;
        if (control.sent >= 200 && variantB.sent >= 200) {
            winner = variantB.open_pct > control.open_pct ? 'B' : 'A';
        }
        res.json({ success: true, active_pct: SB_PCT, since, control, variantB, winner,
            subjects: { A: SUBJECTS.en[1], B: SUBJECTS_B.en[1] } });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/dispatch/blast4/test', authenticateToken, async (req, res) => {
    try {
        const { email, language = 'en', emailNum = 1 } = req.body || {};
        if (!email) return res.status(400).json({ error: 'email required' });
        const lang = LANGS.includes(language) ? language : 'en';
        const n = Math.min(Math.max(parseInt(emailNum, 10) || 1, 1), 6);
        await loadAssetsFromDb();
        if (!BLAST_ASSETS[lang]?.[n]?.campaignId) await createAssetsForEmail(lang, n);
        const asset = BLAST_ASSETS[lang][n];
        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed (limite AC ou 5xx)');
        if (asset.listId) await acService.subscribeToList(contactId, asset.listId);
        const sendRes = await acApiV1Get('campaign_send', {
            email, campaignid: asset.campaignId, messageid: 0, type: 'mime', action: 'send',
        });
        await acService.releaseAfterSend(contactId, asset.listId, email);
        if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
        res.json({ success: true, email, language: lang, emailNum: n });
    } catch (error) {
        console.error('blast4/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast4/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.query.language) ? req.query.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), 6);
        const rows = await getBlastAudience(language, emailNum, null);
        res.json({ success: true, language, emailNum, audience: rows.length });
    } catch (e) {
        console.error('blast4/audience-count error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

function decorateStatus(s) {
    const elapsedMs = s.startedAt ? (Date.now() - new Date(s.startedAt).getTime()) : 0;
    const ratePerMin = elapsedMs > 0 ? Math.round((s.processed / elapsedMs) * 60000) : 0;
    const remaining = Math.max(0, (s.total || 0) - (s.processed || 0));
    const etaSec = ratePerMin > 0 ? Math.round((remaining / ratePerMin) * 60) : null;
    return { ...s, rate_per_min: ratePerMin, eta_seconds: etaSec, remaining };
}

router.get('/api/admin/dispatch/blast4/status', authenticateToken, (_req, res) => {
    res.json({ success: true, status: { en: decorateStatus(blastStatus.en), es: decorateStatus(blastStatus.es) } });
});

router.post('/api/admin/dispatch/blast4/start', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.body?.emailNum || '1', 10), 1), 6);
        const { dryRun = false, limit = null } = req.body || {};
        const concurrency = clampConcurrency(req.body?.concurrency);
        if (blastStatus[language].running) {
            return res.status(409).json({ error: `Blast v4 for ${language} already running`, status: blastStatus[language] });
        }
        await loadAssetsFromDb();
        if (!BLAST_ASSETS[language]?.[emailNum]?.campaignId && !dryRun) {
            await createAssetsForEmail(language, emailNum);
        }
        const audience = await getBlastAudience(language, emailNum, limit);
        if (audience.length === 0) return res.json({ success: true, message: 'No leads to send', audience: 0 });
        const batchId = `blast_v4_email${emailNum}_${Date.now()}_${language}`;
        blastStatus[language] = {
            ...emptyStatus(), running: true, language, emailNum,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        res.json({ success: true, started: true, language, emailNum, audience: audience.length, batchId, dryRun, concurrency });
        runBlast(language, audience, emailNum, batchId, dryRun, concurrency).catch((err) => {
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
            console.error('[blast-v4] runBlast error:', err.message);
        });
    } catch (error) {
        console.error('blast4/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast4/stop', authenticateToken, (req, res) => {
    const lang = req.body?.language;
    const langs = lang ? [lang] : LANGS;
    const out = {};
    for (const l of langs) {
        if (!blastStatus[l]?.running) { out[l] = 'not running'; continue; }
        blastStatus[l].running = false;
        blastStatus[l].finishedAt = new Date().toISOString();
        blastStatus[l].errors.push('manual_stop');
        out[l] = 'stop requested';
    }
    res.json({ success: true, result: out });
});

async function runBlast(language, audience, emailNum, batchId, dryRun, concurrency = 4) {
    console.log(`[blast-v4] start lang=${language} emailNum=${emailNum} audience=${audience.length} dryRun=${dryRun} concurrency=${concurrency} delay=${BASE_DELAY_MS}ms`);
    const status = blastStatus[language];
    if (!dryRun && blastGuard.idiomaPausado(language, 'blast_recovery_v4')) {
        status.errors.push(`idioma ${language} pausado (email_paused_languages)`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }
    let i = 0;

    // Freio adaptativo: acelerar é seguro só enquanto o AC não reclama. Cada
    // falha de infra (5xx/limite) dobra a pausa; sequência boa devolve o ritmo.
    let delayMs = BASE_DELAY_MS;
    let okStreak = 0;
    const slowDown = () => {
        delayMs = Math.min(delayMs * 2, 4000);
        okStreak = 0;
        status.delay_ms = delayMs;
    };
    const speedUp = () => {
        if (++okStreak >= 25 && delayMs > BASE_DELAY_MS) {
            delayMs = Math.max(BASE_DELAY_MS, Math.round(delayMs / 2));
            okStreak = 0;
            status.delay_ms = delayMs;
        }
    };
    status.delay_ms = delayMs;

    const asset = BLAST_ASSETS[language]?.[emailNum] || {};
    const campaignId = asset.campaignId || asset.campaign_id;
    const listId = asset.listId || asset.list_id;
    if (!campaignId && !dryRun) {
        status.errors.push(`No campaign_id for ${language}/email${emailNum}. Run create-assets first.`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }

    // A/B preço cheio: só no e-mail #1. Garante a campanha da variante (slot 7).
    const abActive = emailNum === 1 && FP_PCT > 0;
    let fpCampaignId = null;
    if (abActive && !dryRun) {
        try {
            let fpAsset = BLAST_ASSETS[language]?.[FP_VARIANT_NUM] || {};
            if (!(fpAsset.campaignId || fpAsset.campaign_id)) {
                await createAssetsForEmail(language, FP_VARIANT_NUM);
                await loadAssetsFromDb();
                fpAsset = BLAST_ASSETS[language]?.[FP_VARIANT_NUM] || {};
            }
            fpCampaignId = fpAsset.campaignId || fpAsset.campaign_id || null;
        } catch (e) {
            console.error(`[blast-v4] fp asset ${language} falhou (cai tudo no controle): ${e.message}`);
        }
    }

    // A/B de assunto: só no #1 e só em idiomas com assunto-B definido (en/es),
    // pra nunca mandar assunto inglês pra pt/fr/it. Garante a campanha da
    // variante (slot 8, corpo do #1 + assunto B).
    const sbActive = emailNum === 1 && SB_PCT > 0 && !!SUBJECTS_B[language];
    let sbCampaignId = null;
    if (sbActive && !dryRun) {
        try {
            let sbAsset = BLAST_ASSETS[language]?.[SB_VARIANT_NUM] || {};
            if (!(sbAsset.campaignId || sbAsset.campaign_id)) {
                await createAssetsForEmail(language, SB_VARIANT_NUM);
                await loadAssetsFromDb();
                sbAsset = BLAST_ASSETS[language]?.[SB_VARIANT_NUM] || {};
            }
            sbCampaignId = sbAsset.campaignId || sbAsset.campaign_id || null;
        } catch (e) {
            console.error(`[blast-v4] subject-B asset ${language} falhou (cai tudo no controle): ${e.message}`);
        }
    }

    async function syncWithRetry(lead, tries = 4) {
        for (let attempt = 1; attempt <= tries; attempt++) {
            const id = await acService.syncContact(lead.email, lead.name, lead.phone);
            if (id) return id;
            if (attempt < tries) await new Promise(r => setTimeout(r, 1200 * attempt));
        }
        return null;
    }

    async function resolveContactId(lead) {
        try {
            const c = await acService.findContactByEmail(lead.email);
            if (c && c.id) return c.id;
        } catch (_) { /* fall through */ }
        return await syncWithRetry(lead);
    }

    async function worker() {
        while (status.running && i < audience.length) {
            const idx = i++;
            const lead = audience[idx];
            // Coorte do A/B de preço cheio (estável por e-mail). Só no #1 e só se a
            // campanha fp existir; senão cai tudo no controle (desconto).
            const isFp = abActive && !!fpCampaignId && fpCohort(lead.email);
            // assunto-B só se NÃO caiu no FP (evita sobrepor os dois experimentos no mesmo lead)
            const isSb = !isFp && sbActive && !!sbCampaignId && subjCohort(lead.email);
            const cat = isFp ? FP_CATEGORY : (isSb ? SB_CATEGORY : BLAST_CATEGORY);
            const sendCampaignId = isFp ? fpCampaignId : (isSb ? sbCampaignId : campaignId);
            const variantNum = isFp ? FP_VARIANT_NUM : (isSb ? SB_VARIANT_NUM : emailNum);
            try {
                if (dryRun) {
                    await new Promise(r => setTimeout(r, 50));
                } else {
                    if (!isValidEmailFormat(lead.email)) {
                        status.failed++;
                        status.invalid = (status.invalid || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: invalid format (removed)`);
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${cat}', $2, $4, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId, emailNum]).catch(() => {});
                        continue;
                    }

                    const contactId = await resolveContactId(lead);
                    if (!contactId) {
                        status.failed++;
                        status.softFailed = (status.softFailed || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: AC sync 5xx (left in audience)`);
                        slowDown();
                        await new Promise(r => setTimeout(r, delayMs));
                        continue;
                    }

                    if (listId) {
                        let subOk = false;
                        for (let a = 1; a <= 4 && !subOk; a++) {
                            subOk = await acService.subscribeToList(contactId, listId);
                            if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1200 * a));
                        }
                        if (!subOk) {
                            status.failed++;
                            status.softFailed = (status.softFailed || 0) + 1;
                            if (status.errors.length < 50) status.errors.push(`${lead.email}: AC subscribe 5xx (left in audience)`);
                            slowDown();
                            await new Promise(r => setTimeout(r, delayMs));
                            continue;
                        }
                    }

                    const sendRes = await acApiV1Get('campaign_send', {
                        email: lead.email,
                        campaignid: sendCampaignId,
                        messageid: 0,
                        type: 'mime',
                        action: 'send',
                    });
                    if (sendRes.result_code !== 1) {
                        const sesMailer = require('../services/ses-mailer');
                        if (sesMailer.isConfigured()) {
                            // variante de assunto: corpo do #1, assunto B
                            const html = buildEmailHtml(language, variantNum === SB_VARIANT_NUM ? 1 : variantNum);
                            const subj = variantNum === SB_VARIANT_NUM
                                ? (SUBJECTS_B[language] || SUBJECTS_B.en)[1]
                                : (SUBJECTS[language] || SUBJECTS.en)[variantNum];
                            const ses = await sesMailer.sendSesEmail({
                                to: lead.email,
                                subject: subj,
                                html,
                                name: lead.name,
                            });
                            if (ses.sent) {
                                await acService.releaseAfterSend(contactId, listId, lead.email);
                            } else {
                                throw new Error(sendRes.result_message || 'campaign_send failed');
                            }
                        } else {
                            throw new Error(sendRes.result_message || 'campaign_send failed');
                        }
                    } else {
                        await acService.releaseAfterSend(contactId, listId, lead.email);
                    }
                }

                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1, '${cat}', $2, $4, 'sent', $3, NOW(), NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE
                    SET status='sent', batch_id=$3, sent_at=NOW()
                `, [lead.email, language, batchId, emailNum]).catch(() => {});

                status.success++;
                speedUp();
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    status.skipped = (status.skipped || 0) + 1;
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1, '${cat}', $2, $4, 'skipped', $3, NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$3
                    `, [lead.email, language, batchId, emailNum]).catch(() => {});
                    try { if (typeof lead.email === 'string') await acService.unsubscribeOnlyByEmail(lead.email); } catch (_) {}
                } else {
                    status.softFailed = (status.softFailed || 0) + 1;
                    slowDown();
                }
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, delayMs));
        }
    }

    const workers = Array.from({ length: concurrency }, () => worker());
    await Promise.all(workers);

    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-v4] done lang=${language} emailNum=${emailNum} sent=${status.success} failed=${status.failed}`);
}

async function lastBlastSentAt(language, emailNum) {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS m FROM email_dispatch_log
         WHERE category = $1 AND language = $2 AND email_num = $3 AND status = 'sent'`,
        [BLAST_CATEGORY, language, emailNum]
    );
    return r.rows[0]?.m ? new Date(r.rows[0].m) : null;
}

// As campanhas já existem no AC com o HTML antigo (sem rastreio), e
// createAssetsForEmail não mexe em quem já existe. Empurra o HTML atual uma vez
// por boot para o pixel e o link rastreado valerem também nas ondas já criadas.
let _htmlRefreshed = false;
async function refreshMessageHtml(language, emailNum) {
    const asset = BLAST_ASSETS[language]?.[emailNum];
    if (!asset?.messageId) return;
    try {
        const payload = {
            id: asset.messageId,
            format: 'html',
            subject: SUBJECTS[language][emailNum],
            html: buildEmailHtml(language, emailNum),
            fromemail: BLAST_FROM_EMAIL,
            fromname: 'ZapSpy.ai',
        };
        if (asset.listId) payload[`p[${asset.listId}]`] = String(asset.listId);
        const r = await acApiV1Post('message_edit', payload);
        if (r?.result_code === 0) {
            console.error(`[blast-v4] message_edit ${language}#${emailNum} recusado: ${r.result_message}`);
        } else {
            console.log(`[blast-v4] HTML de ${language}#${emailNum} atualizado (rastreio de abertura/clique)`);
        }
    } catch (e) {
        console.error(`[blast-v4] refresh HTML ${language}#${emailNum} falhou: ${e.message}`);
    }
}

let _autoDriveRunning = false;
async function autoDriveBlastsV4() {
    if (process.env.BLAST_V4_AUTO === '0') return;
    if (_autoDriveRunning) return;
    _autoDriveRunning = true;
    try {
        await loadAssetsFromDb();

        // Fora do laço de idiomas: lá dentro o driver pula quem já está
        // disparando, e como o disparo é quase contínuo o refresh nunca rodava.
        if (!_htmlRefreshed) {
            for (const lang of LANGS) {
                for (let n = 1; n <= (MAX_EMAIL[lang] || 3); n++) {
                    if (BLAST_ASSETS[lang]?.[n]?.messageId) await refreshMessageHtml(lang, n);
                }
            }
            _htmlRefreshed = true;
        }

        const residual = parseInt(process.env.BLAST_V4_RESIDUAL || '150', 10);
        const gapMs = parseInt(process.env.BLAST_V4_TRICKLE_GAP_HOURS || '4', 10) * 3600 * 1000;
        const rawBatch = Math.max(parseInt(process.env.BLAST_V4_BATCH || '8000', 10), 100);
        const batchLimit = await blastGuard.budgetFor(rawBatch, 'v4');
        if (batchLimit <= 0) return;
        const concurrency = clampConcurrency(process.env.BLAST_V4_CONCURRENCY);

        for (const lang of LANGS) {
            try {
                if (blastStatus[lang].running) continue;
                const maxN = MAX_EMAIL[lang] || 3;

                const cnt = {};
                let target = null;
                // A varredura ASCENDENTE parava no primeiro número com fila, e o
                // #1 tem estoque praticamente infinito (127k leads nunca tocados),
                // então o alvo era sempre #1: medido 48.789 envios do #1 contra
                // 870 do #2 em 7 dias. A sequência 2–6 morria de fome e a
                // audiência mais quente que temos (abriu o #1, não comprou) nunca
                // recebia continuação. Aqui uma fatia das rodadas varre DESCENDO,
                // pra terminar quem já começou, e o resto segue alimentando o topo
                // do funil. FOLLOWUP_PCT=0 volta ao comportamento antigo.
                const seguirPrimeiro = Math.random() * 100 < FOLLOWUP_PCT;
                const ordem = seguirPrimeiro
                    ? Array.from({ length: maxN }, (_, i) => maxN - i)
                    : Array.from({ length: maxN }, (_, i) => i + 1);
                for (const n of ordem) {
                    if (!BLAST_ASSETS[lang]?.[n]?.campaignId) {
                        try { await createAssetsForEmail(lang, n); }
                        catch (e) { console.error(`[blast-v4-auto] asset ${lang}#${n} failed: ${e.message}`); }
                        await loadAssetsFromDb();
                    }
                    if (!BLAST_ASSETS[lang]?.[n]?.campaignId) { cnt[n] = 0; continue; }
                    const probe = await getBlastAudience(lang, n, residual + 1, { soAbridores: true });
                    cnt[n] = probe.length;
                    if (cnt[n] > residual) { target = n; break; }
                }
                console.log(`[blast-v4-auto] ${lang} probe (${seguirPrimeiro ? 'sequência' : 'topo'}): ${Object.keys(cnt).map((n) => `#${n}=${cnt[n]}`).join(' ')}`);

                if (!target) {
                    for (let n = 1; n <= maxN; n++) {
                        if (cnt[n] === 0) continue;
                        const last = await lastBlastSentAt(lang, n);
                        if (!last || (Date.now() - last.getTime()) >= gapMs) { target = n; break; }
                    }
                }
                if (!target) continue;

                const audience = await getBlastAudience(lang, target, batchLimit, { soAbridores: true });
                if (!audience.length) continue;

                const batchId = `auto_blast_v4_email${target}_${Date.now()}_${lang}`;
                blastStatus[lang] = {
                    ...emptyStatus(), running: true, language: lang, emailNum: target,
                    total: audience.length, startedAt: new Date().toISOString(),
                    lastUpdate: new Date().toISOString(), batchId,
                };
                console.log(`[blast-v4-auto] started lang=${lang} email#${target} audience=${audience.length}`);
                runBlast(lang, audience, target, batchId, false, concurrency).catch((err) => {
                    blastStatus[lang].running = false;
                    blastStatus[lang].finishedAt = new Date().toISOString();
                    console.error('[blast-v4-auto] runBlast error:', err.message);
                });
            } catch (e) {
                console.error(`[blast-v4-auto] ${lang}:`, e.message);
            }
        }
    } catch (e) {
        console.error('[blast-v4-auto] driver error:', e.message);
    } finally {
        _autoDriveRunning = false;
    }
}

module.exports = router;
module.exports.autoDriveBlastsV4 = autoDriveBlastsV4;
