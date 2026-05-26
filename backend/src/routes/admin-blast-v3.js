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
const { AC_API_URL, AC_API_KEY } = require('../config');

const TRACKING_BASE = 'https://zapspy-funnel-production.up.railway.app';
const BLAST_CATEGORY = 'blast_recovery_v3';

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

async function acApiV1Get(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    return r.json();
}

async function acApiV1Post(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    return r.json();
}

// ==================== EMAIL TEMPLATES ====================

function buildRecoveryUrl(language, emailNum = 1, funnelSource = 'main') {
    const pages = { 1: 'offer', 2: 'lastchance', 3: 'expired' };
    const page = pages[emailNum] || 'offer';

    let base;
    if (language === 'es') {
        base = funnelSource === 'mtz'
            ? `https://go.zappdetect.com/mtz-es/remarketing/${page}/`
            : `https://go.zappdetect.com/espanhol/remarketing/${page}/`;
    } else {
        base = funnelSource === 'mtz'
            ? `https://go.zappdetect.com/mtz-en/remarketing/${page}/`
            : `https://go.zappdetect.com/ingles/remarketing/${page}/`;
    }
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: `email_blast_${language}`,
        utm_medium: 'email',
        utm_campaign: BLAST_CATEGORY,
        utm_content: `blast_email${emailNum}`,
        src: 'ac_blast',
    });
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

function trackedClick(rawUrl, language, emailNum = 1) {
    return `${TRACKING_BASE}/t/click?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}&url=${encodeURIComponent(rawUrl)}`;
}

function buildEmailHtml(language, emailNum = 1, funnelSource = 'main') {
    const recoveryUrl = buildRecoveryUrl(language, emailNum, funnelSource);
    const ctaHref = trackedClick(recoveryUrl, language, emailNum);
    const pixelUrl = `${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}`;

    const prices = {
        en: { 1: '$37', 2: '$27', 3: '$17' },
        es: { 1: '$27', 2: '$18', 3: '$9' },
    };
    const price = prices[language][emailNum] || prices[language][1];

    // ==== WAVE 3 — angulos novos ====
    // 1) Reverse search ("alguem procurou VOCE")
    // 2) System notification ("scan incompleto, falta 1 etapa")
    // 3) Final notice ("apagamos seus dados em 24h")
    const templates = {
        en: {
            1: {
                badge: 'heads up',
                title: `Someone looked up your number this week`,
                body: `<p style="margin:18px 0;">Wanted to give you a quick heads up.</p>
<p style="margin:18px 0;">This past week, our records show a few different people running searches against your phone number on platforms like ours. We can't say who they are, but the pattern was unusual enough that we figured you'd want to know.</p>
<p style="margin:18px 0;">If you're curious, you can flip the script and run the same kind of scan you almost did — but in reverse. It'd show you who's been digging into your life lately, and what comes up about them.</p>
<p style="margin:18px 0;">Same tool, same database. Just pointing the other way.</p>`,
                cta: `Show me who's looking`,
                urgency: `Reverse lookup access: ${price}. 60-day money back.`,
            },
            2: {
                badge: 'almost there',
                title: `Your scan is almost ready — 1 step left`,
                body: `<p style="margin:18px 0;">Hey,</p>
<p style="margin:18px 0;">Just a quick note about the scan you started last week. It's technically still open on our side — about two thirds of the way done — and it's been sitting there waiting for you to finish.</p>
<p style="margin:18px 0;">Wrapping it up takes maybe thirty seconds. After that you get the full picture: profile photos, account name, hidden activity, deleted-message indicators, the whole thing.</p>
<p style="margin:18px 0;">If you don't finish it, the partial data eventually expires and you'd need to start over from zero. No pressure — just didn't want you to lose it without knowing.</p>`,
                cta: `Finish my scan (${price})`,
                urgency: 'Partial data expires after about 48h. 60-day money-back guarantee.',
            },
            3: {
                badge: 'heads up',
                title: `We're cleaning up old report data tomorrow`,
                body: `<p style="margin:18px 0;">This is the last automatic email you will receive about this report.</p>
<p style="margin:18px 0;">Your scan results have been on hold in our servers since you ran the search. Storage policy forces us to <strong style="color:#dc2626;">permanently erase</strong> all unclaimed data after a set window.</p>
<div style="background:#fff7ed;padding:16px;border-radius:10px;margin:16px 0;border-left:4px solid #f97316;">
<strong style="color:#9a3412;">⏰ 24 hours left</strong>
<p style="margin:8px 0 0 0;font-size:14px;color:#7c2d12;">After that, the data is gone for good. We cannot restore it. You would have to run a brand-new scan from zero.</p>
</div>
<p style="margin:18px 0;">If you still want to know what we found, this is your moment.</p>
<p style="margin:18px 0;font-size:15px;color:#64748b;">60-day money-back guarantee. If the report does not show what you need, we refund 100%.</p>`,
                cta: `CLAIM MY REPORT — ${price}`,
                urgency: 'Final reminder. Data purges in 24h.',
            },
        },
        es: {
            1: {
                badge: 'aviso',
                title: `Alguien buscó tu número esta semana`,
                body: `<p style="margin:18px 0;">Te quería avisar algo rápido.</p>
<p style="margin:18px 0;">Esta semana, nuestros registros muestran que algunas personas distintas buscaron tu número de teléfono en plataformas como la nuestra. No podemos decirte quiénes son, pero el patrón fue lo suficientemente raro para que pensáramos que querrías saber.</p>
<p style="margin:18px 0;">Si te da curiosidad, podés darle la vuelta y hacer el mismo tipo de búsqueda que casi hiciste — pero al revés. Te mostraría quién ha estado investigándote últimamente, y qué aparece sobre ellos.</p>
<p style="margin:18px 0;">La misma herramienta, la misma base de datos. Apuntando para el otro lado.</p>`,
                cta: `Ver quién me está buscando`,
                urgency: `Acceso búsqueda inversa: ${price}. Garantía 60 días.`,
            },
            2: {
                badge: 'casi listo',
                title: `Tu reporte está casi listo — falta 1 paso`,
                body: `<p style="margin:18px 0;">Hola,</p>
<p style="margin:18px 0;">Una nota rápida sobre el escaneo que iniciaste la semana pasada. Técnicamente sigue abierto de nuestro lado — más o menos dos tercios completado — y está esperando que lo termines.</p>
<p style="margin:18px 0;">Cerrarlo lleva unos treinta segundos. Después tenés el panorama completo: foto de perfil, nombre real, actividad oculta, indicadores de mensajes borrados, todo.</p>
<p style="margin:18px 0;">Si no lo terminás, los datos parciales eventualmente expiran y tendrías que empezar de cero. Sin presión — solo no quería que lo perdieras sin avisarte.</p>`,
                cta: `Terminar mi escaneo (${price})`,
                urgency: 'Datos parciales expiran en ~48h. Garantía de 60 días.',
            },
            3: {
                badge: 'aviso',
                title: `Vamos a limpiar reportes antiguos mañana`,
                body: `<p style="margin:18px 0;">Este es el último correo automático que recibirás sobre este reporte.</p>
<p style="margin:18px 0;">Los resultados del escaneo han estado en espera en nuestros servidores desde que hiciste la búsqueda. Nuestra política de almacenamiento nos obliga a <strong style="color:#dc2626;">borrar permanentemente</strong> todos los datos no reclamados después de un periodo determinado.</p>
<div style="background:#fff7ed;padding:16px;border-radius:10px;margin:16px 0;border-left:4px solid #f97316;">
<strong style="color:#9a3412;">⏰ 24 horas restantes</strong>
<p style="margin:8px 0 0 0;font-size:14px;color:#7c2d12;">Después de eso, los datos se pierden para siempre. No los podemos restaurar. Tendrías que hacer un escaneo nuevo desde cero.</p>
</div>
<p style="margin:18px 0;">Si todavía quieres saber lo que encontramos, este es tu momento.</p>
<p style="margin:18px 0;font-size:15px;color:#64748b;">Garantía de 60 días. Si el reporte no muestra lo que necesitas, te devolvemos el 100%.</p>`,
                cta: `RECLAMAR MI REPORTE — ${price}`,
                urgency: 'Recordatorio final. Los datos se borran en 24h.',
            },
        },
    };

    const t = templates[language][emailNum] || templates[language][1];
    const badgeColor = emailNum === 3 ? '#dc2626' : emailNum === 2 ? '#3b82f6' : '#7c3aed';
    const ctaColor = emailNum === 3 ? '#dc2626' : emailNum === 2 ? '#3b82f6' : '#7c3aed';

    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a2e;">
<center style="width:100%;background:#f4f5f7;padding:24px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e6e8ec;">
    <tr><td style="padding:28px 28px 12px 28px;text-align:center;">
      <div style="font-size:13px;font-weight:700;letter-spacing:1.5px;color:${badgeColor};text-transform:uppercase;">${t.badge}</div>
      <h1 style="font-size:24px;line-height:1.3;margin:8px 0 0 0;color:#0f172a;">${t.title}</h1>
    </td></tr>
    <tr><td style="padding:8px 28px 0 28px;font-size:16px;line-height:1.55;color:#334155;">
      ${t.body}
    </td></tr>
    <tr><td style="padding:24px 28px 8px 28px;text-align:center;">
      <a href="${ctaHref}" style="display:inline-block;background:${ctaColor};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 32px;border-radius:999px;">${t.cta}</a>
      <div style="font-size:12px;color:#94a3b8;margin-top:10px;">${t.urgency}</div>
    </td></tr>
    <tr><td style="padding:18px 28px 28px 28px;font-size:13px;color:#94a3b8;text-align:center;line-height:1.6;border-top:1px solid #f1f5f9;margin-top:18px;">
      ${language === 'en' ? 'You\'re receiving this because you used the ZapSpy phone-number checker.' : 'Recibes este correo porque usaste el verificador de números ZapSpy.'}<br>
      <a href="%UNSUBSCRIBELINK%" style="color:#94a3b8;text-decoration:underline;">${language === 'en' ? 'Unsubscribe' : 'Cancelar suscripción'}</a> &middot;
      <a href="https://xaimonitor.com/privacy" style="color:#94a3b8;text-decoration:underline;">${language === 'en' ? 'Privacy' : 'Privacidad'}</a>
    </td></tr>
  </table>
</center>
<img src="${pixelUrl}" width="1" height="1" style="display:none;border:0;" alt="" />
</body></html>`;
}

// ==== WAVE 3 SUBJECTS — versao 3.1 (humanizados, anti-spam) ====
const SUBJECTS = {
    en: {
        1: 'quick heads up about your number search',
        2: 'your scan — 1 thing missing',
        3: 'cleaning up old reports tomorrow (yours included)',
    },
    es: {
        1: 'aviso rápido sobre tu búsqueda',
        2: 'tu reporte — falta 1 paso',
        3: 'vamos a limpiar reportes antiguos mañana',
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
        fromemail: 'noreply@xaimonitor.com',
        fromname: 'ZapSpy.ai',
        reply2: 'noreply@xaimonitor.com',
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
    if (![1, 2, 3].includes(emailNum)) return res.status(400).send('emailNum must be 1, 2, or 3');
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
    if (![1, 2, 3].includes(emailNum)) return res.status(400).send('emailNum must be 1, 2, or 3');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang, emailNum));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast3/test', authenticateToken, async (req, res) => {
    try {
        const { email, language, emailNum = 1 } = req.body || {};
        if (!email || !language) return res.status(400).json({ error: 'email and language are required' });
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });

        const subject = SUBJECTS[language][emailNum];
        const html = buildEmailHtml(language, emailNum).replace(/%EMAIL%/g, encodeURIComponent(email));

        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed');

        const msgRes = await acApiV1Post('message_add', {
            'p[1]': '1',
            format: 'mime',
            htmlconstructor: 'editor',
            fromemail: 'noreply@xaimonitor.com',
            fromname: 'ZapSpy.ai',
            subject,
            html,
        });

        if (msgRes.id) {
            await acApiV1Get('campaign_send', {
                email,
                messageid: msgRes.id,
                type: 'mime',
                action: 'send',
            });
            acService.fullCleanupByEmail(email).catch(() => {});
            res.json({ success: true, sentTo: email, language, emailNum, subject, messageId: msgRes.id });
        } else {
            throw new Error('message_add failed: ' + JSON.stringify(msgRes));
        }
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

// Filtra: nao-compradores que ainda nao receberam blast_recovery_v3 com aquele email_num.
// Ignora se a pessoa recebeu v1 ou v2 (justamente o ponto da Wave 3).
async function getBlastAudience(language, emailNum, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const params = [...variants, emailNum];
    const emailNumIdx = `$${variants.length + 1}`;

    const sql = `
        WITH non_buyers AS (
            SELECT DISTINCT LOWER(l.email) AS email,
                   MAX(l.name) AS name, MAX(l.whatsapp) AS phone,
                   MAX(l.funnel_source) AS funnel_source
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.funnel_language IN (${placeholders})
            GROUP BY LOWER(l.email)
            UNION
            SELECT DISTINCT LOWER(t.email) AS email,
                   MAX(t.name) AS name, MAX(t.phone) AS phone, NULL
            FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> ''
              AND t.funnel_language IN (${placeholders})
              AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            GROUP BY LOWER(t.email)
        )
        SELECT nb.email, nb.name, nb.phone
        FROM non_buyers nb
        WHERE NOT EXISTS (
            SELECT 1 FROM transactions t WHERE LOWER(t.email) = nb.email AND t.status = 'approved'
        )
        AND NOT EXISTS (
            SELECT 1 FROM email_dispatch_log d
            WHERE LOWER(d.email) = nb.email
              AND d.category = '${BLAST_CATEGORY}'
              AND d.language = '${language}'
              AND d.email_num = ${emailNumIdx}
        )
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
        if (![1, 2, 3].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });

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

router.post('/api/admin/dispatch/blast3/start', authenticateToken, async (req, res) => {
    try {
        const { language, dryRun = false, limit = null, emailNum = 1 } = req.body || {};
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });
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

        res.json({ success: true, started: true, language, emailNum, audience: audience.length, batchId, dryRun });

        runBlast(language, audience, emailNum, batchId, dryRun).catch(err => {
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

async function runBlast(language, audience, emailNum, batchId, dryRun) {
    console.log(`[blast-v3] start lang=${language} emailNum=${emailNum} audience=${audience.length} dryRun=${dryRun}`);
    const status = blastStatus[language];
    const CONCURRENCY = 4;
    let i = 0;

    // Carrega campaignId pre-criado (assets do blast_assets_v3_full).
    // O padrao correto e: nao criar 1 message por envio (lento + spam-prone),
    // mas usar campaignid + messageid:0 do asset que ja foi criado.
    let campaignId = null;
    try {
        const r = await pool.queryRetry(
            `SELECT campaign_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2 LIMIT 1`,
            [language, emailNum]
        );
        campaignId = r.rows?.[0]?.campaign_id || null;
    } catch (e) {
        console.error('[blast-v3] failed loading campaignId:', e.message);
    }
    if (!campaignId && !dryRun) {
        status.errors.push(`No campaign_id found for ${language}/email${emailNum} in blast_assets_v3_full. Run create-assets first.`);
        status.running = false;
        status.finishedAt = new Date().toISOString();
        return;
    }
    console.log(`[blast-v3] using pre-created campaign_id=${campaignId} for ${language}#${emailNum}`);

    async function worker() {
        while (status.running && i < audience.length) {
            const idx = i++;
            const lead = audience[idx];
            try {
                if (dryRun) {
                    await new Promise(r => setTimeout(r, 50));
                } else {
                    const contactId = await acService.syncContact(lead.email, lead.name, lead.phone);
                    if (!contactId) throw new Error('syncContact returned no id');

                    const sendRes = await acApiV1Get('campaign_send', {
                        email: lead.email,
                        campaignid: campaignId,
                        messageid: 0,
                        type: 'mime',
                        action: 'send',
                    });

                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
                    acService.unsubscribeOnlyByEmail(lead.email).catch(() => {});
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
                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                    VALUES ($1, '${BLAST_CATEGORY}', $2, $4, 'error', $3, NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='error', batch_id=$3
                `, [lead.email, language, batchId, emailNum]).catch(() => {});
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, 250));
        }
    }

    const workers = Array.from({ length: CONCURRENCY }, () => worker());
    await Promise.all(workers);

    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-v3] done lang=${language} emailNum=${emailNum} sent=${status.success} failed=${status.failed}`);
}

module.exports = router;
