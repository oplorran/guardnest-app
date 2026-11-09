/**
 * Blast — Lançamento Gram Detect para a base ZapSpy.
 *
 * Categoria `blast_insta_v1`. EN + ES. Sequência de 3 e-mails (drip 24h/48h).
 * Audiência = leads Zap do idioma (compradores Zap + não-compradores),
 * EXCETO quem já comprou Gram Detect. Compradores Zap entram primeiro.
 * Ciclo AC: lista → envia → tira (releaseAfterSend).
 *
 * Assets em blast_assets_insta_full (language, email_num). Migra o EN#1
 * antigo de blast_assets_insta para não recriar a campanha no ar.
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

const BLAST_CATEGORY = 'blast_insta_v1';
const LANGS = ['en', 'es'];
const MAX_EMAIL = 3;
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const PREVIEW_KEY = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
const INSTA_TX = `(product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')`;
const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')`;

// Teto de frequência global (mesmas envs da v4): pula quem já recebeu FREQ_CAP
// e-mails de qualquer campanha na janela FREQ_WINDOW_HOURS. Sem isto, este
// lançamento (110k+/3d) empilha em cima de quem a v4 e o abandono já cansaram,
// e a reclamação de spam derruba a caixa de entrada de toda a base.
const FREQ_CAP = (() => {
    const n = parseInt(process.env.BLAST_FREQ_CAP ?? '4', 10);
    return Number.isFinite(n) && n >= 0 ? n : 4;
})();
const FREQ_WINDOW_HOURS = (() => {
    const n = parseInt(process.env.BLAST_FREQ_WINDOW_HOURS || '24', 10);
    return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
})();
const FUNNEL_URL = {
    en: 'https://go.zappdetect.com/insta-en/',
    es: 'https://go.zappdetect.com/insta-es/',
};
const TERMINAL_STATUSES = "('sent','invalid','skipped','error')";
const DRIP_GAP_HOURS = {
    2: parseInt(process.env.BLAST_INSTA_LAUNCH_DRIP_2 || '24', 10),
    3: parseInt(process.env.BLAST_INSTA_LAUNCH_DRIP_3 || '48', 10),
};

const BLAST_ASSETS = { en: {}, es: {} };
function emptyStatus() {
    return {
        running: false, language: null, emailNum: null, total: 0, processed: 0, success: 0, failed: 0,
        invalid: 0, skipped: 0, softFailed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = { en: emptyStatus(), es: emptyStatus() };

async function parseAcResponse(r) {
    const text = await r.text();
    if (!text) return { result_code: 0, result_message: 'empty response', _http: r.status };
    try { return JSON.parse(text); }
    catch (e) { return { result_code: 0, result_message: text.slice(0, 200), _http: r.status }; }
}
async function acApiV1Get(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    return parseAcResponse(r);
}
async function acApiV1Post(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    return parseAcResponse(r);
}

function getLanguageVariants(lang) {
    if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
    if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
    return [lang];
}
function isValidEmailFormat(email) {
    if (!email || typeof email !== 'string') return false;
    const e = email.trim();
    if (e.length < 6 || e.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(e)) return false;
    if (e.includes('..')) return false;
    const m = e.match(/^([^@]+)@([^@]+)$/);
    if (!m) return false;
    if (m[2].startsWith('.') || m[2].endsWith('.')) return false;
    return /\.[a-z]{2,}$/i.test(m[2]);
}
function isPermanentSendFailure(message) {
    const msg = (message || '').toLowerCase();
    return /not to receive|unsubscrib|does not exist|no longer|invalid email|bad email|hard bounce|bounce/.test(msg);
}

function buildFunnelUrl(language, emailNum = 1) {
    const base = FUNNEL_URL[language] || FUNNEL_URL.en;
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: 'email_blast_insta',
        utm_medium: 'email',
        utm_campaign: 'insta_launch',
        utm_content: `blast_insta_${emailNum}`,
        src: 'ac_blast_insta',
    });
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

// Rastreio próprio (o do AC não chega no nosso banco). Sem isto o lançamento
// Gram Detect — o 2º maior volume — fica cego: não dá pra saber se funciona nem
// alimentar os segmentos de openers/clickers com quem abriu/clicou aqui.
const TRACKING_BASE = baseLinks();
function trackedHref(url, language, emailNum) {
    if (process.env.BLAST_INSTA_TRACKING === '0') return url;
    const qs = new URLSearchParams({ e: '%EMAIL%', c: BLAST_CATEGORY, l: language, n: String(emailNum), url });
    return `${TRACKING_BASE}/t/click?${qs.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}
function openPixel(language, emailNum) {
    if (process.env.BLAST_INSTA_TRACKING === '0') return '';
    return `<img src="${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}" width="1" height="1" style="display:none;border:0;height:1px;width:1px;" alt="" />`;
}

const COPY = {
    en: {
        1: {
            subject: 'You can now check any Instagram profile 👀',
            greeting: 'Hi there,',
            paragraphs: [
                `Good news — we just released a new tool, and because you're already part of ZapSpy, you get early access.`,
                `You can now run a discreet check on <strong>any Instagram profile</strong>. Our system scans the public activity and shows you what's really going on behind a profile — who they interact with the most, the photos and stories that stand out, and more.`,
                `It takes less than a minute and your <strong>first analysis is free</strong>. Just enter the @username you're curious about and let the system do the rest.`,
                `Everything is 100% discreet — the profile owner is never notified.`,
            ],
            cta: 'Check a Profile Now',
        },
        2: {
            subject: 'Have you tried the Instagram checker yet?',
            greeting: 'Hi,',
            paragraphs: [
                `A quick follow-up: thousands of ZapSpy members already ran an Instagram check this week.`,
                `If there's a profile on your mind, the scan is still open for you — photos, top interactions, stories and the private activity our system flags.`,
                `It takes under a minute. The person is never notified.`,
            ],
            cta: 'Run The Check',
        },
        3: {
            subject: 'Last reminder: check any Instagram @ for free',
            greeting: 'Hi,',
            paragraphs: [
                `Last note on the Instagram tool we opened for ZapSpy members.`,
                `Your free first analysis is still reserved. After this we stop holding the slot.`,
                `Tap below, enter the @, and see what the scan finds. 100% discreet.`,
            ],
            cta: 'Check The Profile',
        },
    },
    es: {
        1: {
            subject: 'Ya puedes revisar cualquier perfil de Instagram 👀',
            greeting: 'Hola,',
            paragraphs: [
                `Buena noticia — lanzamos una herramienta nueva, y como ya formas parte de ZapSpy, tienes acceso anticipado.`,
                `Ahora puedes hacer una revisión discreta de <strong>cualquier perfil de Instagram</strong>. El sistema escanea la actividad pública y te muestra lo que realmente pasa detrás: con quién más interactúan, fotos, stories y más.`,
                `Toma menos de un minuto y tu <strong>primer análisis es gratis</strong>. Solo entra el @ que te genera duda.`,
                `100% discreto — el dueño del perfil nunca se entera.`,
            ],
            cta: 'Revisar Un Perfil',
        },
        2: {
            subject: '¿Ya probaste el checker de Instagram?',
            greeting: 'Hola,',
            paragraphs: [
                `Seguimiento rápido: miles de miembros de ZapSpy ya corrieron un chequeo de Instagram esta semana.`,
                `Si hay un perfil en tu cabeza, el escaneo sigue abierto: fotos, interacciones, stories y la actividad que el sistema marca.`,
                `Menos de un minuto. La persona nunca se entera.`,
            ],
            cta: 'Correr El Chequeo',
        },
        3: {
            subject: 'Último aviso: revisa cualquier @ de Instagram gratis',
            greeting: 'Hola,',
            paragraphs: [
                `Último aviso sobre la herramienta de Instagram que abrimos para miembros de ZapSpy.`,
                `Tu primer análisis gratis sigue reservado. Después de esto dejamos de guardar el lugar.`,
                `Toca abajo, entra el @ y mira lo que encuentra el escaneo. 100% discreto.`,
            ],
            cta: 'Revisar El Perfil',
        },
    },
};

function buildEmailHtml(language = 'en', emailNum = 1) {
    const c = (COPY[language] || COPY.en)[emailNum] || COPY.en[1];
    const ctaHref = trackedHref(buildFunnelUrl(language, emailNum), language, emailNum);
    const supportEmail = 'suportwhatsdetect@gmail.com';
    const address = 'ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR';
    const unsub = language === 'es' ? 'Cancelar suscripción' : 'Unsubscribe';
    const help = language === 'es' ? '¿Necesitas ayuda?' : 'Need Help?';
    const helpText = language === 'es'
        ? 'Si tienes preguntas, responde o escríbenos:'
        : 'If you have any questions, just reply or contact us:';
    const signoff = language === 'es' ? 'El equipo de ZapSpy.ai' : 'Enjoy,<br>The ZapSpy.ai Team';
    const paragraphsHtml = c.paragraphs.map(s => `<p>${s}</p>`).join('\n');
    return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0; padding:0; background-color:#f4f4f4; font-family:Arial, Helvetica, sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;">
<tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff; border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px; color:#333333; font-size:15px; line-height:1.6;">
<p>${c.greeting}</p>
${paragraphsHtml}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background-color:#d62976; border-radius:6px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block; padding:15px 34px; color:#ffffff; text-decoration:none; font-size:15px; font-weight:bold;">${c.cta}</a>
</td></tr>
</table>
<p>${signoff}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none; border-top:1px solid #eeeeee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px; color:#333333; font-size:13px;">
<p><strong>${help}</strong></p>
<p>${helpText} <a href="mailto:${supportEmail}" style="color:#d62976;">${supportEmail}</a></p>
</td></tr>
<tr><td style="padding:20px 40px 30px 40px; color:#999999; font-size:11px; text-align:center;">
<p>${address}</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999999;">${unsub}</a> | <a href="https://zapspy.ai/privacy" style="color:#999999;">Privacy Policy</a></p>
</td></tr>
</table>
</td></tr>
</table>
${openPixel(language, emailNum)}</body>
</html>`;
}

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_insta_full (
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
    await pool.queryRetry(`
        INSERT INTO blast_assets_insta_full (language, email_num, list_id, message_id, campaign_id, updated_at)
        SELECT language, 1, list_id, message_id, campaign_id, NOW()
        FROM blast_assets_insta
        WHERE campaign_id IS NOT NULL
        ON CONFLICT (language, email_num) DO NOTHING
    `).catch(() => {});
}

async function loadAssetsFromDb() {
    await ensureAssetsTable();
    const r = await pool.queryRetry(`SELECT language, email_num, list_id, message_id, campaign_id FROM blast_assets_insta_full`);
    for (const l of LANGS) BLAST_ASSETS[l] = {};
    for (const row of r.rows) {
        if (!BLAST_ASSETS[row.language]) BLAST_ASSETS[row.language] = {};
        BLAST_ASSETS[row.language][row.email_num] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
    }
}

async function createAssetsForEmail(language, emailNum) {
    await loadAssetsFromDb();
    if (BLAST_ASSETS[language]?.[emailNum]?.campaignId) return BLAST_ASSETS[language][emailNum];

    let listId = null;
    for (const n of Object.keys(BLAST_ASSETS[language] || {})) {
        if (BLAST_ASSETS[language][n]?.listId) { listId = BLAST_ASSETS[language][n].listId; break; }
    }
    if (!listId) {
        const created = await acService.apiRequest('POST', 'lists', {
            list: {
                name: `ZapSpy - Insta Launch ${language.toUpperCase()}`,
                stringid: `zapspy-insta-launch-${language}`,
                sender_url: 'https://xaimonitor.com',
                sender_reminder: language === 'es'
                    ? 'Te registraste en el servicio de monitoreo ZapSpy.ai.'
                    : 'You signed up for ZapSpy phone-number monitoring.',
            },
        });
        listId = created?.list?.id ? parseInt(created.list.id, 10) : null;
        if (!listId) throw new Error(`Failed to create AC list ${language}: ${JSON.stringify(created).slice(0, 200)}`);
    }

    const html = buildEmailHtml(language, emailNum);
    const subject = (COPY[language] || COPY.en)[emailNum].subject;
    const msgPayload = {
        format: 'html', subject,
        fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
        priority: '0', charset: 'utf-8', encoding: 'quoted-printable', html, textcopy: '',
    };
    msgPayload[`p[${listId}]`] = String(listId);
    const mr = await acApiV1Post('message_add', msgPayload);
    if (!mr || mr.result_code === 0 || !mr.id) throw new Error(`message_add failed: ${mr?.result_message || JSON.stringify(mr).slice(0, 200)}`);
    const messageId = parseInt(mr.id, 10);

    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const cpPayload = {
        type: 'single', name: `Insta Launch ${language.toUpperCase()} #${emailNum}`, sdate,
        status: '0', public: '1', tracklinks: 'all', tracklinksanalytics: '0',
        trackreads: '1', trackreadsanalytics: '0', htmlunsub: '1', textunsub: '1',
    };
    cpPayload[`p[${listId}]`] = String(listId);
    cpPayload[`m[${messageId}]`] = '100';
    const cr = await acApiV1Post('campaign_create', cpPayload);
    if (!cr || cr.result_code === 0 || !cr.id) throw new Error(`campaign_create failed: ${cr?.result_message || JSON.stringify(cr).slice(0, 200)}`);
    const campaignId = parseInt(cr.id, 10);

    await pool.queryRetry(`
        INSERT INTO blast_assets_insta_full (language, email_num, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (language, email_num) DO UPDATE
        SET list_id=$3, message_id=$4, campaign_id=$5, updated_at=NOW()
    `, [language, emailNum, listId, messageId, campaignId]);
    if (!BLAST_ASSETS[language]) BLAST_ASSETS[language] = {};
    BLAST_ASSETS[language][emailNum] = { listId, messageId, campaignId };
    console.log(`✓ blast_assets_insta_full ${language}#${emailNum}: list=${listId} camp=${campaignId}`);
    return BLAST_ASSETS[language][emailNum];
}

loadAssetsFromDb().catch(err => console.error('blast-insta: loadAssetsFromDb failed:', err.message));

async function getBlastAudience(language, emailNum = 1, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const variants = getLanguageVariants(language);
    const ph = variants.map((_, i) => `$${i + 1}`).join(', ');
    const catIdx = variants.length + 1;
    const langIdx = variants.length + 2;
    const numIdx = variants.length + 3;
    const params = [...variants, BLAST_CATEGORY, language, emailNum];
    const dripGap = DRIP_GAP_HOURS[emailNum] || 0;
    const prevJoin = emailNum > 1 ? `JOIN prev p ON p.email = aud.email` : '';
    const prevCte = emailNum > 1 ? `,
        prev AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category = $${catIdx} AND language = $${langIdx} AND email_num = ${emailNum - 1} AND status = 'sent'
              AND sent_at <= NOW() - INTERVAL '${dripGap} hours'
            GROUP BY 1
        )` : '';

    const freqCte = FREQ_CAP > 0 ? `,
        freqcap AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE status = 'sent' AND sent_at > NOW() - INTERVAL '${FREQ_WINDOW_HOURS} hours'
            GROUP BY 1
            HAVING COUNT(*) >= ${FREQ_CAP}
        )` : '';
    const freqJoin = FREQ_CAP > 0 ? `LEFT JOIN freqcap fc ON fc.email = aud.email` : '';
    const freqWhere = FREQ_CAP > 0 ? `AND fc.email IS NULL` : '';

    const sql = `
        WITH aud AS (
            SELECT LOWER(l.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone, MAX(l.created_at) AS last_seen
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${ph})
            GROUP BY 1
            UNION ALL
            SELECT LOWER(t.email), MAX(t.name), MAX(t.phone), MAX(t.created_at)
            FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${ph})
            GROUP BY 1
        ), insta_buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status = 'approved' AND email IS NOT NULL AND email <> '' AND ${INSTA_TX} AND NOT ${CREDITS_TX}
        ), zap_buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status = 'approved' AND email IS NOT NULL AND email <> '' AND NOT ${INSTA_TX} AND NOT ${CREDITS_TX}
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category = $${catIdx} AND language = $${langIdx} AND email_num = $${numIdx}
              AND status IN ${TERMINAL_STATUSES}
            GROUP BY 1
        )${prevCte}${freqCte}
        SELECT aud.email, MAX(aud.name) AS name, MAX(aud.phone) AS phone
        FROM aud
        LEFT JOIN insta_buyers ib ON ib.email = aud.email
        LEFT JOIN zap_buyers zb ON zb.email = aud.email
        LEFT JOIN already a ON a.email = aud.email
        ${prevJoin}
        ${freqJoin}
        WHERE ib.email IS NULL AND a.email IS NULL ${freqWhere}
          AND ${blastGuard.hygieneClause('aud.email')}
        GROUP BY aud.email
        ORDER BY MAX(CASE WHEN zb.email IS NOT NULL THEN 0 ELSE 1 END), MAX(aud.last_seen) DESC NULLS LAST
        ${limitClause}
    `;
    const r = await pool.queryRetry(sql, params);
    return r.rows;
}

router.post('/api/admin/dispatch/blast-insta/create-assets', authenticateToken, async (req, res) => {
    try {
        const langs = LANGS.includes(req.body?.language) ? [req.body.language] : LANGS;
        const results = [];
        for (const lang of langs) {
            for (let n = 1; n <= MAX_EMAIL; n++) {
                results.push({ language: lang, emailNum: n, ...(await createAssetsForEmail(lang, n)) });
            }
        }
        res.json({ success: true, results, assets: BLAST_ASSETS });
    } catch (error) {
        console.error('blast-insta/create-assets error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast-insta/assets', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        res.json({ success: true, assets: BLAST_ASSETS });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/api/admin/dispatch/blast-insta/preview/:language', authenticateToken, (req, res) => {
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});
router.get('/api/admin/dispatch/blast-insta/preview-public/:language', (req, res) => {
    if (req.query.key !== PREVIEW_KEY) return res.status(403).send('Forbidden');
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

router.post('/api/admin/dispatch/blast-insta/test', authenticateToken, async (req, res) => {
    try {
        const { email, language = 'en', emailNum = 1 } = req.body || {};
        if (!email) return res.status(400).json({ error: 'email is required' });
        const lang = LANGS.includes(language) ? language : 'en';
        const n = Math.min(Math.max(parseInt(emailNum, 10) || 1, 1), MAX_EMAIL);
        await loadAssetsFromDb();
        if (!BLAST_ASSETS[lang]?.[n]?.campaignId) await createAssetsForEmail(lang, n);
        const asset = BLAST_ASSETS[lang][n];
        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed');
        if (asset.listId) await acService.subscribeToList(contactId, asset.listId);
        const sendRes = await acApiV1Get('campaign_send', { email, campaignid: asset.campaignId, messageid: 0, type: 'mime', action: 'send' });
        await acService.releaseAfterSend(contactId, asset.listId, email);
        if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
        res.json({ success: true, email, language: lang, emailNum: n });
    } catch (error) {
        console.error('blast-insta/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast-insta/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.query.language) ? req.query.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.query.emailNum || '1', 10), 1), MAX_EMAIL);
        const rows = await getBlastAudience(language, emailNum, null);
        res.json({ success: true, language, emailNum, audience: rows.length });
    } catch (e) {
        console.error('blast-insta/audience-count error:', e);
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

router.get('/api/admin/dispatch/blast-insta/status', authenticateToken, (_req, res) => {
    res.json({ success: true, status: { en: decorateStatus(blastStatus.en), es: decorateStatus(blastStatus.es) } });
});

router.get('/api/admin/dispatch/blast-insta/metrics', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.query.language) ? req.query.language : 'en';
        const sentLog = await pool.queryRetry(`
            SELECT COUNT(*) FILTER (WHERE status='sent')::int AS sent,
                   COUNT(*) FILTER (WHERE status='invalid')::int AS invalid,
                   COUNT(*) FILTER (WHERE status='error')::int AS error
            FROM email_dispatch_log WHERE category = $1 AND language = $2
        `, [BLAST_CATEGORY, language]);
        const remaining = await getBlastAudience(language, 1, 1);
        res.json({
            success: true, language,
            dispatch: {
                sent_total: sentLog.rows[0]?.sent ?? 0,
                invalid: sentLog.rows[0]?.invalid ?? 0,
                error: sentLog.rows[0]?.error ?? 0,
                audience_remaining: remaining.length ? '…' : 0,
            },
            live: decorateStatus(blastStatus[language] || emptyStatus()),
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/dispatch/blast-insta/start', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const emailNum = Math.min(Math.max(parseInt(req.body?.emailNum || '1', 10), 1), MAX_EMAIL);
        const { dryRun = false, limit = null } = req.body || {};
        const concurrency = Math.min(Math.max(parseInt(req.body?.concurrency, 10) || 2, 1), 4);
        if (blastStatus[language].running) return res.status(409).json({ error: `Blast insta ${language} already running`, status: blastStatus[language] });
        await loadAssetsFromDb();
        if (!BLAST_ASSETS[language]?.[emailNum]?.campaignId && !dryRun) await createAssetsForEmail(language, emailNum);
        const audience = await getBlastAudience(language, emailNum, limit);
        if (!audience.length) return res.json({ success: true, message: 'No leads to send', audience: 0 });
        const batchId = `blast_insta_${Date.now()}_${language}_${emailNum}`;
        blastStatus[language] = {
            ...emptyStatus(), running: true, language, emailNum,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        res.json({ success: true, started: true, language, emailNum, audience: audience.length, batchId, dryRun, concurrency });
        runBlast(language, emailNum, audience, batchId, dryRun, concurrency).catch(err => {
            blastStatus[language].errors.push(err.message);
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
        });
    } catch (error) {
        console.error('blast-insta/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast-insta/stop', authenticateToken, (req, res) => {
    const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
    if (!blastStatus[language].running) return res.json({ success: true, result: 'not running' });
    blastStatus[language].running = false;
    blastStatus[language].finishedAt = new Date().toISOString();
    blastStatus[language].errors.push('manual_stop');
    res.json({ success: true, result: 'stop requested' });
});

async function runBlast(language, emailNum, audience, batchId, dryRun, concurrency = 2) {
    console.log(`[blast-insta] start lang=${language} #${emailNum} audience=${audience.length}`);
    const status = blastStatus[language];
    if (!dryRun && blastGuard.idiomaPausado(language, 'blast_insta')) {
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
        status.errors.push(`No campaign_id for ${language}#${emailNum}`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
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
        } catch (_) {}
        return await syncWithRetry(lead);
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
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId, emailNum]).catch(() => {});
                        continue;
                    }
                    const contactId = await resolveContactId(lead);
                    if (!contactId) {
                        status.failed++; status.softFailed = (status.softFailed || 0) + 1;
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
                            await new Promise(r => setTimeout(r, 400));
                            continue;
                        }
                    }
                    const sendRes = await acApiV1Get('campaign_send', {
                        email: lead.email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send',
                    });
                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
                    await acService.releaseAfterSend(contactId, listId, lead.email);
                }
                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'sent', $3, NOW(), NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='sent', batch_id=$3, sent_at=NOW()
                `, [lead.email, language, batchId, emailNum]).catch(() => {});
                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    status.skipped = (status.skipped || 0) + 1;
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'skipped', $3, NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$3
                    `, [lead.email, language, batchId, emailNum]).catch(() => {});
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

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-insta] done lang=${language} #${emailNum} sent=${status.success} failed=${status.failed}`);
}

async function lastLaunchSentAt(language, emailNum) {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS last FROM email_dispatch_log
         WHERE category = $1 AND language = $2 AND email_num = $3 AND status = 'sent'`,
        [BLAST_CATEGORY, language, emailNum]
    );
    return r.rows[0]?.last ? new Date(r.rows[0].last) : null;
}

let _htmlRefreshed = false;
async function refreshMessageHtml(language, emailNum) {
    const asset = BLAST_ASSETS[language]?.[emailNum];
    if (!asset?.messageId) return;
    try {
        const c = (COPY[language] || COPY.en)[emailNum] || COPY.en[1];
        const payload = {
            id: asset.messageId,
            format: 'html',
            subject: c.subject,
            html: buildEmailHtml(language, emailNum),
            fromemail: BLAST_FROM_EMAIL,
            fromname: 'ZapSpy.ai',
        };
        if (asset.listId) payload[`p[${asset.listId}]`] = String(asset.listId);
        const r = await acApiV1Post('message_edit', payload);
        if (r?.result_code === 0) {
            console.error(`[blast-insta] message_edit ${language}#${emailNum} recusado: ${r.result_message}`);
        } else {
            console.log(`[blast-insta] HTML de ${language}#${emailNum} atualizado (rastreio de abertura/clique)`);
        }
    } catch (e) {
        console.error(`[blast-insta] refresh HTML ${language}#${emailNum} falhou: ${e.message}`);
    }
}

async function autoDriveLaunch() {
    if (process.env.BLAST_INSTA_LAUNCH_AUTO !== '1') return;
    try {
        await loadAssetsFromDb();

        // Uma vez por boot: reescreve o HTML das campanhas já existentes no AC pra
        // injetar pixel/link rastreado (as mensagens foram criadas antes do rastreio
        // existir, então estavam cegas). Fora do laço de idiomas porque o driver
        // pula quem já está disparando e o refresh nunca rodaria.
        if (!_htmlRefreshed && process.env.BLAST_INSTA_TRACKING !== '0') {
            for (const lang of LANGS) {
                for (let n = 1; n <= MAX_EMAIL; n++) {
                    if (BLAST_ASSETS[lang]?.[n]?.messageId) await refreshMessageHtml(lang, n);
                }
            }
            _htmlRefreshed = true;
        }

        const residual = parseInt(process.env.BLAST_INSTA_LAUNCH_RESIDUAL || '40', 10);
        const gapMin = Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_GAP_MIN || '60', 10), 1);
        const batchLimit = await blastGuard.budgetFor(
            Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_BATCH || '1000', 10), 50), 'insta-launch');
        if (batchLimit <= 0) return;
        const concurrency = Math.min(Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_CONCURRENCY || '2', 10), 1), 4);

        for (const lang of LANGS) {
            if (blastStatus[lang].running) continue;
            for (let n = 1; n <= MAX_EMAIL; n++) {
                if (!BLAST_ASSETS[lang]?.[n]?.campaignId) {
                    try { await createAssetsForEmail(lang, n); }
                    catch (e) { console.error(`[blast-insta-launch-auto] asset ${lang}#${n}: ${e.message}`); }
                }
            }
            await loadAssetsFromDb();
            if (!BLAST_ASSETS[lang]?.[1]?.campaignId) continue;

            const cnt = {};
            for (let n = 1; n <= MAX_EMAIL; n++) {
                if (!BLAST_ASSETS[lang]?.[n]?.campaignId) { cnt[n] = 0; continue; }
                const probe = await getBlastAudience(lang, n, residual + 1);
                cnt[n] = probe.length;
            }
            console.log(`[blast-insta-launch-auto] ${lang} probe: ${Object.keys(cnt).map(n => `#${n}=${cnt[n]}`).join(' ')}`);

            let target = null;
            for (let n = 1; n <= MAX_EMAIL; n++) {
                if (cnt[n] > residual) { target = n; break; }
            }
            if (!target) {
                for (let n = 1; n <= MAX_EMAIL; n++) {
                    if (cnt[n] === 0) continue;
                    const last = await lastLaunchSentAt(lang, n);
                    if (!last || (Date.now() - last.getTime()) >= gapMin * 60 * 1000) { target = n; break; }
                }
            }
            if (!target) continue;

            const audience = await getBlastAudience(lang, target, batchLimit);
            if (!audience.length) continue;
            const batchId = `blast_insta_auto_${Date.now()}_${lang}_${target}`;
            blastStatus[lang] = {
                ...emptyStatus(), running: true, language: lang, emailNum: target,
                total: audience.length, startedAt: new Date().toISOString(),
                lastUpdate: new Date().toISOString(), batchId,
            };
            console.log(`[blast-insta-launch-auto] sending ${lang}#${target} audience=${audience.length}`);
            runBlast(lang, target, audience, batchId, false, concurrency).catch((err) => {
                blastStatus[lang].running = false;
                blastStatus[lang].finishedAt = new Date().toISOString();
                console.error('[blast-insta-launch-auto] runBlast:', err.message);
            });
        }
    } catch (e) {
        console.error('[blast-insta-launch-auto] error:', e.message);
    }
}

module.exports = router;
module.exports.autoDriveLaunch = autoDriveLaunch;
