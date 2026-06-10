/* eslint-disable */
/**
 * Mirror v2-pattern — usa message_add por envio (igual Wave 2 que funcionava).
 *   - Substitui %EMAIL% no HTML ANTES de subir pro AC
 *   - fromemail = noreply@zappdetect.com (sender warm da Wave 2)
 *   - Subject e copy continuam os da Wave 3 (que o user aprovou)
 *
 * Objetivo: validar se o problema do spam era pattern/sender ou copy.
 *
 * Uso:
 *   railway run -- node backend/_scripts/blast-v3-mirror-v2pattern.js \
 *     --lang=en --num=1 --emails=a@gmail.com,b@gmail.com
 */
const acService = require('../src/services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../src/config');

// Importa funcoes da rota Wave 3 (subjects + buildEmailHtml).
// Como sao module-scope no admin-blast-v3.js, criamos uma copia simplificada aqui
// pra nao acoplar o script ao Express.
const TRACKING_BASE = 'https://zapspy-funnel-production.up.railway.app';
const BLAST_CATEGORY = 'blast_recovery_v3';
// Mirror the secret ad token into the recovery link so email traffic clears the
// front cloaking gate and is recognised as a buyer by /api/upsell-mode.
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();

const SUBJECTS = {
    en: {
        1: 'about that number you checked',
        2: 'your scan — 1 thing missing',
        3: 'cleaning up old reports tomorrow (yours included)',
    },
    es: {
        1: 'sobre ese número que revisaste',
        2: 'tu reporte — falta 1 paso',
        3: 'vamos a limpiar reportes antiguos mañana',
    },
};

function buildRecoveryUrl(language, emailNum) {
    const pages = { 1: 'offer', 2: 'lastchance', 3: 'expired' };
    const page = pages[emailNum] || 'offer';
    const base = language === 'es'
        ? `https://go.zappdetect.com/espanhol/remarketing/${page}/`
        : `https://go.zappdetect.com/mtz-en/remarketing/${page}/`;
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: `email_blast_${language}`,
        utm_medium: 'email',
        utm_campaign: BLAST_CATEGORY,
        utm_content: `blast_email${emailNum}`,
        src: 'ac_blast',
    });
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${base}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

function trackedClick(rawUrl, language, emailNum) {
    return `${TRACKING_BASE}/t/click?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}&url=${encodeURIComponent(rawUrl)}`;
}

// Copy mais leve (curiosidade, sem "alguem te observou")
function buildEmailHtml(language, emailNum) {
    const recoveryUrl = buildRecoveryUrl(language, emailNum);
    const ctaHref = trackedClick(recoveryUrl, language, emailNum);
    const pixelUrl = `${TRACKING_BASE}/t/open?e=%EMAIL%&c=${BLAST_CATEGORY}&l=${language}&n=${emailNum}`;

    const t = {
        en: {
            1: {
                title: 'About that number you looked up',
                bodyParagraphs: [
                    `Just a quick note about the phone number search you ran with us.`,
                    `Your scan is still saved on our side — but it's only partially complete. To get the full report (names, photos, history, alerts), there's one short step left.`,
                    `If you finish it now, you keep everything you've already done. If not, the data eventually expires.`,
                ],
                cta: 'Continue your scan',
                footer: 'Continuing access: $37 · 60-day money back',
            },
            2: {
                title: 'Your scan is 1 step away from complete',
                bodyParagraphs: [
                    `Wanted to flag this before it expires.`,
                    `The phone number search you started is sitting at about two-thirds done. You're one click away from the rest of the report.`,
                    `If you don't finish it, the partial scan data eventually gets cleared from our systems.`,
                ],
                cta: 'Finish my scan',
                footer: 'Continuing access: $37 · 60-day money back',
            },
            3: {
                title: 'Cleaning up old reports tomorrow',
                bodyParagraphs: [
                    `Heads up — we run cleanup on incomplete scans tomorrow.`,
                    `That means the phone number search you started will be fully removed unless you finish it. After that, you'd need to start over from scratch.`,
                    `If the report still matters to you, just hit the link below before tomorrow.`,
                ],
                cta: 'Keep my scan',
                footer: 'Continuing access: $37 · 60-day money back',
            },
        },
        es: {
            1: {
                title: 'Sobre ese número que revisaste',
                bodyParagraphs: [
                    `Una nota rápida sobre la búsqueda de número que iniciaste con nosotros.`,
                    `Tu escaneo sigue guardado, pero está incompleto. Para tener el reporte completo (nombres, fotos, historial, alertas) falta un paso corto.`,
                    `Si lo terminas ahora, conservas todo lo que ya hiciste. Si no, los datos eventualmente se borran.`,
                ],
                cta: 'Continuar mi búsqueda',
                footer: 'Acceso completo: $19 · 60 días de garantía',
            },
            2: {
                title: 'Tu reporte está a 1 paso de estar completo',
                bodyParagraphs: [
                    `Te aviso antes de que expire.`,
                    `La búsqueda que iniciaste está a aproximadamente dos tercios del proceso. Falta un clic para el resto del reporte.`,
                    `Si no la terminas, los datos parciales se borran de nuestros sistemas.`,
                ],
                cta: 'Terminar mi búsqueda',
                footer: 'Acceso completo: $19 · 60 días de garantía',
            },
            3: {
                title: 'Vamos a limpiar reportes antiguos mañana',
                bodyParagraphs: [
                    `Aviso — mañana hacemos limpieza de búsquedas incompletas.`,
                    `Eso significa que la búsqueda que iniciaste se eliminará por completo a menos que la finalices. Después tendrías que empezar de cero.`,
                    `Si el reporte aún te interesa, solo dale al botón antes de mañana.`,
                ],
                cta: 'Mantener mi búsqueda',
                footer: 'Acceso completo: $19 · 60 días de garantía',
            },
        },
    }[language][emailNum];

    const paragraphsHtml = t.bodyParagraphs.map(p =>
        `<p style="margin:18px 0;">${p}</p>`
    ).join('');

    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a2e;">
<center style="width:100%;background:#f4f5f7;padding:24px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e6e8ec;">
    <tr><td style="padding:28px 28px 12px 28px;">
      <h1 style="font-size:22px;line-height:1.35;margin:0;color:#0f172a;">${t.title}</h1>
    </td></tr>
    <tr><td style="padding:8px 28px 0 28px;font-size:16px;line-height:1.55;color:#334155;">
      ${paragraphsHtml}
    </td></tr>
    <tr><td style="padding:24px 28px 8px 28px;text-align:center;">
      <a href="${ctaHref}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 28px;border-radius:8px;">${t.cta}</a>
      <div style="font-size:12px;color:#94a3b8;margin-top:10px;">${t.footer}</div>
    </td></tr>
    <tr><td style="padding:18px 28px 28px 28px;font-size:13px;color:#94a3b8;text-align:center;line-height:1.6;border-top:1px solid #f1f5f9;margin-top:18px;">
      You're receiving this because you used ZapSpy.<br>
      <a href="%UNSUBSCRIBELINK%" style="color:#94a3b8;text-decoration:underline;">Unsubscribe</a>
    </td></tr>
  </table>
</center>
<img src="${pixelUrl}" width="1" height="1" style="display:none;border:0;" alt="" />
</body></html>`;
}

// ===== AC API helpers =====
async function acGet(action, params) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    const t = await r.text();
    try { return JSON.parse(t); } catch {
        return { result_code: 0, result_message: `HTTP ${r.status} ${r.statusText} · raw="${t.substring(0, 400)}"` };
    }
}
async function acPost(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    const t = await r.text();
    try { return JSON.parse(t); } catch {
        return { result_code: 0, result_message: `HTTP ${r.status} ${r.statusText} · raw="${t.substring(0, 400)}"` };
    }
}

// ===== main =====
const args = Object.fromEntries(
    process.argv.slice(2)
        .filter(a => a.startsWith('--'))
        .map(a => a.replace(/^--/, '').split('='))
        .map(([k, v]) => [k, v ?? true])
);

const lang = args.lang || 'en';
const emailNum = parseInt(args.num || '1', 10);
const emails = (args.emails || '').split(',').map(s => s.trim()).filter(Boolean);
const fromEmail = args.from || 'noreply@zappdetect.com';
const fromName = args['from-name'] || 'ZapSpy';

if (!emails.length) {
    console.error('Pass --emails=a@gmail.com,b@gmail.com');
    process.exit(1);
}

(async () => {
    console.log(`v2-pattern test · lang=${lang} num=${emailNum}`);
    console.log(`From: ${fromName} <${fromEmail}>`);
    console.log(`Subject: ${SUBJECTS[lang][emailNum]}`);
    console.log(`Emails: ${emails.length}\n`);

    const subject = SUBJECTS[lang][emailNum];
    const htmlTemplate = buildEmailHtml(lang, emailNum);

    for (const email of emails) {
        console.log(`\n--- ${email} ---`);
        try {
            const cid = await acService.syncContact(email);
            console.log(`  syncContact → contactId=${cid}`);
            if (!cid) throw new Error('syncContact returned null');

            const html = htmlTemplate.replace(/%EMAIL%/g, encodeURIComponent(email));
            console.log(`  html size=${html.length} bytes`);

            const msgRes = await acPost('message_add', {
                'p[1]': '1',
                format: 'mime',
                htmlconstructor: 'editor',
                fromemail: fromEmail,
                fromname: fromName,
                subject,
                html,
            });
            console.log(`  message_add → ${JSON.stringify(msgRes).substring(0, 300)}`);
            if (!msgRes.id) throw new Error('message_add did not return id');

            const send = await acGet('campaign_send', {
                email,
                messageid: msgRes.id,
                type: 'mime',
                action: 'send',
            });
            console.log(`  campaign_send → ${JSON.stringify(send).substring(0, 300)}`);
            if (send.result_code !== 1) throw new Error(send.result_message || 'send failed');

            console.log(`  ✓ SENT (msgId=${msgRes.id})`);
            acService.unsubscribeOnlyByEmail(email).catch(() => {});
        } catch (e) {
            console.log('  ✗ FAIL ·', e.message);
        }
        await new Promise(r => setTimeout(r, 500));
    }
    console.log('\nDone. Check your inboxes/spam — and tell me which provider went where.');
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
