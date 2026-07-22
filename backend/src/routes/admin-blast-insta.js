/**
 * Blast — Lançamento do funil de Instagram (Gram Detect) para a base do ZapSpy.
 *
 * Objetivo: validar a OFERTA do novo funil de Instagram com os leads existentes
 * ANTES de rodar tráfego pago. Categoria própria `blast_insta_v1` na
 * email_dispatch_log (não colide com os blasts de recovery v1/v2/v3).
 *
 * Diferenças chave vs blast v3:
 *   - Audiência = TODOS os leads EN (compradores + não-compradores). É um produto
 *     NOVO, então compradores são público quente e devem receber.
 *   - Um único email (email_num = 1).
 *   - CTA aponta para o funil de Instagram (go.zappdetect.com/insta-en/) com o
 *     ad token no utm_term p/ limpar o gate de cloaking (noclickid).
 *   - Assets próprios em blast_assets_insta.
 *
 * Rotas (prefixo /api/admin/dispatch/blast-insta/):
 *   POST /create-assets     -> cria/recupera list+message+campaign no AC
 *   GET  /preview/:lang     -> renderiza HTML p/ QA
 *   POST /test              -> envia 1 email de teste
 *   GET  /audience-count    -> conta leads elegíveis
 *   POST /start             -> dispara em background (dryRun/limit suportados)
 *   GET  /status            -> progresso ao vivo
 *   POST /stop              -> aborta o run em curso
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');

const BLAST_CATEGORY = 'blast_insta_v1';
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const FUNNEL_URL = { en: 'https://go.zappdetect.com/insta-en/', es: 'https://go.zappdetect.com/insta-es/', fr: 'https://go.zappdetect.com/insta-fr/', pt: 'https://go.zappdetect.com/insta-pt/', it: 'https://go.zappdetect.com/insta-it/', de: 'https://go.zappdetect.com/insta-de/' };

const BLAST_ASSETS = { en: { listId: null, messageId: null, campaignId: null } };

function emptyStatus() {
    return {
        running: false, language: null, total: 0, processed: 0, success: 0, failed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = { en: emptyStatus() };

// ==================== AC API helpers ====================

// Parse defensivo: a API v1 do AC as vezes devolve corpo vazio/nao-JSON, o que
// quebrava o .json() com "Unexpected end of JSON input". Aqui tratamos isso.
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

// ==================== EMAIL TEMPLATE ====================

function buildFunnelUrl(language) {
    const base = FUNNEL_URL[language] || FUNNEL_URL.en;
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: 'email_blast_insta',
        utm_medium: 'email',
        utm_campaign: 'insta_launch',
        utm_content: 'blast_insta_1',
        src: 'ac_blast_insta',
    });
    // Carrega o ad token p/ limpar o gate de cloaking (noclickid) do funil.
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

const SUBJECTS = {
    en: 'You can now check any Instagram profile 👀',
};

const LIST_NAMES = { en: 'ZapSpy - Insta Launch EN' };
const CAMPAIGN_NAMES = { en: 'Insta Launch EN' };

function buildEmailHtml(language = 'en') {
    const ctaHref = buildFunnelUrl(language);
    const supportEmail = 'suportwhatsdetect@gmail.com';
    const address = 'ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR';

    const greeting = 'Hi there,';
    const paragraphs = [
        `Good news — we just released a new tool, and because you're already part of ZapSpy, you get early access.`,
        `You can now run a discreet check on <strong>any Instagram profile</strong>. Our system scans the public activity and shows you what's really going on behind a profile — who they interact with the most, the photos and stories that stand out, and more.`,
        `It takes less than a minute and your <strong>first analysis is free</strong>. Just enter the @username you're curious about and let the system do the rest.`,
        `Everything is 100% discreet — the profile owner is never notified.`,
    ];
    const cta = 'Check a Profile Now';
    const signoff = `Enjoy,<br>The ZapSpy.ai Team`;

    const paragraphsHtml = paragraphs.map(s => `<p>${s}</p>`).join('\n');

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

<p>${greeting}</p>

${paragraphsHtml}

<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5); border-radius:6px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block; padding:15px 34px; color:#ffffff; text-decoration:none; font-size:15px; font-weight:bold; letter-spacing:0.3px;">${cta}</a>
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

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_insta (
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
    const r = await pool.queryRetry(`SELECT language, list_id, message_id, campaign_id FROM blast_assets_insta`);
    for (const row of r.rows) {
        BLAST_ASSETS[row.language] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
    }
}

async function saveAssetsToDb(language, listId, messageId, campaignId) {
    await ensureAssetsTable();
    await pool.queryRetry(`
        INSERT INTO blast_assets_insta (language, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (language) DO UPDATE
        SET list_id = $2, message_id = $3, campaign_id = $4, updated_at = NOW()
    `, [language, listId, messageId, campaignId]);
}

loadAssetsFromDb().catch(err => console.error('blast-insta: loadAssetsFromDb failed:', err.message));

// ==================== STEP 1: CREATE ASSETS ====================

async function createBlastAssetsForLanguage(language) {
    if (language !== 'en') throw new Error(`Unsupported language: ${language}`);
    const out = { language };

    let listId = BLAST_ASSETS[language].listId;
    if (!listId) {
        const created = await acService.apiRequest('POST', 'lists', {
            list: {
                name: LIST_NAMES[language],
                stringid: LIST_NAMES[language].toLowerCase().replace(/[^a-z0-9]/g, '-'),
                sender_url: 'https://xaimonitor.com',
                sender_reminder: 'You signed up for ZapSpy phone-number monitoring.',
            },
        });
        listId = created?.list?.id;
        if (!listId) throw new Error(`Failed to create AC list for ${language}: ${JSON.stringify(created).slice(0, 300)}`);
    }
    out.listId = parseInt(listId, 10);

    const html = buildEmailHtml(language);
    const subject = SUBJECTS[language];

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

router.post('/api/admin/dispatch/blast-insta/create-assets', authenticateToken, async (req, res) => {
    try {
        const force = req.body?.force === true;
        if (!force && BLAST_ASSETS.en.campaignId && BLAST_ASSETS.en.messageId) {
            return res.json({ success: true, status: 'skipped', reason: 'assets already exist (use force:true)', assets: BLAST_ASSETS });
        }
        if (force) BLAST_ASSETS.en = { listId: BLAST_ASSETS.en.listId, messageId: null, campaignId: null };
        const out = await createBlastAssetsForLanguage('en');
        res.json({ success: true, status: 'created', assets: BLAST_ASSETS, result: out });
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

// Preview HTML para QA
router.get('/api/admin/dispatch/blast-insta/preview/:language', authenticateToken, (req, res) => {
    const lang = req.params.language === 'en' ? 'en' : 'en';
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang));
});

router.get('/api/admin/dispatch/blast-insta/preview-public/:language', (req, res) => {
    const expected = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
    if (req.query.key !== expected) return res.status(403).send('Forbidden');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml('en'));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast-insta/test', authenticateToken, async (req, res) => {
    try {
        const { email } = req.body || {};
        if (!email) return res.status(400).json({ error: 'email is required' });

        // Usa EXATAMENTE o mesmo caminho do disparo real (runBlast): campanha ja
        // criada (campaignid) + messageid:0, com o contato inscrito na lista.
        // A forma antiga (message avulso via messageid) devolvia HTTP 500 no AC
        // e o email nunca saia.
        await loadAssetsFromDb();
        const campaignId = BLAST_ASSETS.en.campaignId;
        const listId = BLAST_ASSETS.en.listId;
        if (!campaignId) return res.status(400).json({ error: 'Sem campanha. Rode create-assets primeiro.' });

        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed (limite de contatos do AC ou 5xx)');

        if (listId) {
            let subOk = false;
            for (let a = 1; a <= 4 && !subOk; a++) {
                subOk = await acService.subscribeToList(contactId, listId);
                if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1000 * a));
            }
            if (!subOk) throw new Error('subscribeToList falhou (AC 5xx)');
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
            sentTo: email,
            subject: SUBJECTS.en,
            campaignId,
            ac_send: sendRes,
        });
    } catch (error) {
        console.error('blast-insta/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== STEP 3: AUDIENCE ====================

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

// Audiência = TODOS os leads EN (compradores + não), dedup por email, menos quem
// já recebeu blast_insta_v1.
async function getBlastAudience(language, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const params = [...variants];

    const sql = `
        WITH aud AS (
            SELECT LOWER(l.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.funnel_language IN (${placeholders})
            GROUP BY LOWER(l.email)
            UNION
            SELECT LOWER(t.email) AS email, MAX(t.name) AS name, MAX(t.phone) AS phone
            FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> ''
              AND t.funnel_language IN (${placeholders})
            GROUP BY LOWER(t.email)
        )
        SELECT email, MAX(name) AS name, MAX(phone) AS phone
        FROM aud
        WHERE NOT EXISTS (
            SELECT 1 FROM email_dispatch_log d
            WHERE LOWER(d.email) = aud.email
              AND d.category = '${BLAST_CATEGORY}'
              AND d.language = '${language}'
              AND d.email_num = 1
              AND d.status IN ${TERMINAL_STATUSES}
        )
        GROUP BY email
        ${limitClause}
    `;
    const r = await pool.queryRetry(sql, params);
    return r.rows;
}

router.get('/api/admin/dispatch/blast-insta/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = 'en';
        const variants = getLanguageVariants(language);
        const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
        const r = await pool.queryRetry(`
            WITH aud AS (
                SELECT LOWER(l.email) AS email FROM leads l
                WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${placeholders})
                UNION
                SELECT LOWER(t.email) AS email FROM transactions t
                WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${placeholders})
            )
            SELECT COUNT(*)::int AS count FROM aud
            WHERE NOT EXISTS (
                SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = aud.email
                  AND d.category = '${BLAST_CATEGORY}'
                  AND d.language = '${language}'
                  AND d.email_num = 1
                  AND d.status IN ${TERMINAL_STATUSES}
            )
        `, variants);
        res.json({ success: true, language, audience: r.rows[0]?.count ?? 0 });
    } catch (e) {
        console.error('blast-insta/audience-count error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== METRICS (dashboard) ====================
// Predicado de atribuicao ao disparo (UTMs setados no link do email).
const BLAST_ATTR_SQL = `(utm_campaign = 'insta_launch' OR utm_source ILIKE 'email_blast%')`;

router.get('/api/admin/dispatch/blast-insta/metrics', authenticateToken, async (req, res) => {
    try {
        const language = 'en';
        await loadAssetsFromDb();
        const campaignId = BLAST_ASSETS[language].campaignId;

        // 1) Entrega (ActiveCampaign) — best-effort.
        let delivery = null;
        if (campaignId) {
            try {
                const camp = await acService.apiV1Request('campaign_list', { ids: String(campaignId), full: 1 });
                const c = camp && camp['0'] ? camp['0'] : null;
                if (c) {
                    const n = (v) => parseInt(v || 0, 10) || 0;
                    const sent = n(c.send_amt) || n(c.total_amt);
                    const hard = n(c.hardbounces), soft = n(c.softbounces);
                    const opens = n(c.uniqueopens) || n(c.opens);
                    const clicks = n(c.uniquelinkclicks) || n(c.linkclicks);
                    delivery = {
                        sent,
                        hardbounces: hard,
                        softbounces: soft,
                        bounces: hard + soft,
                        bounce_rate: sent ? +(((hard + soft) / sent) * 100).toFixed(2) : 0,
                        opens,
                        open_rate: sent ? +((opens / sent) * 100).toFixed(2) : 0,
                        clicks,
                        click_rate: sent ? +((clicks / sent) * 100).toFixed(2) : 0,
                        ctr_open: opens ? +((clicks / opens) * 100).toFixed(2) : 0,
                        unsubscribes: n(c.unsubscribes),
                        campaign_id: campaignId,
                    };
                }
            } catch (e) { /* entrega opcional */ }
        }

        // 2) Já enviados (log) + audiência restante.
        const variants = getLanguageVariants(language);
        const ph = variants.map((_, i) => `$${i + 1}`).join(', ');
        const [sentLog, remaining, attr] = await Promise.all([
            pool.queryRetry(`
                SELECT
                  COUNT(*) FILTER (WHERE status = 'sent')::int   AS sent,
                  COUNT(*) FILTER (WHERE status = 'invalid')::int AS invalid,
                  COUNT(*) FILTER (WHERE status = 'error')::int   AS error
                FROM email_dispatch_log
                WHERE category = '${BLAST_CATEGORY}' AND language = '${language}'
            `, []),
            pool.queryRetry(`
                WITH aud AS (
                    SELECT LOWER(l.email) AS email FROM leads l
                    WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${ph})
                    UNION
                    SELECT LOWER(t.email) AS email FROM transactions t
                    WHERE t.email IS NOT NULL AND t.email <> '' AND t.funnel_language IN (${ph})
                )
                SELECT COUNT(*)::int AS count FROM aud
                WHERE NOT EXISTS (
                    SELECT 1 FROM email_dispatch_log d
                    WHERE LOWER(d.email) = aud.email AND d.category = '${BLAST_CATEGORY}'
                      AND d.language = '${language}' AND d.email_num = 1 AND d.status IN ${TERMINAL_STATUSES}
                )
            `, variants),
            pool.queryRetry(`
                SELECT
                  COUNT(*)::int AS visits,
                  COUNT(*) FILTER (WHERE email IS NOT NULL)::int AS contacts,
                  COUNT(*) FILTER (WHERE converted = true)::int AS sales
                FROM insta_stalker_leads
                WHERE ${BLAST_ATTR_SQL}
            `, []),
        ]);

        const sent = sentLog.rows[0]?.sent ?? 0;
        const v = attr.rows[0] || { visits: 0, contacts: 0, sales: 0 };

        res.json({
            success: true,
            language,
            delivery,
            dispatch: {
                sent_total: sent,
                invalid: sentLog.rows[0]?.invalid ?? 0,
                error: sentLog.rows[0]?.error ?? 0,
                audience_remaining: remaining.rows[0]?.count ?? 0,
            },
            funnel: {
                visits: v.visits,
                contacts: v.contacts,
                sales: v.sales,
                visit_rate: sent ? +((v.visits / sent) * 100).toFixed(2) : 0,
                contact_rate: v.visits ? +((v.contacts / v.visits) * 100).toFixed(2) : 0,
                sale_rate: v.visits ? +((v.sales / v.visits) * 100).toFixed(2) : 0,
            },
            live: decorateStatus(blastStatus[language]),
        });
    } catch (e) {
        console.error('blast-insta/metrics error:', e);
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

router.get('/api/admin/dispatch/blast-insta/status', authenticateToken, (_req, res) => {
    res.json({ success: true, status: { en: decorateStatus(blastStatus.en) } });
});

router.post('/api/admin/dispatch/blast-insta/start', authenticateToken, async (req, res) => {
    try {
        const language = 'en';
        const { dryRun = false, limit = null } = req.body || {};
        const concurrency = Math.min(Math.max(parseInt(req.body?.concurrency, 10) || 2, 1), 4);
        if (blastStatus[language].running) return res.status(409).json({ error: `Blast insta for ${language} already running`, status: blastStatus[language] });

        await loadAssetsFromDb();
        if (!BLAST_ASSETS[language].campaignId && !dryRun) {
            return res.status(400).json({ error: 'No campaign asset. Run create-assets first.' });
        }

        const audience = await getBlastAudience(language, limit);
        if (audience.length === 0) return res.json({ success: true, message: 'No leads to send', audience: 0 });

        const batchId = `blast_insta_${Date.now()}_${language}`;
        blastStatus[language] = {
            ...emptyStatus(), running: true, language, emailNum: 1,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };

        res.json({ success: true, started: true, language, audience: audience.length, batchId, dryRun, concurrency });

        runBlast(language, audience, batchId, dryRun, concurrency).catch(err => {
            console.error('runBlast insta error:', err);
            blastStatus[language].errors.push(err.message);
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
        });
    } catch (error) {
        console.error('blast-insta/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast-insta/stop', authenticateToken, (_req, res) => {
    if (!blastStatus.en.running) return res.json({ success: true, result: 'not running' });
    blastStatus.en.running = false;
    blastStatus.en.finishedAt = new Date().toISOString();
    blastStatus.en.errors.push('manual_stop');
    res.json({ success: true, result: 'stop requested' });
});

async function runBlast(language, audience, batchId, dryRun, concurrency = 2) {
    console.log(`[blast-insta] start lang=${language} audience=${audience.length} dryRun=${dryRun} concurrency=${concurrency}`);
    const status = blastStatus[language];
    let i = 0;

    let campaignId = BLAST_ASSETS[language].campaignId;
    let listId = BLAST_ASSETS[language].listId;
    if (!campaignId && !dryRun) {
        status.errors.push(`No campaign_id for ${language}. Run create-assets first.`);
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
        } catch (_) { /* fall through */ }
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
                        status.failed++;
                        status.invalid = (status.invalid || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: invalid format (removed)`);
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId]).catch(() => {});
                        continue;
                    }

                    const contactId = await resolveContactId(lead);
                    if (!contactId) {
                        status.failed++;
                        status.softFailed = (status.softFailed || 0) + 1;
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
                    acService.unsubscribeOnlyByEmail(lead.email).catch(() => {});
                }

                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'sent', $3, NOW(), NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE
                    SET status='sent', batch_id=$3, sent_at=NOW()
                `, [lead.email, language, batchId]).catch(() => {});

                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    status.skipped = (status.skipped || 0) + 1;
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'skipped', $3, NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$3
                    `, [lead.email, language, batchId]).catch(() => {});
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
    console.log(`[blast-insta] done lang=${language} sent=${status.success} failed=${status.failed}`);
}

// ==================== AUTO-DRIVER (cron) ====================

async function lastLaunchSentAt(language = 'en') {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS last FROM email_dispatch_log
         WHERE category = $1 AND language = $2 AND status = 'sent'`,
        [BLAST_CATEGORY, language]
    );
    return r.rows[0]?.last ? new Date(r.rows[0].last) : null;
}

// Cron: retoma o disparo de LANÇAMENTO (Gram Detect -> base ZapSpy EN) sozinho.
// No-op a menos de BLAST_INSTA_LAUNCH_AUTO=1. Ritmo controlado por LOTES ESPAÇADOS
// (throttle por tempo) p/ proteger a entregabilidade: envia BATCH e-mails e só
// volta a enviar após GAP_MIN. Ex.: 1000 a cada 120min = ~12k/dia. Assim a query
// de audiência (pesada) roda ~12x/dia, não a cada tick. Sobrevive a redeploy
// (a audiência exclui quem já recebeu, então retoma de onde parou).
async function autoDriveLaunch() {
    if (process.env.BLAST_INSTA_LAUNCH_AUTO !== '1') return;
    try {
        const lang = 'en';
        if (blastStatus[lang].running) return;
        await loadAssetsFromDb();
        if (!BLAST_ASSETS[lang]?.campaignId) return; // sem assets -> nada a fazer

        const gapMin = Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_GAP_MIN || '120', 10), 1);
        const last = await lastLaunchSentAt(lang);
        if (last && (Date.now() - last.getTime()) < gapMin * 60 * 1000) return; // throttle

        const batchLimit = Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_BATCH || '1000', 10), 50);
        const concurrency = Math.min(Math.max(parseInt(process.env.BLAST_INSTA_LAUNCH_CONCURRENCY || '2', 10), 1), 4);
        const audience = await getBlastAudience(lang, batchLimit);
        if (!audience.length) return;

        const batchId = `blast_insta_auto_${Date.now()}_${lang}`;
        blastStatus[lang] = {
            ...emptyStatus(), running: true, language: lang, emailNum: 1,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        console.log(`[blast-insta-launch-auto] sending ${lang} batch=${audience.length}`);
        await runBlast(lang, audience, batchId, false, concurrency);
    } catch (e) {
        console.error('[blast-insta-launch-auto] error:', e.message);
    }
}

module.exports = router;
module.exports.autoDriveLaunch = autoDriveLaunch;
