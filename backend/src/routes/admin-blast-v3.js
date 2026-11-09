/**
 * Blast Recovery Email Routes — WAVE 3
 *
 * Independente do admin-blast.js (Wave 2). Categoria propria
 * `blast_recovery_v3` na email_dispatch_log para que TODOS os
 * nao-compradores recebam novamente, mesmo que ja tenham recebido
 * blast_recovery_v1 ou v2.
 *
 * Rotas (mesmo padrao do v2, prefixadas em /api/admin/dispatch/blast3/):
 *   POST /create-assets     -> cria/recupera assets no AC para EN/ES
 *   POST /test              -> envia 1 email de teste
 *   GET  /preview/:lang     -> renderiza HTML para QA (?emailNum=1|2|3)
 *   GET  /audience-count    -> conta nao-compradores que ainda nao
 *                              receberam blast_recovery_v3
 *   POST /start             -> dispara em background
 *   GET  /status            -> progresso ao vivo
 *   POST /stop              -> aborta o run em curso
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

const TRACKING_BASE = baseLinks();
const BLAST_CATEGORY = 'blast_recovery_v3';
// Secret ad token, mirrored into the recovery link's utm so email traffic clears
// the front cloaking gate (CLOAKING_REQUIRE_CLICKID) AND is recognised as a real
// buyer by /api/upsell-mode. Same token as paid ads — by design (a manager would
// still need a real APPROVED purchase to see a price-less upsell). Empty = no-op.
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();

// Teto de frequência GLOBAL (mesma env da onda 4/insta). O v3 é o maior volume
// que ainda não respeitava o teto — sem isto ele fura a proteção e empilha e-mail
// em quem já recebeu demais no dia, queimando a reputação da base inteira.
const FREQ_CAP = (() => {
    const n = parseInt(process.env.BLAST_FREQ_CAP ?? '4', 10);
    return Number.isFinite(n) && n >= 0 ? n : 4;
})();
const FREQ_WINDOW_HOURS = (() => {
    const n = parseInt(process.env.BLAST_FREQ_WINDOW_HOURS || '24', 10);
    return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
})();

// Rastreio próprio. DESLIGADO por padrão de propósito: a onda 3.2 foi afinada pra
// cair na aba Principal SEM pixel nem mascaramento de link (ver bloco WAVE 3.2
// abaixo). Ligar (BLAST_V3_TRACKING=1) dá medição de abertura/clique no nosso
// banco e alimenta os segmentos openers/clickers — mas pode mexer na entrega.
// Teste por 1 dia observando venda/entrega antes de deixar ligado.
function v3TrackingOn() { return process.env.BLAST_V3_TRACKING === '1'; }
function trackedHref(url, language, emailNum) {
    if (!v3TrackingOn()) return url;
    const qs = new URLSearchParams({ e: '%EMAIL%', c: BLAST_CATEGORY, l: language, n: String(emailNum), url });
    return `${TRACKING_BASE}/t/click?${qs.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}
function openPixel(language, emailNum) {
    if (!v3TrackingOn()) return '';
    return `<img src="${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}" width="1" height="1" style="display:none;border:0;height:1px;width:1px;" alt="" />`;
}

const BLAST_ASSETS = {
    en: { listId: null, messageId: null, campaignId: null },
    es: { listId: null, messageId: null, campaignId: null },
};

function emptyStatus() {
    return {
        running: false, language: null, total: 0, processed: 0, success: 0, failed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = { en: emptyStatus(), es: emptyStatus() };

// ==================== AC API helpers ====================

// AC API v1 as vezes responde vazio/nao-JSON (principalmente sob carga). Fazemos
// parse defensivo pra nao estourar "Unexpected end of JSON input".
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

// ==================== EMAIL TEMPLATES ====================

// Wave 4 (EN) coupon page. To stay out of spam, the email links to a REAL page
// on our own domain (go.zappdetect.com/ingles/remarketing/unlock/ — same domain
// and same page style as emails 1-3 that reach Promotions). The $27 coupon
// checkout link only appears on the page's buy button, which Gmail does not
// follow. Linking straight to go.centerpag.com (even via a 302) got flagged.
const COUPON_PAGE_EN = `${TRACKING_BASE}/ingles/remarketing/unlock/`;

function buildRecoveryUrl(language, emailNum = 1, funnelSource = 'main') {
    // Wave 4 (EN): CTA points to our coupon page; its buy button forwards to the
    // coupon checkout. We append email/utm (+ ad token) so attribution and the
    // upsell identity-forwarding (email -> up1 -> up2...) keep working end to end.
    if ((emailNum === 4 || emailNum === 5 || emailNum === 6) && language === 'en') {
        const cp = new URLSearchParams({
            email: '%EMAIL%',
            utm_source: `email_blast_${language}`,
            utm_medium: 'email',
            utm_campaign: BLAST_CATEGORY,
            utm_content: `blast_email${emailNum}`,
            src: 'ac_blast',
        });
        if (AD_TOKEN) cp.set('utm_term', AD_TOKEN);
        return `${COUPON_PAGE_EN}?${cp.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
    }
    const pages = { 1: 'offer', 2: 'lastchance', 3: 'expired' };
    const page = pages[emailNum] || 'offer';

    let base;
    if (language === 'es') {
        base = funnelSource === 'mtz'
            ? `${TRACKING_BASE}/mtz-es/remarketing/${page}/`
            : `${TRACKING_BASE}/espanhol/remarketing/${page}/`;
    } else {
        base = funnelSource === 'mtz'
            ? `${TRACKING_BASE}/mtz-en/remarketing/${page}/`
            : `${TRACKING_BASE}/ingles/remarketing/${page}/`;
    }
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: `email_blast_${language}`,
        utm_medium: 'email',
        utm_campaign: BLAST_CATEGORY,
        utm_content: `blast_email${emailNum}`,
        src: 'ac_blast',
    });
    // Carry the ad token so this lead clears the click-id cloaking gate and is
    // treated like a real buyer on the upsell (price hidden).
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

// ==== WAVE 3.2 — Promotional offer style (mimetiza email do dia 26 que chegou em Promocoes) ====
// Mudancas chave vs v3.1:
//   - Sem URL masking (CTA aponta direto pro funil sem /t/click)
//   - Sem pixel customizado (so tracking nativo do AC via tracklinks/trackreads)
//   - HTML simples (single table Arial, sem badges/gradients)
//   - Tom promocional (50% off, $X), nao "alguem te observou"
//   - Saudacao com %FIRSTNAME% (merge tag nativa AC)

function buildEmailHtml(language, emailNum = 1, funnelSource = 'main') {
    const ctaHref = trackedHref(buildRecoveryUrl(language, emailNum, funnelSource), language, emailNum);

    const prices = {
        en: { 1: { now: '$37', orig: '$47', off: '20% off' },
              2: { now: '$27', orig: '$47', off: '40% off' },
              3: { now: '$23', orig: '$47', off: '50% off' },
              5: { now: '$27', orig: '$47', off: '40% off' } },
        es: { 1: { now: '$27', orig: '$47', off: '40% off' },
              2: { now: '$18', orig: '$47', off: '60% off' },
              3: { now: '$9',  orig: '$47', off: '80% off' } },
    };
    const p = prices[language][emailNum] || prices[language][1];

    const copy = {
        en: {
            1: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `Our system completed the initial scan of the number you searched.`,
                    `We detected some activity patterns that may be relevant to your situation. Due to privacy regulations, we can't include specifics in this email.`,
                    `Your complete analysis is ready and saved in our system. You can access it anytime using the link below.`,
                    `As always, everything is covered by our satisfaction guarantee.`,
                ],
                cta: `Access My Analysis`,
                signoff: `We're here if you need us.<br>The ZapSpy.ai Team`,
            },
            2: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `Quick update regarding your pending analysis.`,
                    `Due to data retention policies, reports that remain unclaimed are automatically archived after a certain period.`,
                    `We noticed your analysis is still waiting. The patterns our system detected might give you the clarity you were looking for.`,
                    `If you'd like to review it before it's archived, you can access it through the link below.`,
                ],
                cta: `View My Analysis`,
                signoff: `Take care,<br>The ZapSpy.ai Team`,
            },
            3: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `This is a final notice regarding your analysis.`,
                    `Your report and all associated data will be removed from our servers within 24 hours as part of our standard data cleanup process.`,
                    `If you still want to review what our system found, this is your last opportunity to access it.`,
                    `After removal, we won't be able to recover the analysis.`,
                ],
                cta: `Access Before Removal`,
                signoff: `Wishing you clarity,<br>The ZapSpy.ai Team`,
            },
            4: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `You started a search on ZapSpy but never opened the full report — it's still saved in your account.`,
                    `To help you finish, we've lowered your price: you can unlock everything for 27 dollars (it's usually 47). The lower price is already linked to your account, so there's nothing to enter.`,
                    `Just tap the button below to see everything our system found on the number you searched.`,
                    `As always, your purchase is covered by our satisfaction guarantee.`,
                ],
                cta: `Open My Report`,
                signoff: `— The ZapSpy.ai Team`,
            },
            5: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `I'll keep this short — a while ago you ran a search on ZapSpy, but you never opened the full report we put together for you.`,
                    `It's still saved under your account. Since it's been sitting there unopened, I'm sending you the lowest price we can offer so you can finally see what it found: 27 dollars instead of 47 (already applied to your account — nothing to type).`,
                    `This is the last email we'll send about this report. If you're still curious about the number you searched, just tap below.`,
                    `And if it's not for you, no problem at all — you won't hear from us about it again.`,
                ],
                cta: `See What We Found`,
                signoff: `— The ZapSpy.ai Team`,
            },
            6: {
                greeting: `Hi %FIRSTNAME%,`,
                paragraphs: [
                    `Quick reason to check back in: the full report we built for the number you searched is still sitting in your account — and you never opened it.`,
                    `This month alone, thousands of people used ZapSpy to finally get answers about a number that was bothering them. Most tell us the report showed them exactly what they needed to see.`,
                    `So you don't miss yours, we've applied our best price to your account: <strong>27 dollars instead of 47</strong> — already set up, nothing to enter. Just tap below and your full report opens right away.`,
                    `And it's completely risk-free — every purchase is covered by our satisfaction guarantee.`,
                ],
                cta: `Unlock My Full Report`,
                signoff: `— The ZapSpy.ai Team`,
            },
        },
        es: {
            1: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Nuestro sistema completó el escaneo inicial del número que buscaste.`,
                    `Detectamos algunos patrones de actividad que podrían ser relevantes para tu situación. Por regulaciones de privacidad, no podemos incluir detalles específicos en este email.`,
                    `Tu análisis completo está listo y guardado en nuestro sistema. Puedes acceder en cualquier momento usando el enlace de abajo.`,
                    `Como siempre, todo está cubierto por nuestra garantía de satisfacción.`,
                ],
                cta: `Acceder a Mi Análisis`,
                signoff: `Estamos aquí si nos necesitas.<br>El equipo de ZapSpy.ai`,
            },
            2: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `Actualización rápida sobre tu análisis pendiente.`,
                    `Debido a políticas de retención de datos, los reportes no reclamados se archivan automáticamente después de cierto período.`,
                    `Notamos que tu análisis sigue esperando. Los patrones que detectó nuestro sistema podrían darte la claridad que buscabas.`,
                    `Si deseas revisarlo antes de que sea archivado, puedes acceder a través del enlace de abajo.`,
                ],
                cta: `Ver Mi Análisis`,
                signoff: `Cuídate,<br>El equipo de ZapSpy.ai`,
            },
            3: {
                greeting: `%FIRSTNAME%,`,
                paragraphs: [
                    `Este es un aviso final sobre tu análisis.`,
                    `Tu reporte y todos los datos asociados serán eliminados de nuestros servidores en 24 horas como parte de nuestro proceso estándar de limpieza de datos.`,
                    `Si aún deseas revisar lo que encontró nuestro sistema, esta es tu última oportunidad de acceder.`,
                    `Después de la eliminación, no podremos recuperar el análisis.`,
                ],
                cta: `Acceder Antes de Eliminación`,
                signoff: `Deseándote claridad,<br>El equipo de ZapSpy.ai`,
            },
            4: {
                greeting: `Hola %FIRSTNAME%,`,
                paragraphs: [
                    `Empezaste una búsqueda en ZapSpy pero nunca abriste el reporte completo — sigue guardado en tu cuenta.`,
                    `Para ayudarte a terminar, dejamos un descuento especial ya aplicado a tu cuenta, así que no tienes que ingresar nada.`,
                    `Solo toca el botón de abajo para ver todo lo que nuestro sistema encontró sobre el número que buscaste.`,
                    `Como siempre, tu compra está cubierta por nuestra garantía de satisfacción.`,
                ],
                cta: `Abrir Mi Reporte`,
                signoff: `— El equipo de ZapSpy.ai`,
            },
        },
    };

    const t = copy[language][emailNum] || copy[language][1];
    const paragraphsHtml = t.paragraphs.map(s => `<p>${s}</p>`).join('\n');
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
${openPixel(language, emailNum)}</body>
</html>`;
}

// ==== WAVE 3.2 SUBJECTS — promocional, simples, sem urgencia/alerta ====
const SUBJECTS = {
    en: {
        1: 'We found something in your search...',
        2: 'Your report expires soon — important update',
        3: '[Final Notice] Your analysis will be deleted',
        4: 'Your report is still saved for you',
        5: 'did you still want this?',
        6: 'Still curious about that number? (40% off inside)',
    },
    es: {
        1: 'Encontramos algo en tu búsqueda...',
        2: 'Tu reporte expira pronto — actualización importante',
        3: '[Aviso Final] Tu análisis será eliminado',
        4: 'Tu reporte sigue guardado para ti',
    },
};

const LIST_NAMES = {
    en: 'ZapSpy - Recovery Blast v3 EN',
    es: 'ZapSpy - Recovery Blast v3 ES',
};

const CAMPAIGN_NAMES = {
    en: 'Recovery Blast v3 EN',
    es: 'Recovery Blast v3 ES',
};

// ==================== ASSET PERSISTENCE ====================

async function ensureAssetsTable() {
    // Reusa a tabela existente do v2 mas com chave composta (language, version)
    // Para o v3 criamos uma tabela paralela para nao colidir.
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_v3 (
            language VARCHAR(8) PRIMARY KEY,
            list_id INTEGER,
            message_id INTEGER,
            campaign_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );
    `);
}

async function loadAssetsFromDb() {
    await ensureAssetsTable();
    const r = await pool.queryRetry(`SELECT language, list_id, message_id, campaign_id FROM blast_assets_v3`);
    for (const row of r.rows) {
        BLAST_ASSETS[row.language] = {
            listId: row.list_id,
            messageId: row.message_id,
            campaignId: row.campaign_id,
        };
    }
}

async function saveAssetsToDb(language, listId, messageId, campaignId) {
    await ensureAssetsTable();
    await pool.queryRetry(`
        INSERT INTO blast_assets_v3 (language, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (language) DO UPDATE
        SET list_id = $2, message_id = $3, campaign_id = $4, updated_at = NOW()
    `, [language, listId, messageId, campaignId]);
}

loadAssetsFromDb().catch(err => console.error('blast-v3: loadAssetsFromDb failed:', err.message));

// ==================== STEP 1: CREATE ASSETS ====================

async function createBlastAssetsForLanguage(language) {
    if (!['en', 'es'].includes(language)) throw new Error(`Unsupported language: ${language}`);

    const out = { language };

    let listId = BLAST_ASSETS[language].listId;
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
        listId = created?.list?.id;
        if (!listId) throw new Error(`Failed to create AC list for ${language}: ${JSON.stringify(created).slice(0, 300)}`);
    }
    out.listId = parseInt(listId, 10);

    // Cria mensagem com template do email 1 (usado apenas para a campaign)
    const html = buildEmailHtml(language, 1, language === 'en' ? 'mtz' : 'main');
    const subject = SUBJECTS[language][1];

    const messagePayload = {
        format: 'html',
        htmlconstructor: 'editor',
        subject,
        fromemail: BLAST_FROM_EMAIL,
        fromname: 'ZapSpy.ai',
        reply2: BLAST_FROM_EMAIL,
        priority: '3',
        charset: 'utf-8',
        encoding: 'quoted-printable',
        html,
        textcopy: '',
    };
    messagePayload[`p[${out.listId}]`] = String(out.listId);

    const msgRes = await acApiV1Post('message_add', messagePayload);
    if (!msgRes || msgRes.result_code === 0 || !msgRes.id) {
        throw new Error(`message_add failed for ${language}: ${msgRes?.result_message || JSON.stringify(msgRes).slice(0, 300)}`);
    }
    out.messageId = parseInt(msgRes.id, 10);

    const now = new Date();
    const sdate = now.toISOString().slice(0, 19).replace('T', ' ');
    const campaignPayload = {
        type: 'single',
        name: CAMPAIGN_NAMES[language],
        sdate,
        status: '0',
        public: '1',
        tracklinks: 'all',
        tracklinksanalytics: '0',
        trackreads: '1',
        trackreadsanalytics: '0',
        htmlunsub: '1',
        textunsub: '1',
    };
    campaignPayload[`p[${out.listId}]`] = String(out.listId);
    campaignPayload[`m[${out.messageId}]`] = '100';

    const campRes = await acApiV1Post('campaign_create', campaignPayload);
    if (!campRes || campRes.result_code === 0 || !campRes.id) {
        throw new Error(`campaign_create failed for ${language}: ${campRes?.result_message || JSON.stringify(campRes).slice(0, 300)}`);
    }
    out.campaignId = parseInt(campRes.id, 10);

    BLAST_ASSETS[language] = { listId: out.listId, messageId: out.messageId, campaignId: out.campaignId };
    await saveAssetsToDb(language, out.listId, out.messageId, out.campaignId);

    return out;
}

router.post('/api/admin/dispatch/blast3/create-assets', authenticateToken, async (req, res) => {
    try {
        const langs = (req.body?.languages || ['en', 'es']).filter(l => ['en', 'es'].includes(l));
        const force = req.body?.force === true;
        const results = {};
        for (const lang of langs) {
            try {
                if (!force && BLAST_ASSETS[lang].campaignId && BLAST_ASSETS[lang].messageId) {
                    results[lang] = { status: 'skipped', reason: 'assets already exist (use force:true to recreate)', ...BLAST_ASSETS[lang] };
                    continue;
                }
                if (force) {
                    BLAST_ASSETS[lang] = { listId: BLAST_ASSETS[lang].listId, messageId: null, campaignId: null };
                }
                const out = await createBlastAssetsForLanguage(lang);
                results[lang] = { status: 'created', ...out };
            } catch (err) {
                results[lang] = { status: 'error', error: err.message };
            }
        }
        res.json({ success: true, assets: BLAST_ASSETS, results });
    } catch (error) {
        console.error('blast3/create-assets error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast3/assets', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        res.json({ success: true, assets: BLAST_ASSETS });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Preview HTML para QA
router.get('/api/admin/dispatch/blast3/preview/:language', authenticateToken, (req, res) => {
    const lang = req.params.language;
    const emailNum = parseInt(req.query.emailNum || '1', 10);
    if (!['en', 'es'].includes(lang)) return res.status(400).send('Invalid language');
    if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).send('emailNum must be 1, 2, 3, 4 or 5');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

// Preview publico (sem auth) — protegido por token simples na query (?key=...)
// Util para visualizar antes do disparo direto no browser sem precisar de JWT
router.get('/api/admin/dispatch/blast3/preview-public/:language', (req, res) => {
    const expected = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
    if (req.query.key !== expected) return res.status(403).send('Forbidden');
    const lang = req.params.language;
    const emailNum = parseInt(req.query.emailNum || '1', 10);
    if (!['en', 'es'].includes(lang)) return res.status(400).send('Invalid language');
    if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).send('emailNum must be 1, 2, 3, 4 or 5');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast3/test', authenticateToken, async (req, res) => {
    try {
        const { email, language, emailNum = 1 } = req.body || {};
        if (!email || !language) return res.status(400).json({ error: 'email and language are required' });
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, 3, 4 or 5' });

        const subject = SUBJECTS[language][emailNum];

        // Usa EXATAMENTE o mesmo caminho do disparo real (runBlast): campanha
        // pre-criada em blast_assets_v3_full (campaignid + messageid:0) + contato
        // reinscrito na LISTA REAL da campanha. O antigo message_add avulso + lista 1
        // nao entregava: a lista 1 nao existe nesta conta, entao subscribeToList
        // falhava e o campaign_send saia sem entregar.
        const a = await pool.queryRetry(
            `SELECT campaign_id, list_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2 LIMIT 1`,
            [language, emailNum]
        );
        const campaignId = a.rows?.[0]?.campaign_id || null;
        const listId = a.rows?.[0]?.list_id || null;
        if (!campaignId) return res.status(400).json({ error: `Sem campanha p/ ${language}#${emailNum} em blast_assets_v3_full. Rode create-assets-full primeiro.` });

        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed (limite AC ou 5xx)');

        if (listId) {
            let subOk = false;
            for (let x = 1; x <= 4 && !subOk; x++) {
                subOk = await acService.subscribeToList(contactId, listId);
                if (!subOk && x < 4) await new Promise(r => setTimeout(r, 1000 * x));
            }
            if (!subOk) throw new Error('subscribeToList falhou (AC 5xx, ou este contato deu opt-out e a AC nao permite reinscreve-lo)');
        }

        const sendRes = await acApiV1Get('campaign_send', {
            email,
            campaignid: campaignId,
            messageid: 0,
            type: 'mime',
            action: 'send',
        });

        res.json({
            success: sendRes && sendRes.result_code === 1,
            sentTo: email, language, emailNum, subject, campaignId, listId,
            ac_send: sendRes,
        });
    } catch (error) {
        console.error('blast3/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== STEP 3: AUDIENCE QUERY ====================

function getLanguageVariants(lang) {
    if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
    if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
    return [lang];
}

// Terminal statuses: a lead with any of these is permanently out of the audience.
// 'sent'    = delivered successfully
// 'invalid' = malformed email (typo), can never be delivered
// 'skipped' = permanent send failure (unsubscribed / hard bounce)
// 'error'   = legacy terminal failures (mostly unsubscribed contacts)
// Transient AC 5xx are NOT logged, so those leads naturally stay in the audience.
const TERMINAL_STATUSES = "('sent','invalid','skipped','error')";

// Lightweight email format validation to drop typo/garbage addresses before
// burning AC API calls on them (they would 5xx forever and keep the audience
// from draining). Rejects spaces, commas, quotes, double dots, missing TLD, etc.
function isValidEmailFormat(email) {
    if (!email || typeof email !== 'string') return false;
    const e = email.trim();
    if (e.length < 6 || e.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(e)) return false;   // invalid chars
    if (e.includes('..')) return false;              // consecutive dots
    const m = e.match(/^([^@]+)@([^@]+)$/);          // exactly one @
    if (!m) return false;
    const domain = m[2];
    if (domain.startsWith('.') || domain.endsWith('.')) return false;
    if (!/\.[a-z]{2,}$/i.test(domain)) return false; // domain must end with a real TLD
    return true;
}

// Detects permanent (non-retryable) send failures from AC error messages.
function isPermanentSendFailure(message) {
    const msg = (message || '').toLowerCase();
    return /not to receive|unsubscrib|does not exist|no longer|invalid email|bad email|hard bounce|bounce/.test(msg);
}

// Filtra: nao-compradores que ainda nao receberam blast_recovery_v3 com aquele email_num.
// Ignora se a pessoa recebeu v1 ou v2 (justamente o ponto da Wave 3).
// Hash joins + ORDER BY recencia: leads novos entram na frente dos 90k frios.
async function getBlastAudience(language, emailNum, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const params = [...variants, emailNum];
    const emailNumIdx = `$${variants.length + 1}`;

    const sql = `
        WITH non_buyers AS (
            SELECT LOWER(l.email) AS email,
                   MAX(l.name) AS name, MAX(l.whatsapp) AS phone,
                   MAX(l.created_at) AS last_seen
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.funnel_language IN (${placeholders})
            GROUP BY LOWER(l.email)
            UNION ALL
            SELECT LOWER(t.email) AS email,
                   MAX(t.name) AS name, MAX(t.phone) AS phone,
                   MAX(t.created_at) AS last_seen
            FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> ''
              AND t.funnel_language IN (${placeholders})
              AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            GROUP BY LOWER(t.email)
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email
            FROM transactions
            WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE category = '${BLAST_CATEGORY}'
              AND language = '${language}'
              AND email_num = ${emailNumIdx}
              AND status IN ${TERMINAL_STATUSES}
            GROUP BY 1
        )${FREQ_CAP > 0 ? `, freqcap AS (
            SELECT LOWER(email) AS email
            FROM email_dispatch_log
            WHERE status = 'sent' AND sent_at > NOW() - INTERVAL '${FREQ_WINDOW_HOURS} hours'
            GROUP BY 1
            HAVING COUNT(*) >= ${FREQ_CAP}
        )` : ''}
        SELECT nb.email, MAX(nb.name) AS name, MAX(nb.phone) AS phone
        FROM non_buyers nb
        LEFT JOIN buyers b ON b.email = nb.email
        LEFT JOIN already a ON a.email = nb.email
        ${FREQ_CAP > 0 ? 'LEFT JOIN freqcap fc ON fc.email = nb.email' : ''}
        WHERE b.email IS NULL AND a.email IS NULL ${FREQ_CAP > 0 ? 'AND fc.email IS NULL' : ''}
          AND ${blastGuard.hygieneClause('nb.email')}
        GROUP BY nb.email
        ORDER BY MAX(nb.last_seen) DESC NULLS LAST
        ${limitClause}
    `;
    const r = await pool.queryRetry(sql, params);
    return r.rows;
}

router.get('/api/admin/dispatch/blast3/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = req.query.language;
        const emailNum = parseInt(req.query.emailNum || '1', 10);
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, 3, 4 or 5' });

        const variants = getLanguageVariants(language);
        const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
        const params = [...variants, emailNum];
        const emailNumIdx = `$${variants.length + 1}`;

        const r = await pool.queryRetry(`
            WITH non_buyers AS (
                SELECT DISTINCT LOWER(l.email) AS email FROM leads l
                WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${placeholders})
                UNION
                SELECT DISTINCT LOWER(t.email) AS email FROM transactions t
                WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${placeholders})
                  AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            )
            SELECT COUNT(*)::int AS count FROM non_buyers nb
            WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE LOWER(t.email) = nb.email AND t.status = 'approved')
            AND NOT EXISTS (
                SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = nb.email
                  AND d.category = '${BLAST_CATEGORY}'
                  AND d.language = '${language}'
                  AND d.email_num = ${emailNumIdx}
                  AND d.status IN ${TERMINAL_STATUSES}
            )
        `, params);
        res.json({ success: true, language, emailNum, audience: r.rows[0]?.count ?? 0 });
    } catch (e) {
        console.error('blast3/audience-count error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== STEP 4: BLAST RUNNER ====================

function decorateStatus(s) {
    const elapsedMs = s.startedAt ? (Date.now() - new Date(s.startedAt).getTime()) : 0;
    const ratePerMin = elapsedMs > 0 ? Math.round((s.processed / elapsedMs) * 60000) : 0;
    const remaining = Math.max(0, (s.total || 0) - (s.processed || 0));
    const etaSec = ratePerMin > 0 ? Math.round((remaining / ratePerMin) * 60) : null;
    return { ...s, rate_per_min: ratePerMin, eta_seconds: etaSec, remaining };
}

router.get('/api/admin/dispatch/blast3/status', authenticateToken, (_req, res) => {
    res.json({ success: true, status: { en: decorateStatus(blastStatus.en), es: decorateStatus(blastStatus.es) } });
});

// Provisiona (ou recria com force) a campanha por email# em blast_assets_v3_full,
// que e a tabela lida pelo runBlast. O script CLI so cria EN#4; ES#4 nao existia.
// Este endpoint permite criar qualquer (language, emailNum) direto pelo painel/API.
router.post('/api/admin/dispatch/blast3/create-assets-full', authenticateToken, async (req, res) => {
    try {
        const { language, emailNum, force = false } = req.body || {};
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, 3, 4 or 5' });
        if (!SUBJECTS[language]?.[emailNum]) return res.status(400).json({ error: `No subject/copy for ${language}#${emailNum}` });

        await pool.queryRetry(`
            CREATE TABLE IF NOT EXISTS blast_assets_v3_full (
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

        const existing = await pool.queryRetry(
            `SELECT list_id, message_id, campaign_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2`,
            [language, emailNum]
        );
        if (existing.rows[0]?.campaign_id && !force) {
            return res.json({ success: true, status: 'exists', asset: existing.rows[0] });
        }

        // Reaproveita a lista ja existente do idioma (1 lista por idioma).
        const listRow = await pool.queryRetry(
            `SELECT list_id FROM blast_assets_v3_full WHERE language=$1 AND list_id IS NOT NULL ORDER BY email_num LIMIT 1`,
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
            if (!listId) return res.status(500).json({ error: `Failed to create AC list: ${JSON.stringify(created).slice(0, 200)}` });
        }

        // Mensagem com o HTML do email# (buildEmailHtml ja tem ES#4).
        const html = buildEmailHtml(language, emailNum, language === 'en' ? 'mtz' : 'main');
        const subject = SUBJECTS[language][emailNum];
        const msgPayload = {
            format: 'html', subject,
            fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
            priority: '0', charset: 'utf-8', encoding: 'quoted-printable', html, textcopy: '',
        };
        msgPayload[`p[${listId}]`] = String(listId);
        const mr = await acApiV1Post('message_add', msgPayload);
        if (!mr || mr.result_code === 0 || !mr.id) {
            return res.status(502).json({ error: `message_add failed: ${mr?.result_message || JSON.stringify(mr).slice(0, 200)}` });
        }
        const messageId = parseInt(mr.id, 10);

        const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
        const cpPayload = {
            type: 'single', name: `Recovery Blast v3 ${language.toUpperCase()} #${emailNum}`, sdate,
            status: '0', public: '1', tracklinks: 'all', tracklinksanalytics: '0',
            trackreads: '1', trackreadsanalytics: '0', htmlunsub: '1', textunsub: '1',
        };
        cpPayload[`p[${listId}]`] = String(listId);
        cpPayload[`m[${messageId}]`] = '100';
        const cr = await acApiV1Post('campaign_create', cpPayload);
        if (!cr || cr.result_code === 0 || !cr.id) {
            return res.status(502).json({ error: `campaign_create failed: ${cr?.result_message || JSON.stringify(cr).slice(0, 200)}` });
        }
        const campaignId = parseInt(cr.id, 10);

        await pool.queryRetry(`
            INSERT INTO blast_assets_v3_full (language, email_num, list_id, message_id, campaign_id, updated_at)
            VALUES ($1, $2, $3, $4, $5, NOW())
            ON CONFLICT (language, email_num) DO UPDATE
            SET list_id=$3, message_id=$4, campaign_id=$5, updated_at=NOW()
        `, [language, emailNum, listId, messageId, campaignId]);

        console.log(`✓ blast_assets_v3_full provisioned ${language}#${emailNum}: list=${listId} msg=${messageId} camp=${campaignId}`);
        res.json({ success: true, status: 'created', asset: { listId, messageId, campaignId } });
    } catch (error) {
        console.error('create-assets-full error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast3/start', authenticateToken, async (req, res) => {
    try {
        const { language, dryRun = false, limit = null, emailNum = 1 } = req.body || {};
        const concurrency = Math.min(Math.max(parseInt(req.body?.concurrency, 10) || 1, 1), 4);
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3, 4, 5, 6].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, 3, 4 or 5' });
        if (blastStatus[language].running) return res.status(409).json({ error: `Blast v3 for ${language} already running`, status: blastStatus[language] });

        await loadAssetsFromDb();

        const audience = await getBlastAudience(language, emailNum, limit);
        if (audience.length === 0) return res.json({ success: true, message: 'No leads to send', audience: 0 });

        const batchId = `blast_v3_email${emailNum}_${Date.now()}_${language}`;
        blastStatus[language] = {
            ...emptyStatus(),
            running: true,
            language,
            emailNum,
            total: audience.length,
            startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(),
            batchId,
        };

        res.json({ success: true, started: true, language, emailNum, audience: audience.length, batchId, dryRun, concurrency });

        runBlast(language, audience, emailNum, batchId, dryRun, concurrency).catch(err => {
            console.error('runBlast v3 error:', err);
            blastStatus[language].errors.push(err.message);
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
        });
    } catch (error) {
        console.error('blast3/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast3/stop', authenticateToken, (req, res) => {
    const lang = req.body?.language;
    const langs = lang ? [lang] : ['en', 'es'];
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

async function runBlast(language, audience, emailNum, batchId, dryRun, concurrency = 1) {
    console.log(`[blast-v3] start lang=${language} emailNum=${emailNum} audience=${audience.length} dryRun=${dryRun} concurrency=${concurrency}`);
    const status = blastStatus[language];
    if (!dryRun && blastGuard.idiomaPausado(language, 'blast_v3')) {
        status.errors.push(`idioma ${language} pausado (email_paused_languages)`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }
    const CONCURRENCY = concurrency;
    let i = 0;

    // AC's contact/sync intermittently returns 5xx ("Something went wrong on our
    // end" / "ActiveCampaign internal error"), especially under load on large
    // accounts. Retry with backoff so a transient blip doesn't fail the lead.
    async function syncWithRetry(lead, tries = 4) {
        for (let attempt = 1; attempt <= tries; attempt++) {
            const id = await acService.syncContact(lead.email, lead.name, lead.phone);
            if (id) return id;
            if (attempt < tries) await new Promise(r => setTimeout(r, 1200 * attempt));
        }
        return null;
    }

    // Resolve the AC contact id. POST contact/sync (upsert) is currently throwing
    // AC-side 5xx on this large account, so prefer a cheap GET lookup (which works)
    // and only fall back to sync for genuinely new contacts. The recovery audience
    // already exists in AC, so the lookup covers almost everyone.
    async function resolveContactId(lead) {
        try {
            const c = await acService.findContactByEmail(lead.email);
            if (c && c.id) return c.id;
        } catch (_) { /* fall through to sync */ }
        return await syncWithRetry(lead);
    }

    // Carrega campaignId pre-criado (assets do blast_assets_v3_full).
    // O padrao correto e: nao criar 1 message por envio (lento + spam-prone),
    // mas usar campaignid + messageid:0 do asset que ja foi criado.
    let campaignId = null;
    let listId = null;
    try {
        const r = await pool.queryRetry(
            `SELECT campaign_id, list_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2 LIMIT 1`,
            [language, emailNum]
        );
        campaignId = r.rows?.[0]?.campaign_id || null;
        listId = r.rows?.[0]?.list_id || null;
    } catch (e) {
        console.error('[blast-v3] failed loading campaignId:', e.message);
    }
    if (!campaignId && !dryRun) {
        status.errors.push(`No campaign_id found for ${language}/email${emailNum} in blast_assets_v3_full. Run create-assets first.`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }
    console.log(`[blast-v3] using pre-created campaign_id=${campaignId} list_id=${listId} for ${language}#${emailNum}`);

    async function worker() {
        while (status.running && i < audience.length) {
            const idx = i++;
            const lead = audience[idx];
            try {
                if (dryRun) {
                    await new Promise(r => setTimeout(r, 50));
                } else {
                    // Drop malformed/typo emails permanently so they stop
                    // re-entering the audience on every run.
                    if (!isValidEmailFormat(lead.email)) {
                        status.failed++;
                        status.invalid = (status.invalid || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: invalid format (removed)`);
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId, emailNum]).catch(() => {});
                        continue;
                    }

                    const contactId = await resolveContactId(lead);
                    // Transient AC outage: skip WITHOUT logging an error row so the
                    // lead stays in the audience for the next run (audience only
                    // excludes status='sent'). Counts as "soft failed".
                    if (!contactId) {
                        status.failed++;
                        status.softFailed = (status.softFailed || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: AC sync 5xx (left in audience)`);
                        // finally{} increments processed + lastUpdate; just pace and skip.
                        await new Promise(r => setTimeout(r, 400));
                        continue;
                    }

                    // Re-subscribe (status=1) to the campaign's list BEFORE sending.
                    // After send we await releaseAfterSend (unsubscribe + delete) so
                    // the contact does not sit on the list and blow the AC cap.
                    if (listId) {
                        let subOk = false;
                        for (let a = 1; a <= 4 && !subOk; a++) {
                            subOk = await acService.subscribeToList(contactId, listId);
                            if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1200 * a));
                        }
                        if (!subOk) {
                            // AC write still 5xx: skip without burning audience.
                            status.failed++;
                            status.softFailed = (status.softFailed || 0) + 1;
                            if (status.errors.length < 50) status.errors.push(`${lead.email}: AC subscribe 5xx (left in audience)`);
                            await new Promise(r => setTimeout(r, 400));
                            continue;
                        }
                    }

                    const sendRes = await acApiV1Get('campaign_send', {
                        email: lead.email,
                        campaignid: campaignId,
                        messageid: 0,
                        type: 'mime',
                        action: 'send',
                    });

                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
                    await acService.releaseAfterSend(contactId, listId, lead.email);
                }

                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'sent', $3, NOW(), NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE
                    SET status='sent', batch_id=$3, sent_at=NOW()
                `, [lead.email, language, batchId, emailNum]).catch(() => {});

                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    // Unsubscribed / hard bounce: mark terminal so it leaves the audience.
                    status.skipped = (status.skipped || 0) + 1;
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'skipped', $3, NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$3
                    `, [lead.email, language, batchId, emailNum]).catch(() => {});
                } else {
                    // Transient failure: do NOT log, so the lead stays in the
                    // audience and is retried on the next run.
                    status.softFailed = (status.softFailed || 0) + 1;
                }
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, 400));
        }
    }

    const workers = Array.from({ length: CONCURRENCY }, () => worker());
    await Promise.all(workers);

    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-v3] done lang=${language} emailNum=${emailNum} sent=${status.success} failed=${status.failed}`);
}

// ==================== AUTO-DRIVER (cron) ====================
// Drives the 3-email recovery sequence automatically and survives redeploys.
// Stateless: every tick it picks the lowest email# whose backlog isn't drained
// and (re)starts it; once an email# is drained for BLAST_GAP_HOURS it advances
// to the next. runBlast is idempotent (dispatch log), so restarts never double-send.
// Enable with BLAST_AUTO=1. Tunables:
//   BLAST_GAP_HOURS       (default 8)    – wait this long after an email# drains
//                                          before starting the next one
//   BLAST_AUTO_RESIDUAL   (default 150)  – treat an email# as "drained" at/below this
//   BLAST_AUTO_CONCURRENCY(default 4)    – workers per language (capped at 4)
//   BLAST_AUTO_BATCH      (default 8000) – max audience pulled per run (memory guard)
async function pendingAudienceCount(language, emailNum) {
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const params = [...variants, emailNum];
    const emailNumIdx = `$${variants.length + 1}`;
    const r = await pool.queryRetry(`
        WITH non_buyers AS (
            SELECT DISTINCT LOWER(l.email) AS email FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${placeholders})
            UNION
            SELECT DISTINCT LOWER(t.email) AS email FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${placeholders})
              AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
        )
        SELECT COUNT(*)::int AS count FROM non_buyers nb
        WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE LOWER(t.email) = nb.email AND t.status = 'approved')
        AND NOT EXISTS (
            SELECT 1 FROM email_dispatch_log d
            WHERE LOWER(d.email) = nb.email AND d.category = '${BLAST_CATEGORY}'
              AND d.language = '${language}' AND d.email_num = ${emailNumIdx} AND d.status = 'sent'
        )
    `, params);
    return r.rows[0]?.count ?? 0;
}

async function lastBlastSentAt(language, emailNum) {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS m FROM email_dispatch_log WHERE category=$1 AND language=$2 AND email_num=$3 AND status='sent'`,
        [BLAST_CATEGORY, language, emailNum]
    );
    return r.rows[0]?.m ? new Date(r.rows[0].m) : null;
}

let _autoDriveRunning = false;
let _htmlRefreshed = false;
// Reescreve o HTML das campanhas v3 já existentes (uma por language×email_num em
// blast_assets_v3_full) pra injetar pixel/link rastreado. Só roda quando o
// rastreio do v3 está ligado; caso contrário o HTML segue "limpo" (afinado p/
// inbox). Uma vez por boot.
async function refreshV3MessagesHtml() {
    let rows;
    try {
        const r = await pool.queryRetry(`SELECT language, email_num, list_id, message_id FROM blast_assets_v3_full WHERE message_id IS NOT NULL`);
        rows = r.rows;
    } catch (e) { console.error('[blast-v3] refresh: load blast_assets_v3_full falhou:', e.message); return; }
    for (const row of rows) {
        const language = row.language, emailNum = row.email_num;
        const subject = SUBJECTS[language]?.[emailNum];
        if (!subject) continue;
        try {
            const payload = {
                id: row.message_id, format: 'html', subject,
                fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
                priority: '0', charset: 'utf-8', encoding: 'quoted-printable', textcopy: '',
                html: buildEmailHtml(language, emailNum, language === 'en' ? 'mtz' : 'main'),
            };
            if (row.list_id) payload[`p[${row.list_id}]`] = String(row.list_id);
            const rr = await acApiV1Post('message_edit', payload);
            if (rr?.result_code === 0) console.error(`[blast-v3] message_edit ${language}#${emailNum} recusado: ${rr.result_message}`);
            else console.log(`[blast-v3] HTML de ${language}#${emailNum} atualizado (rastreio)`);
        } catch (e) { console.error(`[blast-v3] refresh ${language}#${emailNum} falhou: ${e.message}`); }
    }
}

async function autoDriveBlasts() {
    if (process.env.BLAST_AUTO !== '1') return;
    if (_autoDriveRunning) return; // guard against overlapping ticks
    _autoDriveRunning = true;
    try {
        if (!_htmlRefreshed && v3TrackingOn()) {
            await refreshV3MessagesHtml();
            _htmlRefreshed = true;
        }
        const gapMs = parseInt(process.env.BLAST_GAP_HOURS || '8', 10) * 3600 * 1000;
        const residual = parseInt(process.env.BLAST_AUTO_RESIDUAL || '150', 10);
        const concurrency = Math.min(Math.max(parseInt(process.env.BLAST_AUTO_CONCURRENCY || '4', 10), 1), 4);
        const batchLimit = await blastGuard.budgetFor(
            Math.max(parseInt(process.env.BLAST_AUTO_BATCH || '8000', 10), 100), 'v3');
        if (batchLimit <= 0) return;
        // Teto de e-mails por idioma. EN vai ate #5, ES ate #4 (nao ha copy #5 em ES).
        // Ambos ja tem assets provisionados em blast_assets_v3_full, entao o driver
        // pode mirar #4/#5 sem erro de "campaign nao encontrado".
        const MAX_EMAIL = { en: 5, es: 4 };
        for (const lang of ['en', 'es']) {
            if (blastStatus[lang].running) continue; // already sending this language
            const maxN = MAX_EMAIL[lang] || 3;

            // Pick the target email#. Two passes so a daily TRICKLE of new leads on
            // #1 can never block the huge #2/#3 backlogs (the old bug: it locked on
            // #1 forever because #1 always had a few pending + a recent send).
            //   Pass 1 — lowest # with a SUBSTANTIAL backlog (> residual). These are
            //            always worth a run; lowest-first keeps the sequence order.
            //   Pass 2 — nothing substantial left, so drain a trickle: lowest # with
            //            any backlog that hasn't been sent within the gap window
            //            (prevents hammering tiny 1-10 lead batches every 5 min).
            // Probe each email# with the SAME bounded audience query used to send
            // (getBlastAudience has a LIMIT, so it stays fast on the huge base). The
            // old full COUNT (pendingAudienceCount) could stall/behave oddly, which
            // let the driver get stuck on #1. Here we just need "substantial (> residual)"
            // vs "trickle" vs "empty". Probe cheaply (LIMIT residual+1), fetch full later.
            const cnt = {};
            for (let n = 1; n <= maxN; n++) {
                const probe = await getBlastAudience(lang, n, residual + 1);
                cnt[n] = probe.length;
            }
            const probeStr = Object.keys(cnt).map((n) => `#${n}=${cnt[n]}`).join(' ');
            console.log(`[blast-auto] ${lang} backlog probe: ${probeStr} (residual=${residual})`);

            let target = null;
            for (let n = 1; n <= maxN; n++) {
                if (cnt[n] > residual) { target = n; break; }
            }
            if (!target) {
                for (let n = 1; n <= maxN; n++) {
                    if (cnt[n] === 0) continue;
                    const last = await lastBlastSentAt(lang, n);
                    if (!last || (Date.now() - last.getTime()) >= gapMs) { target = n; break; }
                }
            }
            if (!target) continue;

            const audience = await getBlastAudience(lang, target, batchLimit);
            if (!audience.length) continue;

            const batchId = `auto_blast_v3_email${target}_${Date.now()}_${lang}`;
            blastStatus[lang] = {
                ...emptyStatus(), running: true, language: lang, emailNum: target,
                total: audience.length, startedAt: new Date().toISOString(),
                lastUpdate: new Date().toISOString(), batchId,
            };
            runBlast(lang, audience, target, batchId, false, concurrency).catch((err) => {
                blastStatus[lang].running = false;
                blastStatus[lang].finishedAt = new Date().toISOString();
                console.error('[blast-auto] runBlast error:', err.message);
            });
            console.log(`[blast-auto] started lang=${lang} email#${target} audience=${audience.length} (conc=${concurrency})`);
        }
    } catch (e) {
        console.error('[blast-auto] driver error:', e.message);
    } finally {
        _autoDriveRunning = false;
    }
}

// ==================== DRIVER DEDICADO: EMAIL #6 EN (1 lote/dia) ====================
// Diferente do autoDriveBlasts (agressivo, dispara lotes em sequencia sem gap e
// so roda com BLAST_AUTO=1), este driver e seguro por design para o disparo
// recorrente do email #6 solicitado: envia NO MAXIMO 1 lote por dia, respeitando
// a cota diaria de envio do AC (15k, compartilhada com e-mails de entrega).
//   - Cap por lote:  BLAST_EMAIL6_DAILY_CAP (default 10000)
//   - Janela minima: BLAST_EMAIL6_GAP_HOURS (default 20h) entre lotes de #6
//   - Kill-switch:   BLAST_EMAIL6_DAILY=0 desliga sem redeploy
// Os leads nao enviados no dia PERMANECEM na fila (getBlastAudience so exclui
// quem tem status terminal), entao a base de ~89k drena ao longo dos dias ate
// converter/esgotar — sem queimar ninguem.
let _email6DailyRunning = false;
async function autoDriveEmail6Daily() {
    if (process.env.BLAST_EMAIL6_DAILY === '0') return;
    if (_email6DailyRunning) return;
    _email6DailyRunning = true;
    try {
        const lang = 'en';
        const emailNum = 6;
        if (blastStatus[lang].running) return; // ja ha um disparo EN em andamento

        const cap = Math.max(parseInt(process.env.BLAST_EMAIL6_DAILY_CAP || '10000', 10), 100);
        const gapMs = parseInt(process.env.BLAST_EMAIL6_GAP_HOURS || '20', 10) * 3600 * 1000;

        // Ja disparou um lote de #6 dentro da janela? Entao segura (1 lote/dia).
        const last = await lastBlastSentAt(lang, emailNum);
        if (last && (Date.now() - last.getTime()) < gapMs) return;

        // Precisa da campanha pre-criada em blast_assets_v3_full (senao runBlast falha).
        const asset = await pool.queryRetry(
            `SELECT campaign_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2 LIMIT 1`,
            [lang, emailNum]
        );
        if (!asset.rows?.[0]?.campaign_id) {
            console.error('[email6-daily] sem campanha para en#6 — rode create-assets-full');
            return;
        }

        const audience = await getBlastAudience(lang, emailNum, cap);
        if (!audience.length) { console.log('[email6-daily] audiencia vazia — nada a enviar'); return; }

        const batchId = `daily_blast_v3_email6_${Date.now()}_${lang}`;
        blastStatus[lang] = {
            ...emptyStatus(), running: true, language: lang, emailNum,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        const concurrency = Math.min(Math.max(parseInt(process.env.BLAST_AUTO_CONCURRENCY || '4', 10), 1), 4);
        runBlast(lang, audience, emailNum, batchId, false, concurrency).catch((err) => {
            blastStatus[lang].running = false;
            blastStatus[lang].finishedAt = new Date().toISOString();
            console.error('[email6-daily] runBlast error:', err.message);
        });
        console.log(`[email6-daily] started en#6 audience=${audience.length} cap=${cap} conc=${concurrency} batch=${batchId}`);
    } catch (e) {
        console.error('[email6-daily] driver error:', e.message);
    } finally {
        _email6DailyRunning = false;
    }
}

module.exports = router;
module.exports.autoDriveBlasts = autoDriveBlasts;
module.exports.autoDriveEmail6Daily = autoDriveEmail6Daily;
