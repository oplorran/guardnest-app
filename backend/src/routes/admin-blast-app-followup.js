/**
 * Onboarding follow-up — 2º e 3º toque do convite ao console para COMPRADORES
 * que receberam o convite (blast_app_console_v1) e ainda NÃO criaram conta em
 * zapspy_users. É a maior alavanca de registro: ~1.371 compradores/mês recebem
 * um único e-mail e não entram.
 *
 * Categorias próprias:
 *   - blast_app_console_2  (lembrete, ~GAP dias após o convite)
 *   - blast_app_console_3  (última chance, ~GAP dias após o toque 2)
 *
 * Gate por toque (audienceFollowup): recebeu o toque anterior (status sent) há
 * >= BLAST_APP_FUP_GAP_DAYS, NÃO está em zapspy_users (não registrou), e ainda
 * não recebeu ESTE toque. A língua vem do próprio registro do toque anterior
 * (partição en/es já resolvida no convite original).
 *
 * Envio via ActiveCampaign (campaign_send) + log em email_dispatch_log, igual
 * ao blast-app. Desligado por padrão: liga com BLAST_APP_FOLLOWUP_AUTO=1.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const blastGuard = require('../services/blast-guard');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { estaQueimado } = require('../lib/link-base');

const LANGS = ['en', 'es'];
// Mesmo motivo do convite original: o default `stalker.xaimonitor.com` está na
// DBL (127.0.1.2) e a env em produção apontava pra `app.zappdetect.com`
// (127.0.1.4). O lembrete mandou 3.582 e-mails em 08 e 09/09 com esse link
// listado no corpo e ainda assim trouxe 26 registros — não é fluxo morto, é
// fluxo entregando com o link derrubado pelo filtro.
const CONSOLE_LIMPO = 'https://stalkerspy.xyz/register';
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const REGISTER_BASE = (() => {
    const v = String(process.env.CONSOLE_REGISTER_URL || '').trim();
    return (!v || estaQueimado(v)) ? CONSOLE_LIMPO : v;
})();
const TERMINAL = "('sent','invalid','skipped','error')";
const GAP_DAYS = Math.min(Math.max(parseInt(process.env.BLAST_APP_FUP_GAP_DAYS || '3', 10), 1), 60);

const SPECS = {
    2: {
        category: 'blast_app_console_2',
        prev: 'blast_app_console_v1',
        listName: (l) => `ZapSpy - App Console 2 ${l.toUpperCase()}`,
        campName: (l) => `App Console Invite 2 ${l.toUpperCase()}`,
        subject: { en: 'You still haven\'t opened your ZapSpy panel', es: 'Todavía no abriste tu panel de ZapSpy' },
        copy: {
            en: [
                'A few days ago we sent your access to the new <strong>Intelligence Panel</strong> — but it looks like you haven\'t activated your account yet.',
                'It\'s already paid for and waiting. In under a minute you can check a target\'s <strong>WhatsApp <em>and</em> Instagram</strong> from one place — photos, stories, who they interact with the most. <strong>100% discreet.</strong>',
            ],
            es: [
                'Hace unos días te enviamos tu acceso al nuevo <strong>Panel de Inteligencia</strong> — pero parece que aún no activaste tu cuenta.',
                'Ya está pago y esperándote. En menos de un minuto revisas el <strong>WhatsApp <em>e</em> Instagram</strong> de un objetivo desde un solo lugar — fotos, historias, con quién más interactúa. <strong>100% discreto.</strong>',
            ],
        },
        cta: { en: 'Activate my access', es: 'Activar mi acceso' },
    },
    3: {
        category: 'blast_app_console_3',
        prev: 'blast_app_console_2',
        listName: (l) => `ZapSpy - App Console 3 ${l.toUpperCase()}`,
        campName: (l) => `App Console Invite 3 ${l.toUpperCase()}`,
        subject: { en: 'Last call: your ZapSpy access is about to expire', es: 'Último aviso: tu acceso a ZapSpy va a expirar' },
        copy: {
            en: [
                'This is the last reminder: your access to the <strong>Intelligence Panel</strong> is ready but still not activated.',
                'Don\'t leave it behind — activate now and run your first analysis (<strong>WhatsApp + Instagram</strong>) in under a minute. <strong>100% discreet</strong>, the person is never notified.',
            ],
            es: [
                'Este es el último recordatorio: tu acceso al <strong>Panel de Inteligencia</strong> está listo pero aún sin activar.',
                'No lo dejes pasar — actívalo ahora y haz tu primer análisis (<strong>WhatsApp + Instagram</strong>) en menos de un minuto. <strong>100% discreto</strong>, la persona nunca es notificada.',
            ],
        },
        cta: { en: 'Activate before it expires', es: 'Activar antes de que expire' },
    },
};

// ==================== AC helpers ====================
async function parseAc(r) {
    const t = await r.text();
    if (!t) return { result_code: 0, result_message: 'empty', _http: r.status };
    try { return JSON.parse(t); } catch { return { result_code: 0, result_message: t.slice(0, 200), _http: r.status }; }
}
async function acGet(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    return parseAc(await fetch(`${AC_API_URL}/admin/api.php?${qs}`));
}
async function acPost(action, form) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...form });
    return parseAc(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() }));
}

// ==================== template ====================
function buildRegisterUrl(language, touch) {
    const p = new URLSearchParams({
        email: '%EMAIL%', utm_source: 'email_buyers', utm_medium: 'email',
        utm_campaign: 'app_console', utm_content: `blast_app_${touch}_${language}`, src: `blast_app_${touch}`,
    });
    if (AD_TOKEN) p.set('utm_term', AD_TOKEN);
    return `${REGISTER_BASE}?${p.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}
function buildHtml(touch, language) {
    const spec = SPECS[touch];
    const lang = spec.copy[language] ? language : 'en';
    const paras = spec.copy[lang].map((s) => `<p>${s}</p>`).join('\n');
    const ctaHref = buildRegisterUrl(lang, touch);
    const support = 'suportwhatsdetect@gmail.com';
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px;color:#333;font-size:15px;line-height:1.6;">
<p>${lang === 'es' ? 'Hola,' : 'Hi,'}</p>
${paras}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;"><tr>
<td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5);border-radius:6px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block;padding:15px 34px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;">${spec.cta[lang]}</a>
</td></tr></table>
<p>${lang === 'es' ? 'Un saludo,' : 'Enjoy,'}<br>${lang === 'es' ? 'El equipo de ZapSpy.ai' : 'The ZapSpy.ai Team'}</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #eee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px;color:#333;font-size:13px;line-height:1.5;">
<p><a href="mailto:${support}" style="color:#d62976;">${support}</a></p>
</td></tr>
<tr><td style="padding:10px 40px 30px 40px;color:#999;font-size:11px;line-height:1.4;text-align:center;">
<p>ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999;">${lang === 'es' ? 'Cancelar suscripción' : 'Unsubscribe'}</a></p>
</td></tr></table>
</td></tr></table></body></html>`;
}

// ==================== assets ====================
async function ensureTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_app_fup (
            touch INTEGER NOT NULL,
            language VARCHAR(8) NOT NULL,
            list_id INTEGER, message_id INTEGER, campaign_id INTEGER,
            updated_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (touch, language)
        );
    `);
}
const assets = {}; // `${touch}:${lang}` -> {listId,messageId,campaignId}
async function loadAssets() {
    await ensureTable();
    const r = await pool.queryRetry(`SELECT touch, language, list_id, message_id, campaign_id FROM blast_assets_app_fup`);
    for (const row of r.rows) assets[`${row.touch}:${row.language}`] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
}
async function ensureAssets(touch, language, force = false) {
    const key = `${touch}:${language}`;
    await loadAssets();
    if (!force && assets[key]?.campaignId) return assets[key];
    const spec = SPECS[touch];

    let listId = assets[key]?.listId;
    if (!listId) {
        const created = await acService.apiRequest('POST', 'lists', {
            list: { name: spec.listName(language), stringid: spec.listName(language).toLowerCase().replace(/[^a-z0-9]/g, '-'), sender_url: 'https://xaimonitor.com', sender_reminder: 'You are a ZapSpy customer.' },
        });
        listId = parseInt(created?.list?.id, 10);
        if (!listId) throw new Error(`list create failed (${key})`);
    }
    const msgPayload = {
        format: 'html', htmlconstructor: 'editor', subject: spec.subject[language],
        fromemail: 'noreply@xaimonitor.com', fromname: 'ZapSpy.ai', reply2: 'noreply@xaimonitor.com',
        priority: '3', charset: 'utf-8', encoding: 'quoted-printable', html: buildHtml(touch, language), textcopy: '',
    };
    msgPayload[`p[${listId}]`] = String(listId);
    const msg = await acPost('message_add', msgPayload);
    if (!msg?.id) throw new Error(`message_add failed (${key}): ${msg?.result_message}`);

    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const campPayload = { type: 'single', name: spec.campName(language), sdate, status: '0', public: '1', tracklinks: 'all', tracklinksanalytics: '0', trackreads: '1', trackreadsanalytics: '0', htmlunsub: '1', textunsub: '1' };
    campPayload[`p[${listId}]`] = String(listId);
    campPayload[`m[${msg.id}]`] = '100';
    const camp = await acPost('campaign_create', campPayload);
    if (!camp?.id) throw new Error(`campaign_create failed (${key}): ${camp?.result_message}`);

    assets[key] = { listId, messageId: parseInt(msg.id, 10), campaignId: parseInt(camp.id, 10) };
    await pool.queryRetry(
        `INSERT INTO blast_assets_app_fup (touch, language, list_id, message_id, campaign_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,NOW())
         ON CONFLICT (touch, language) DO UPDATE SET list_id=$3, message_id=$4, campaign_id=$5, updated_at=NOW()`,
        [touch, language, assets[key].listId, assets[key].messageId, assets[key].campaignId],
    );
    return assets[key];
}

// ==================== audience ====================
// Recebeu o toque anterior há >= GAP dias, NÃO está em zapspy_users, e ainda não
// recebeu ESTE toque. Idioma herdado do registro do toque anterior. Nome/telefone
// são opcionais (o contato já existe no AC desde o 1º convite).
async function audienceFollowup(touch, language, limit = null) {
    const spec = SPECS[touch];
    const lim = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const r = await pool.queryRetry(`
        SELECT p.email
        FROM (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND status='sent'
              AND sent_at <= NOW() - ($3 || ' days')::interval
            GROUP BY LOWER(email)
        ) p
        WHERE NOT EXISTS (SELECT 1 FROM zapspy_users u WHERE LOWER(u.email) = p.email)
          AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE LOWER(d.email)=p.email AND d.category=$4 AND d.status IN ${TERMINAL})
          AND NOT EXISTS (SELECT 1 FROM email_dispatch_log rc WHERE LOWER(rc.email)=p.email AND rc.status='sent' AND rc.sent_at > NOW() - INTERVAL '20 hours')
        ${lim}
    `, [spec.prev, language, String(GAP_DAYS), spec.category]);
    return r.rows;
}

function isValidEmail(e) {
    if (!e || typeof e !== 'string') return false;
    const s = e.trim();
    if (s.length < 6 || s.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(s)) return false;
    if (s.includes('..')) return false;
    return /^[^@]+@[^@]+\.[a-z]{2,}$/i.test(s);
}
function isPermanent(msg) { return /requested not to receive|unsubscrib|opted?[ -]out|marked as spam|bounce|does not exist|invalid email/i.test(String(msg || '')); }

// ==================== send ====================
async function sendOne(touch, language, lead, batchId) {
    const spec = SPECS[touch];
    const a = assets[`${touch}:${language}`];
    if (!isValidEmail(lead.email)) {
        await pool.queryRetry(`INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
            VALUES ($1,$2,$3,1,'invalid',$4,NOW()) ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$4`,
            [lead.email, spec.category, language, batchId]).catch(() => {});
        return 'invalid';
    }
    let contactId = null;
    try { const c = await acService.findContactByEmail(lead.email); if (c?.id) contactId = c.id; } catch (_) {}
    if (!contactId) { for (let t = 1; t <= 4 && !contactId; t++) { contactId = await acService.syncContact(lead.email, lead.name, lead.phone); if (!contactId && t < 4) await new Promise(r => setTimeout(r, 1000 * t)); } }
    if (!contactId) return 'soft';
    if (a.listId) {
        let subOk = false;
        for (let t = 1; t <= 4 && !subOk; t++) { subOk = await acService.subscribeToList(contactId, a.listId); if (!subOk && t < 4) await new Promise(r => setTimeout(r, 1000 * t)); }
        if (!subOk) return 'soft';
    }
    const res = await acGet('campaign_send', { email: lead.email, campaignid: a.campaignId, messageid: 0, type: 'mime', action: 'send' });
    if (res?.result_code !== 1) {
        if (isPermanent(res?.result_message)) {
            await pool.queryRetry(`INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                VALUES ($1,$2,$3,1,'skipped',$4,NOW()) ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$4`,
                [lead.email, spec.category, language, batchId]).catch(() => {});
            return 'skipped';
        }
        return 'soft';
    }
    if (a.listId) await acService.unsubscribeFromList(contactId, a.listId); else await acService.unsubscribeOnlyByEmail(lead.email);
    await pool.queryRetry(`INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
        VALUES ($1,$2,$3,1,'sent',$4,NOW(),NOW()) ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='sent', batch_id=$4, sent_at=NOW()`,
        [lead.email, spec.category, language, batchId]).catch(() => {});
    return 'sent';
}

async function runFollowup(touch, language, batchLimit) {
    await ensureAssets(touch, language);
    const audience = await audienceFollowup(touch, language, batchLimit);
    if (!audience.length) return { touch, language, sent: 0, audience: 0 };
    const batchId = `blast_app_fup${touch}_${Date.now()}_${language}`;
    let sent = 0, failed = 0;
    for (const lead of audience) {
        try { const r = await sendOne(touch, language, lead, batchId); if (r === 'sent') sent++; else if (r === 'soft') failed++; }
        catch (e) { failed++; }
        await new Promise(r => setTimeout(r, 450));
    }
    console.log(`[blast-app-fup] touch=${touch} lang=${language} sent=${sent} failed=${failed} audience=${audience.length}`);
    return { touch, language, sent, failed, audience: audience.length };
}

// ==================== cron ====================
let _running = false;

// Intervalo mínimo entre lotes (protege a entrega da base de compradores).
// Baseado no banco (sobrevive a redeploy). Default 120min => ~300/2h.
async function lastFollowupSentAt() {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS last FROM email_dispatch_log
         WHERE category IN ('blast_app_console_2','blast_app_console_3') AND status='sent'`,
    );
    return r.rows[0]?.last ? new Date(r.rows[0].last) : null;
}

async function autoDriveAppFollowup() {
    if (process.env.BLAST_APP_FOLLOWUP_AUTO !== '1') return;
    if (_running) return;
    // Espera o domínio descansar. Cada comprador tem UM 2º/3º toque e o envio é
    // marcado como feito, então mandar durante pico de disparo frio queima o
    // tiro: em 22/08 saíram 1.494 destes com o domínio em 2% de abertura. Só
    // roda quando o volume frio das últimas 24h está abaixo do teto diário.
    try {
        const frios = await blastGuard.sentLast24h();
        if (frios >= blastGuard.dailyMax()) {
            console.log(`[blast-app-fup] esperando o canal limpar: ${frios}/${blastGuard.dailyMax()} e-mails frios em 24h`);
            return;
        }
    } catch (e) {
        console.error('[blast-app-fup] leitura do volume falhou:', e.message);
        return; // na dúvida, não queima o toque
    }
    _running = true;
    try {
        await loadAssets();
        const gapMin = Math.max(parseInt(process.env.BLAST_APP_FUP_GAP_MIN || '120', 10), 1);
        const batch = Math.max(parseInt(process.env.BLAST_APP_FUP_BATCH || '300', 10), 20);
        const last = await lastFollowupSentAt();
        if (last && (Date.now() - last.getTime()) < gapMin * 60 * 1000) return; // throttle global
        // Um lote por tick, preenchido na ordem toque 2 → 3, es antes de en.
        // A versão anterior parava no PRIMEIRO toque com audiência: depois que o
        // backlog do toque 2 esgotou (12/09), o pinga-pinga de 5–15 novos
        // elegíveis a cada tick monopolizava o driver e o toque 3 nunca enviou
        // NADA — 4,7 mil compradores elegíveis parados no portão dos 3 dias.
        // Agora a cota que o toque 2 não usa vaza pro toque 3 no mesmo tick;
        // o volume total por tick continua limitado por `batch`.
        let budget = batch;
        for (const touch of [2, 3]) {
            for (const lang of ['es', 'en']) {
                if (budget <= 0) return;
                const r = await runFollowup(touch, lang, budget);
                budget -= (r?.audience || 0);
            }
        }
    } catch (e) {
        console.error('[blast-app-fup] error:', e.message);
    } finally {
        _running = false;
    }
}

// ==================== endpoints (QA) ====================
router.post('/api/admin/dispatch/blast-app-fup/create-assets', authenticateToken, async (req, res) => {
    try {
        const force = req.body?.force === true;
        const out = [];
        for (const touch of [2, 3]) for (const lang of LANGS) out.push({ touch, lang, ...(await ensureAssets(touch, lang, force)) });
        res.json({ success: true, assets: out });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
router.get('/api/admin/dispatch/blast-app-fup/preview/:touch/:language', authenticateToken, (req, res) => {
    const touch = [2, 3].includes(parseInt(req.params.touch, 10)) ? parseInt(req.params.touch, 10) : 2;
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    res.set('Content-Type', 'text/html; charset=utf-8').send(buildHtml(touch, lang));
});
router.get('/api/admin/dispatch/blast-app-fup/audience-count', authenticateToken, async (_req, res) => {
    try {
        const out = {};
        for (const touch of [2, 3]) { out[touch] = {}; for (const lang of LANGS) out[touch][lang] = (await audienceFollowup(touch, lang, null)).length; }
        res.json({ success: true, gap_days: GAP_DAYS, audience: out });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});
router.post('/api/admin/dispatch/blast-app-fup/test', authenticateToken, async (req, res) => {
    try {
        const { email } = req.body || {};
        const touch = [2, 3].includes(parseInt(req.body?.touch, 10)) ? parseInt(req.body.touch, 10) : 2;
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        if (!email) return res.status(400).json({ error: 'email required' });
        await ensureAssets(touch, language);
        const r = await sendOne(touch, language, { email }, `test_${Date.now()}`);
        res.json({ success: r === 'sent', result: r, touch, language });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

loadAssets().catch((e) => console.error('blast-app-fup load:', e.message));

module.exports = router;
module.exports.autoDriveAppFollowup = autoDriveAppFollowup;
