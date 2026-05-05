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

const TRACKING_BASE = 'https://zapspy-funnel-production.up.railway.app';
const BLAST_CATEGORY = 'blast_recovery_v1';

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

function buildRecoveryUrl(language, emailNum = 1, funnelSource = 'main') {
  // Route to different remarketing pages based on email number
  // Email 1 → /remarketing/offer/ (EN: $37, ES: $27)
  // Email 2 → /remarketing/lastchance/ (EN: $27, ES: $18)
  // Email 3 → /remarketing/expired/ (EN: $17, ES: $9)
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

  // Price configurations
  const prices = {
    en: { 1: '$37', 2: '$27', 3: '$17' },
    es: { 1: '$27', 2: '$18', 3: '$9' },
  };
  const price = prices[language][emailNum] || prices[language][1];

  // Email templates by number
  const templates = {
    en: {
      1: { // Offer - $37
        badge: 'SPECIAL OFFER',
        title: `Unlock your full report for just ${price}`,
        body: `<p style="margin:18px 0;">Hi,</p>
<p style="margin:18px 0;">We noticed you started a scan but didn't unlock the full report. <strong>For a limited time</strong>, you can access everything for just <span style="color:#22c55e;font-weight:700;">${price}</span>.</p>
<p style="margin:18px 0;">This includes:</p>
<ul style="margin:12px 0;padding-left:20px;color:#334155;">
<li>All deleted messages recovered</li>
<li>Hidden conversations revealed</li>
<li>Real-time monitoring access</li>
<li>Full contact list analysis</li>
</ul>`,
        cta: `UNLOCK NOW - ${price}`,
        urgency: 'This offer expires soon.',
      },
      2: { // Last Chance - $27
        badge: '⚠️ LAST CHANCE',
        title: `Price dropping to ${price} - Don't miss this`,
        body: `<p style="margin:18px 0;">Hi,</p>
<p style="margin:18px 0;">This is your <strong>last chance</strong> to unlock your report at our lowest price yet: <span style="color:#f59e0b;font-weight:700;">${price}</span>.</p>
<p style="margin:18px 0;">The data from your scan is still saved, but <strong>we can't hold it much longer</strong>. Once it's gone, you'll need to start over.</p>
<p style="margin:18px 0;color:#dc2626;font-weight:600;">⏰ This price expires in 24 hours.</p>`,
        cta: `LAST CHANCE - ${price}`,
        urgency: 'After this, the price goes back up.',
      },
      3: { // Expired/Final - $17
        badge: '🚨 FINAL WARNING',
        title: `${price} - Your data expires in 24 hours`,
        body: `<p style="margin:18px 0;">Hi,</p>
<p style="margin:18px 0;">This is it. <strong>Your scan data will be permanently deleted in 24 hours.</strong></p>
<p style="margin:18px 0;">We're giving you one final chance to unlock everything for just <span style="color:#dc2626;font-weight:700;">${price}</span> - our absolute lowest price ever.</p>
<p style="margin:18px 0;background:#fef2f2;padding:12px;border-radius:8px;border-left:4px solid #dc2626;">
<strong>What you'll lose:</strong><br>
• 23+ hidden conversations<br>
• 147+ deleted messages<br>
• All profile changes tracked<br>
• Location history data
</p>`,
        cta: `SAVE MY DATA - ${price}`,
        urgency: 'This is your FINAL chance.',
      },
    },
    es: {
      1: { // Oferta - $27
        badge: 'OFERTA ESPECIAL',
        title: `Desbloquea tu informe por solo ${price}`,
        body: `<p style="margin:18px 0;">Hola,</p>
<p style="margin:18px 0;">Notamos que comenzaste un escaneo pero no desbloqueaste el informe completo. <strong>Por tiempo limitado</strong>, puedes acceder a todo por solo <span style="color:#22c55e;font-weight:700;">${price}</span>.</p>
<p style="margin:18px 0;">Esto incluye:</p>
<ul style="margin:12px 0;padding-left:20px;color:#334155;">
<li>Todos los mensajes eliminados recuperados</li>
<li>Conversaciones ocultas reveladas</li>
<li>Acceso a monitoreo en tiempo real</li>
<li>Análisis completo de contactos</li>
</ul>`,
        cta: `DESBLOQUEAR - ${price}`,
        urgency: 'Esta oferta expira pronto.',
      },
      2: { // Última Oportunidad - $18
        badge: '⚠️ ÚLTIMA OPORTUNIDAD',
        title: `Precio bajando a ${price} - No te lo pierdas`,
        body: `<p style="margin:18px 0;">Hola,</p>
<p style="margin:18px 0;">Esta es tu <strong>última oportunidad</strong> para desbloquear tu informe al precio más bajo: <span style="color:#f59e0b;font-weight:700;">${price}</span>.</p>
<p style="margin:18px 0;">Los datos de tu escaneo aún están guardados, pero <strong>no podemos mantenerlos por mucho más tiempo</strong>. Una vez que se borren, tendrás que empezar de nuevo.</p>
<p style="margin:18px 0;color:#dc2626;font-weight:600;">⏰ Este precio expira en 24 horas.</p>`,
        cta: `ÚLTIMA CHANCE - ${price}`,
        urgency: 'Después de esto, el precio sube.',
      },
      3: { // Final - $9
        badge: '🚨 AVISO FINAL',
        title: `${price} - Tus datos expiran en 24 horas`,
        body: `<p style="margin:18px 0;">Hola,</p>
<p style="margin:18px 0;">Esto es todo. <strong>Los datos de tu escaneo serán eliminados permanentemente en 24 horas.</strong></p>
<p style="margin:18px 0;">Te damos una última oportunidad de desbloquear todo por solo <span style="color:#dc2626;font-weight:700;">${price}</span> - nuestro precio más bajo de la historia.</p>
<p style="margin:18px 0;background:#fef2f2;padding:12px;border-radius:8px;border-left:4px solid #dc2626;">
<strong>Lo que perderás:</strong><br>
• 23+ conversaciones ocultas<br>
• 147+ mensajes eliminados<br>
• Todos los cambios de perfil rastreados<br>
• Datos del historial de ubicación
</p>`,
        cta: `GUARDAR MIS DATOS - ${price}`,
        urgency: 'Esta es tu ÚLTIMA oportunidad.',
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

// Subjects for 3-email sequence
const SUBJECTS = {
  en: {
    1: '🔓 Special offer: Unlock your ZapSpy report for just $37',
    2: '⚠️ Last chance: Your report access drops to $27 today',
    3: '🚨 FINAL: $17 - Your data expires in 24 hours',
  },
  es: {
    1: '🔓 Oferta especial: Desbloquea tu informe por solo $27',
    2: '⚠️ Última oportunidad: Tu acceso baja a $18 hoy',
    3: '🚨 FINAL: $9 - Tus datos expiran en 24 horas',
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
  const r = await pool.queryRetry(sql, [...variants, ...variants]);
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
    `, [...variants, ...variants]);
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
          
          // Sync contact first
          const contactId = await acService.syncContact(lead.email, lead.name, lead.phone);
          if (!contactId) throw new Error('syncContact returned no id');
          
          // Create a transactional message and send it
          const msgRes = await acApiV1Post('message_add', {
            'p[1]': '1',
            format: 'mime',
            htmlconstructor: 'editor',
            fromemail: 'noreply@zappdetect.com',
            fromname: 'ZapSpy',
            subject: subject,
            'html': html,
          });
          
          if (!msgRes.id) throw new Error('message_add failed');
          
          const sendRes = await acApiV1Get('campaign_send', {
            email: lead.email,
            messageid: msgRes.id,
            type: 'mime',
            action: 'send',
          });
          
          if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
          acService.fullCleanupByEmail(lead.email).catch(() => {});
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

module.exports = router;
