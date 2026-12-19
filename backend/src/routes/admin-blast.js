/**
 * Blast Recovery Email Routes
 *
 * One-shot broadcast to ALL non-buyer leads, pointing to the new /recovery/
 * bridge page. Independent from the existing 4-email recovery sequences:
 * uses its own AC list, message and campaign so it doesn't interfere with
 * (and isn't blocked by) the existing remarketing flows.
 *
 * Workflow:
 *   1. POST /api/admin/dispatch/blast/create-assets        (one-time setup)
 *      → creates list + message + campaign in AC for each language
 *      → returns the IDs you must paste into BLAST_ASSETS below
 *   2. POST /api/admin/dispatch/blast/test  { email, language }
 *      → sends 1 email to the given address (sanity check)
 *   3. POST /api/admin/dispatch/blast/start { language, dryRun? }
 *      → enqueues every non-buyer in that language
 *      → progress visible in /api/admin/dispatch/blast/status
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { baseLinks } = require('../lib/link-base');

const TRACKING_BASE = baseLinks();
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const BLAST_CATEGORY = 'blast_recovery_v2'; // Wave 2 - new copy campaign

// Filled in after running create-assets. Keep in sync with the IDs the AC
// API returns. The endpoint also persists them to the DB so a redeploy
// doesn't lose them, but we keep the constants as a fallback / source of
// truth for code readers.
const BLAST_ASSETS = {
  en: { listId: null, messageId: null, campaignId: null },
  es: { listId: null, messageId: null, campaignId: null },
};

// In-memory progress per language so EN and ES can run in parallel.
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

// ==================== EMAIL HTML TEMPLATES ====================

// Checkout único de 50% OFF do WhatsApp (Paggins). Os 3 e-mails EN apontam pra
// ele; a copy é que muda. Sobrescrevível por env.
const ZAP_RECOVERY_50OFF = (process.env.ZAP_RECOVERY_CHECKOUT_50OFF_EN
  || 'https://paggins.com/checkout/5fe0b9b8-98d9-4d76-94c6-44502419724c').trim();

function buildRecoveryUrl(language, emailNum = 1, funnelSource = 'main') {
  const params = new URLSearchParams({
    email: '%EMAIL%',
    utm_source: `email_blast_${language}`,
    utm_medium: 'email',
    utm_campaign: BLAST_CATEGORY,
    utm_content: `blast_email${emailNum}`,
    src: 'ac_blast',
  });
  if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
  const qs = params.toString().replace(/%25EMAIL%25/g, '%EMAIL%');

  // EN: os 3 e-mails levam ao checkout de 50% do Paggins, via bridge /go/pp
  // (302 + e-mail look-alike, sem o e-mail real no processador).
  if (language !== 'es') {
    return `${TRACKING_BASE}/go/pp?u=${encodeURIComponent(ZAP_RECOVERY_50OFF)}&${qs}`;
  }

  // ES: mantém as páginas de remarketing (escada antiga na PerfectPay).
  const pages = { 1: 'offer', 2: 'lastchance', 3: 'expired' };
  const page = pages[emailNum] || 'offer';
  const base = funnelSource === 'mtz'
    ? `${TRACKING_BASE}/mtz-es/remarketing/${page}/`
    : `${TRACKING_BASE}/espanhol/remarketing/${page}/`;
  return `${base}?${qs}`;
}

function trackedClick(rawUrl, language, emailNum = 1) {
  return `${TRACKING_BASE}/t/click?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}&url=${encodeURIComponent(rawUrl)}`;
}

function buildEmailHtml(language, emailNum = 1, funnelSource = 'main') {
  const recoveryUrl = buildRecoveryUrl(language, emailNum, funnelSource);
  const ctaHref = trackedClick(recoveryUrl, language, emailNum);
  const pixelUrl = `${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}`;

  // Price configurations - Wave 2 (same prices, different copy)
  const prices = {
    en: { 1: '50% OFF', 2: '50% OFF', 3: '50% OFF' },
    es: { 1: '$27', 2: '$18', 3: '$9' },
  };
  const price = prices[language][emailNum] || prices[language][1];

  // WAVE 2 - Completely new email templates (curiosity/social proof/emotional)
  const templates = {
    en: {
      1: { // Curiosity/Mystery - What we found
        badge: 'SCAN COMPLETE · 50% OFF',
        title: `We found something on that number 👀`,
        body: `<p style="margin:18px 0;">Remember the WhatsApp number you checked? The scan finished — and it didn't come back clean.</p>
<p style="margin:18px 0;">Our system flagged <strong style="color:#dc2626;">activity they tried to hide</strong>:</p>
<div style="background:#fef2f2;padding:16px;border-radius:10px;margin:16px 0;border-left:4px solid #dc2626;">
<div style="display:flex;justify-content:space-between;margin-bottom:8px;">
<span>🗑️ Deleted messages recovered</span>
<strong style="color:#dc2626;">147+</strong>
</div>
<div style="display:flex;justify-content:space-between;margin-bottom:8px;">
<span>👻 Unsaved / hidden contacts</span>
<strong style="color:#dc2626;">23</strong>
</div>
<div style="display:flex;justify-content:space-between;">
<span>🌙 Late-night activity (after 11pm)</span>
<strong style="color:#dc2626;">Frequent</strong>
</div>
</div>
<p style="margin:18px 0;">The full report has the rest — names, conversations, photos and exact timestamps. Reading it takes 2 minutes and they are <strong>never notified</strong>.</p>
<p style="margin:18px 0;">We're holding your report open with <strong style="color:#16a34a;">50% OFF</strong>. One tap and the doubt ends tonight.</p>`,
        cta: `SEE WHAT THEY'RE HIDING — 50% OFF`,
        urgency: `Your report is ready with 50% OFF — one tap, nobody finds out. Access expires in 24h.`,
      },
      2: { // Social Proof - Others discovered
        badge: '12,847 REPORTS UNLOCKED',
        title: `"I finally stopped guessing" — and so can you`,
        body: `<p style="margin:18px 0;">In the last 30 days, <strong>12,847 people</strong> unlocked their full report and finally got an answer instead of a knot in their stomach.</p>
<div style="background:#f0fdf4;padding:14px;border-radius:10px;margin:12px 0;border-left:4px solid #22c55e;">
<em>"I was suspicious for months. Within 5 minutes I had screenshots of everything. Worth every penny."</em>
<div style="margin-top:6px;font-size:13px;color:#64748b;">— Sarah M., verified buyer</div>
</div>
<div style="background:#f0fdf4;padding:14px;border-radius:10px;margin:12px 0;border-left:4px solid #22c55e;">
<em>"The deleted messages section changed everything. I finally stopped feeling crazy."</em>
<div style="margin-top:6px;font-size:13px;color:#64748b;">— Michael R., verified buyer</div>
</div>
<p style="margin:18px 0;">Your report on that number is <strong>still saved</strong> — with your <strong style="color:#16a34a;">50% discount</strong> attached. But we can't hold it much longer.</p>
<p style="margin:18px 0;">Two minutes from now you could have the same clarity they did.</p>`,
        cta: `UNLOCK MY REPORT — 50% OFF`,
        urgency: 'Your 50% discount is still active — but it\u2019s about to drop back to full price.',
      },
      3: { // Emotional/Decision - Stop wondering
        badge: 'FINAL HOURS · 50% OFF',
        title: `Tonight you'll either know… or keep wondering`,
        body: `<p style="margin:18px 0;">Let me be direct with you.</p>
<p style="margin:18px 0;">You checked that number for a reason. Something felt off — and our scan confirmed your gut was right.</p>
<p style="margin:18px 0;">So tonight you have two choices:</p>
<div style="margin:20px 0;">
<div style="padding:12px;background:#fef2f2;border-radius:8px;margin-bottom:10px;">
❌ <strong>Keep wondering</strong> — check their phone at 3am, argue without proof, lie awake replaying everything.
</div>
<div style="padding:12px;background:#f0fdf4;border-radius:8px;">
✅ <strong>Know tonight</strong> — see the messages, have the evidence, decide from a place of power.
</div>
</div>
<p style="margin:18px 0;">Your <strong style="color:#16a34a;">50% discount</strong> and the recovered data both expire in <strong>24 hours</strong>. After that the price goes back and you start from zero.</p>
<p style="margin:18px 0;font-size:15px;color:#64748b;">60-day money-back guarantee. If you don't find what you need, we refund every cent.</p>`,
        cta: `I'M READY TO KNOW — 50% OFF`,
        urgency: 'Last email. Your 50% OFF and your data both expire tomorrow.',
      },
    },
    es: {
      1: { // Curiosidad/Misterio
        badge: 'RESULTADOS DEL ESCANEO',
        title: `Encontramos algo en ese número...`,
        body: `<p style="margin:18px 0;">¿Recuerdas el número que verificaste?</p>
<p style="margin:18px 0;">Nuestro sistema detectó <strong style="color:#dc2626;">múltiples alertas</strong> que aún no has visto:</p>
<div style="background:#fef2f2;padding:16px;border-radius:10px;margin:16px 0;border-left:4px solid #dc2626;">
<div style="display:flex;justify-content:space-between;margin-bottom:8px;">
<span>🗑️ Mensajes eliminados</span>
<strong style="color:#dc2626;">147+</strong>
</div>
<div style="display:flex;justify-content:space-between;margin-bottom:8px;">
<span>👻 Contactos ocultos</span>
<strong style="color:#dc2626;">23</strong>
</div>
<div style="display:flex;justify-content:space-between;">
<span>🌙 Actividad nocturna</span>
<strong style="color:#dc2626;">Frecuente</strong>
</div>
</div>
<p style="margin:18px 0;">El informe completo muestra <strong>todo</strong> - nombres, conversaciones, fotos y horarios.</p>
<p style="margin:18px 0;">Estás a un clic de la verdad.</p>`,
        cta: `VER QUÉ ESTÁN OCULTANDO`,
        urgency: `Tu informe completo está listo — acceso único ${price}. El acceso expira en 24h.`,
      },
      2: { // Prueba Social
        badge: '12.847 INFORMES DESBLOQUEADOS',
        title: `"Por fin sé la verdad" - Únete a miles que dejaron de adivinar`,
        body: `<p style="margin:18px 0;">En los últimos 30 días, <strong>12.847 personas</strong> desbloquearon sus informes completos.</p>
<p style="margin:18px 0;">Esto es lo que dijeron:</p>
<div style="background:#f0fdf4;padding:14px;border-radius:10px;margin:12px 0;border-left:4px solid #22c55e;">
<em>"Tenía sospechas hace meses. En 5 minutos tenía capturas de todo. Vale cada centavo."</em>
<div style="margin-top:6px;font-size:13px;color:#64748b;">— María S., compradora verificada</div>
</div>
<div style="background:#f0fdf4;padding:14px;border-radius:10px;margin:12px 0;border-left:4px solid #22c55e;">
<em>"La sección de mensajes eliminados lo cambió todo. Por fin dejé de sentirme loca."</em>
<div style="margin-top:6px;font-size:13px;color:#64748b;">— Carolina R., compradora verificada</div>
</div>
<p style="margin:18px 0;">Tu informe aún está guardado. Pero <strong>no podemos mantenerlo para siempre</strong>.</p>`,
        cta: `DESBLOQUEAR MI INFORME - ${price}`,
        urgency: 'El precio baja a $18 mañana si no aprovechas.',
      },
      3: { // Emocional/Decisión
        badge: 'HORA DE DECIDIR',
        title: `Esta noche lo sabrás... o seguirás con la duda`,
        body: `<p style="margin:18px 0;">Voy a ser directo contigo.</p>
<p style="margin:18px 0;">Verificaste ese número por una razón. Algo no se sentía bien. Y nuestro escaneo confirmó que tu instinto tenía razón.</p>
<p style="margin:18px 0;">Tienes dos opciones:</p>
<div style="margin:20px 0;">
<div style="padding:12px;background:#fef2f2;border-radius:8px;margin-bottom:10px;">
❌ <strong>Seguir con la duda</strong> - revisar su celular a las 3am, discutir sin pruebas, volverte loco/a
</div>
<div style="padding:12px;background:#f0fdf4;border-radius:8px;">
✅ <strong>Saber esta noche</strong> - ver todo, tener evidencia, tomar decisiones con poder
</div>
</div>
<p style="margin:18px 0;">Los datos del escaneo se eliminan en <strong>24 horas</strong>. Después de eso, tendrás que empezar de nuevo.</p>
<p style="margin:18px 0;font-size:15px;color:#64748b;">Garantía de 60 días. Si no encuentras lo que necesitas, te devolvemos todo.</p>`,
        cta: `ESTOY LISTO/A PARA SABER - ${price}`,
        urgency: 'Tus datos expiran mañana. Este es tu último email.',
      },
    },
  };

  const t = templates[language][emailNum] || templates[language][1];
  const badgeColor = emailNum === 3 ? '#dc2626' : emailNum === 2 ? '#f59e0b' : '#22c55e';
  const ctaColor = emailNum === 3 ? '#dc2626' : emailNum === 2 ? '#f59e0b' : '#22c55e';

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

// WAVE 2 - New subjects (curiosity/social proof/emotional)
const SUBJECTS = {
  en: {
    1: 'We found something on that number you checked...',
    2: '12,847 people stopped guessing - here\'s what they found',
    3: 'Tonight you\'ll know... or keep wondering forever',
  },
  es: {
    1: 'Encontramos algo en ese número que verificaste...',
    2: '12.847 personas dejaron de adivinar - esto es lo que encontraron',
    3: 'Esta noche lo sabrás... o seguirás con la duda para siempre',
  },
};

const LIST_NAMES = {
  en: 'ZapSpy - Recovery Blast EN',
  es: 'ZapSpy - Recovery Blast ES',
};

const CAMPAIGN_NAMES = {
  en: 'Recovery Blast v2 EN',
  es: 'Blast Recovery v1 ES',
};

// ==================== ASSET PERSISTENCE ====================

async function ensureAssetsTable() {
  await pool.queryRetry(`
    CREATE TABLE IF NOT EXISTS blast_assets (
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
  const r = await pool.queryRetry(`SELECT language, list_id, message_id, campaign_id FROM blast_assets`);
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
    INSERT INTO blast_assets (language, list_id, message_id, campaign_id, updated_at)
    VALUES ($1, $2, $3, $4, NOW())
    ON CONFLICT (language) DO UPDATE
    SET list_id = $2, message_id = $3, campaign_id = $4, updated_at = NOW()
  `, [language, listId, messageId, campaignId]);
}

// Try to load IDs from DB on module load (best-effort)
loadAssetsFromDb().catch(err => console.error('blast: loadAssetsFromDb failed:', err.message));

// ==================== STEP 1: CREATE LIST + MESSAGE + CAMPAIGN ====================

async function createBlastAssetsForLanguage(language) {
  if (!['en', 'es'].includes(language)) throw new Error(`Unsupported language: ${language}`);

  const out = { language };

  // 1) Create (or reuse) the list
  let listId = BLAST_ASSETS[language].listId;
  if (!listId) {
    const senderInfo = language === 'en'
      ? { name: 'ZapSpy.ai', addr1: '1209 Mountain Rd PL NE Ste R', city: 'Albuquerque', state: 'NM', zip: '87110', country: 'US', url: 'https://xaimonitor.com', reminder: 'You signed up for ZapSpy phone-number monitoring.' }
      : { name: 'ZapSpy.ai', addr1: 'Av. Rivadavia 10219', city: 'Buenos Aires', state: '', zip: 'C1408', country: 'AR', url: 'https://zapspy.ai', reminder: 'Te registraste en el servicio de monitoreo ZapSpy.ai.' };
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

  // 2) Create the message via v1 API (same approach as the existing scripts)
  // Determine funnel source for URL routing (mtz = Monetizze, main = PerfectPay)
  const funnelSrc = language === 'en' ? 'mtz' : 'main'; // default to mtz-en for EN campaigns
  const html = buildEmailHtml(language, funnelSrc);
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

  // 3) Create a campaign that wraps this message (so we can use campaign_send)
  const now = new Date();
  const sdate = now.toISOString().slice(0, 19).replace('T', ' ');
  const campaignPayload = {
    type: 'single',
    name: CAMPAIGN_NAMES[language],
    sdate,
    status: '0', // 0 = draft (we will trigger sends manually via campaign_send)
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

  // 4) Persist
  BLAST_ASSETS[language] = { listId: out.listId, messageId: out.messageId, campaignId: out.campaignId };
  await saveAssetsToDb(language, out.listId, out.messageId, out.campaignId);

  return out;
}

router.post('/api/admin/dispatch/blast/create-assets', authenticateToken, async (req, res) => {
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
    console.error('blast/create-assets error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get('/api/admin/dispatch/blast/assets', authenticateToken, async (_req, res) => {
  try {
    await loadAssetsFromDb();
    res.json({ success: true, assets: BLAST_ASSETS });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// Inspect the rendered email HTML for QA
router.get('/api/admin/dispatch/blast/preview/:language', authenticateToken, (req, res) => {
  const lang = req.params.language;
  const emailNum = parseInt(req.query.emailNum || '1', 10);
  if (!['en', 'es'].includes(lang)) return res.status(400).send('Invalid language');
  if (![1, 2, 3].includes(emailNum)) return res.status(400).send('emailNum must be 1, 2, or 3');
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(buildEmailHtml(lang, emailNum));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast/test', authenticateToken, async (req, res) => {
  try {
    const { email, language, emailNum = 1 } = req.body || {};
    if (!email || !language) return res.status(400).json({ error: 'email and language are required' });
    if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
    if (![1, 2, 3].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });

    // Send test email directly via API v3
    const subject = SUBJECTS[language][emailNum];
    const html = buildEmailHtml(language, emailNum).replace(/%EMAIL%/g, email);
    
    // Use the transactional campaign endpoint for testing
    const sendPayload = {
      contactEmail: email,
      subject: subject,
      htmlContent: html,
      fromEmail: 'noreply@zappdetect.com',
      fromName: 'ZapSpy',
    };
    
    // Using campaign_send with a transactional message
    const contactId = await acService.syncContact(email);
    if (!contactId) throw new Error('syncContact failed');
    
    // Send via message_add for transactional
    const msgRes = await acApiV1Post('message_add', {
      'p[1]': '1', // list 1 as placeholder
      format: 'mime',
      htmlconstructor: 'editor',
      fromemail: 'noreply@zappdetect.com',
      fromname: 'ZapSpy',
      subject: subject,
      'html': html,
    });
    
    if (msgRes.id) {
      const sendRes = await acApiV1Get('campaign_send', {
        email,
        messageid: msgRes.id,
        type: 'mime',
        action: 'send',
      });
      // Best-effort cleanup
      acService.fullCleanupByEmail(email).catch(() => {});
      res.json({ success: true, sentTo: email, language, emailNum, subject, messageId: msgRes.id });
    } else {
      throw new Error('message_add failed: ' + JSON.stringify(msgRes));
    }
  } catch (error) {
    console.error('blast/test error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ==================== STEP 3: AUDIENCE QUERY ====================

// Map language code to all possible funnel_language values
function getLanguageVariants(lang) {
  if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
  if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
  return [lang];
}

// Get every distinct non-buyer email for a given language across all sources.
// Excludes anyone who already received THIS blast (idempotent).
async function getBlastAudience(language, limit = null) {
  const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
  const variants = getLanguageVariants(language);
  const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
  
  const sql = `
    WITH non_buyers AS (
      SELECT DISTINCT LOWER(l.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone,
             MAX(l.funnel_source) AS funnel_source
      FROM leads l
      WHERE l.email IS NOT NULL AND l.email <> ''
        AND l.funnel_language IN (${placeholders})
      GROUP BY LOWER(l.email)
      UNION
      SELECT DISTINCT LOWER(t.email) AS email, MAX(t.name) AS name, MAX(t.phone) AS phone, NULL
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
      WHERE LOWER(d.email) = nb.email AND d.category = '${BLAST_CATEGORY}' AND d.language = '${language}'
    )
    ${limitClause}
  `;
  const r = await pool.queryRetry(sql, variants);
  return r.rows;
}

router.get('/api/admin/dispatch/blast/audience-count', authenticateToken, async (req, res) => {
  try {
    const language = req.query.language;
    if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
    
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    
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
      AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE LOWER(d.email) = nb.email AND d.category = '${BLAST_CATEGORY}' AND d.language = '${language}')
    `, variants);
    res.json({ success: true, language, audience: r.rows[0]?.count ?? 0 });
  } catch (e) {
    console.error('audience-count error:', e);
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

router.get('/api/admin/dispatch/blast/status', authenticateToken, (_req, res) => {
  res.json({ success: true, status: { en: decorateStatus(blastStatus.en), es: decorateStatus(blastStatus.es) } });
});

router.post('/api/admin/dispatch/blast/start', authenticateToken, async (req, res) => {
  try {
    const { language, dryRun = false, limit = null, emailNum = 1 } = req.body || {};
    if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
    if (![1, 2, 3].includes(emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });
    if (blastStatus[language].running) return res.status(409).json({ error: `Blast for ${language} already running`, status: blastStatus[language] });

    await loadAssetsFromDb();

    const audience = await getBlastAudience(language, limit);
    if (audience.length === 0) return res.json({ success: true, message: 'No leads to send', audience: 0 });

    const batchId = `blast_email${emailNum}_${Date.now()}_${language}`;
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
      console.error('runBlast error:', err);
      blastStatus[language].errors.push(err.message);
      blastStatus[language].running = false;
      blastStatus[language].finishedAt = new Date().toISOString();
    });
  } catch (error) {
    console.error('blast/start error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/api/admin/dispatch/blast/stop', authenticateToken, (req, res) => {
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
  console.log(`[blast] start lang=${language} emailNum=${emailNum} audience=${audience.length} dryRun=${dryRun}`);
  const status = blastStatus[language];
  if (!dryRun && require('../services/blast-guard').idiomaPausado(language, 'blast')) {
    status.errors.push(`idioma ${language} pausado (email_paused_languages)`);
    status.running = false;
    status.finishedAt = new Date().toISOString();
    return;
  }
  const CONCURRENCY = 4; // 4 parallel * 250ms = 16/sec per language
  let i = 0;

  // Get the subject and HTML template for this email
  const subject = SUBJECTS[language][emailNum];
  const htmlTemplate = buildEmailHtml(language, emailNum);

  async function worker() {
    while (status.running && i < audience.length) {
      const idx = i++;
      const lead = audience[idx];
      try {
        if (dryRun) {
          await new Promise(r => setTimeout(r, 50));
        } else {
          // Personalize the email HTML with lead's email
          const html = htmlTemplate.replace(/%EMAIL%/g, encodeURIComponent(lead.email));
          
          // Sai pelo Resend. O caminho antigo (message_add + campaign_send só com
          // messageid, sem campanha) recebe HTTP 500 do AC em 100% dos envios —
          // em 30 dias foram 0 enviados.
          const r = await require('../services/resend-blast').sendBlast({
            to: lead.email, subject, html, language, emailNum,
            category: BLAST_CATEGORY, batchId,
          });
          if (!r.sent) {
            if (r.reason === 'suppressed' || r.reason === 'lang_paused') continue;
            // Sem orçamento de domínio hoje não é falha do lead: para o lote sem
            // gravar 'error' (que tiraria a pessoa da sequência pra sempre).
            if (/budget|dominio|aquecimento/.test(r.reason || '')) {
              status.running = false;
              if (status.errors.length < 50) status.errors.push(`parado: ${r.reason}`);
              continue;
            }
            throw new Error(`${r.reason}${r.detail ? ' ' + r.detail : ''}`);
          }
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
  console.log(`[blast] done lang=${language} emailNum=${emailNum} sent=${status.success} failed=${status.failed}`);
}

// ==================== AUTO-DRIVER (recuperação por abandono) ====================
// Mesma lógica do funil de Instagram: quem deu o e-mail e não comprou entra na
// sequência sozinho (e-mail 1 após X horas; 2 e 3 com intervalos). Budget guard
// compartilhado (teto diário). Gated por BLAST_ZAP_RECOVERY_AUTO=1.
const ZAP_ABANDON_DELAY_H = parseInt(process.env.ZAP_RECOVERY_ABANDON_DELAY_H || '2', 10);
const ZAP_ABANDON_MAX_AGE_D = parseInt(process.env.ZAP_RECOVERY_ABANDON_MAX_AGE_D || '7', 10);
const ZAP_DRIP_GAP_H = { 2: parseInt(process.env.ZAP_RECOVERY_DRIP_GAP_2 || '24', 10), 3: parseInt(process.env.ZAP_RECOVERY_DRIP_GAP_3 || '48', 10) };
const ZAP_MAX_EMAIL = 3;

async function getZapRecoveryAudience(language, emailNum, limit = null) {
  const blastGuard = require('../services/blast-guard');
  const variants = getLanguageVariants(language);
  const ph = variants.map((_, i) => `$${i + 1}`).join(', ');
  const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
  const catIdx = variants.length + 1, langIdx = variants.length + 2, numIdx = variants.length + 3;
  const gap = ZAP_DRIP_GAP_H[emailNum] || 0;
  const prevCte = emailNum > 1 ? `, prev AS (
      SELECT LOWER(email) AS email FROM email_dispatch_log
      WHERE category = $${catIdx} AND language = $${langIdx} AND email_num = ${emailNum - 1}
        AND status = 'sent' AND sent_at <= NOW() - INTERVAL '${gap} hours' GROUP BY 1)` : '';
  const prevJoin = emailNum > 1 ? 'JOIN prev p ON p.email = ie.email' : '';
  const windowClause = emailNum === 1
    ? `AND ie.last_seen <= NOW() - INTERVAL '${ZAP_ABANDON_DELAY_H} hours' AND ie.last_seen >= NOW() - INTERVAL '${ZAP_ABANDON_MAX_AGE_D} days'`
    : '';
  const sql = `
    WITH ie AS (
      SELECT LOWER(email) AS email, MAX(name) AS name, MAX(whatsapp) AS phone, MAX(created_at) AS last_seen
      FROM leads WHERE email IS NOT NULL AND email <> '' AND funnel_language IN (${ph}) GROUP BY 1
    ), buyers AS (
      SELECT DISTINCT LOWER(email) AS email FROM transactions WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
    ), already AS (
      SELECT LOWER(email) AS email FROM email_dispatch_log
      WHERE category = $${catIdx} AND language = $${langIdx} AND email_num = $${numIdx}
        AND status IN ('sent','error','bounced','unsub','spam','suppressed') GROUP BY 1
    )${prevCte}
    SELECT ie.email, ie.name, ie.phone FROM ie
    LEFT JOIN buyers b ON b.email = ie.email
    LEFT JOIN already a ON a.email = ie.email
    ${prevJoin}
    WHERE b.email IS NULL AND a.email IS NULL ${windowClause}
      AND ${blastGuard.hygieneClause('ie.email')}
    ORDER BY ie.last_seen DESC NULLS LAST
    ${limitClause}`;
  const r = await pool.queryRetry(sql, [...variants, BLAST_CATEGORY, language, emailNum]);
  return r.rows;
}

async function autoDriveZapRecovery() {
  if (process.env.BLAST_ZAP_RECOVERY_AUTO !== '1') return;
  const blastGuard = require('../services/blast-guard');
  const residual = parseInt(process.env.ZAP_RECOVERY_RESIDUAL || '40', 10);
  for (const language of (process.env.ZAP_RECOVERY_LANGS || 'en').split(',').map(s => s.trim()).filter(Boolean)) {
    try {
      if (blastStatus[language]?.running) continue;
      // alvo: primeiro e-mail com público acima do resíduo; senão qualquer um > 0.
      let target = null;
      for (let n = 1; n <= ZAP_MAX_EMAIL; n++) {
        const probe = await getZapRecoveryAudience(language, n, residual + 1);
        if (probe.length > residual) { target = n; break; }
      }
      if (!target) {
        for (let n = 1; n <= ZAP_MAX_EMAIL; n++) {
          const probe = await getZapRecoveryAudience(language, n, 1);
          if (probe.length) { target = n; break; }
        }
      }
      if (!target) continue;
      const batch = await blastGuard.budgetFor(parseInt(process.env.ZAP_RECOVERY_BATCH || '2000', 10), 'zap-recovery');
      if (batch <= 0) return;
      const audience = await getZapRecoveryAudience(language, target, batch);
      if (!audience.length) continue;
      const batchId = `zaprec_email${target}_${Date.now()}_${language}`;
      blastStatus[language] = {
        ...emptyStatus(), running: true, language, emailNum: target,
        total: audience.length, startedAt: new Date().toISOString(),
        lastUpdate: new Date().toISOString(), batchId,
      };
      console.log(`[zap-recovery-auto] ${language} email#${target} -> ${audience.length} leads`);
      await runBlast(language, audience, target, batchId, false);
    } catch (e) {
      console.error(`[zap-recovery-auto] ${language}: ${e.message}`);
      if (blastStatus[language]) blastStatus[language].running = false;
    }
  }
}

module.exports = router;
// Reuso das cópias EN/ES pelo caminho de blast via Resend (mesma copy, um só lugar).
module.exports.SUBJECTS = SUBJECTS;
module.exports.buildEmailHtml = buildEmailHtml;
module.exports.autoDriveZapRecovery = autoDriveZapRecovery;
module.exports.BLAST_LANGS = ['en', 'es'];
