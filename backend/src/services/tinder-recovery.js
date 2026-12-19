'use strict';

/**
 * Recuperação do funil do Tinder ("Tinder Detect") — 3 e-mails via Resend.
 *
 * Quem entra: lead de `tinder_spy_leads` com e-mail (passou pelo lead-capture),
 * que NÃO comprou (converted=false e sem venda aprovada no e-mail) e cuja
 * captura tem mais de TINDER_RECOVERY_DELAY_MIN (default 45) — tempo de sobra
 * pra quem estava indo pro checkout terminar.
 *
 * Cadência: #1 → (24h) → #2 → (48h) → #3. O `email_dispatch_log` (categoria
 * `tinder_recovery`) é a memória: dedupe por (email, categoria, idioma, número)
 * e o freq-cap global. Envio pelo `resend-blast` (rotação de domínio, teto de
 * warmup, supressões) — mesma esteira dos blasts, sem tocar no AC.
 *
 * Link: volta pro CTA do funil com `email` + `ig` na query; o CTA reconhece
 * `src=tinder_recovery`, marca o lead como capturado (sem gate) e re-resolve o
 * alvo no aparelho novo. utm_source começa com "email" pra atribuição cair em
 * "owned" no postback.
 *
 * Tudo ligado por padrão. Desliga com TINDER_RECOVERY_AUTO=0.
 */

const pool = require('../database');
const resendBlast = require('./resend-blast');
const globalBlocks = require('../lib/global-blocks');
const { unsubUrl } = require('../routes/tinder-spy');

const CATEGORY = 'tinder_recovery';
const LANG = 'en';
const BASE_URL = require('../lib/link-base')
    .baseSegura(process.env.TINDER_FUNNEL_BASE_URL || process.env.PUBLIC_BASE_URL);
const DELAY_MIN = parseInt(process.env.TINDER_RECOVERY_DELAY_MIN || '45', 10);
const GAP_HOURS = { 2: parseInt(process.env.TINDER_RECOVERY_GAP_2 || '24', 10), 3: parseInt(process.env.TINDER_RECOVERY_GAP_3 || '48', 10) };
const MAX_AGE_DAYS = parseInt(process.env.TINDER_RECOVERY_MAX_AGE_DAYS || '21', 10);
const BATCH = parseInt(process.env.TINDER_RECOVERY_BATCH || '120', 10);
const LAST_NUM = 3;
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();

function esc(s) { return String(s || '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }
function firstName(lead) { return String(lead.name || '').trim().split(/\s+/)[0] || ''; }

function ctaUrl(lead, emailNum) {
    const p = new URLSearchParams({
        ig: lead.ig_handle || '',
        email: lead.email,
        src: 'tinder_recovery',
        utm_source: 'email_tinder_recovery',
        utm_medium: 'email',
        utm_campaign: `tinder_recovery_${emailNum}`,
    });
    if (AD_TOKEN) p.set('utm_term', AD_TOKEN);
    if (lead.name) p.set('name', lead.name);
    return `${BASE_URL}/tinder-en/cta.html?${p.toString()}`;
}

// Copy — direta, primeira pessoa, sem prometer o que o relatório não mostra.
// O @ do alvo é o gancho: é o que a pessoa digitou e não consegue esquecer.
const COPY = {
    1: {
        subject: (h) => `Their Tinder report is still open — @${h}`,
        title: () => `You found the account. You just didn't open it.`,
        lead: (h, first) => `${first ? first + ', ' : ''}the scan on <b>@${esc(h)}</b> finished — active Tinder account located, matches mapped, chats decrypted. You got one step from seeing it and closed the tab.`,
        kick: `The report is built and waiting. Pick up where you left off:`,
        cta: `Open their report`,
    },
    2: {
        subject: (h) => `@${h} was active again after you left`,
        title: () => `They didn't stop swiping.`,
        lead: (h, first) => `${first ? first + ', ' : ''}your snapshot on <b>@${esc(h)}</b> is from the day you ran it — and they've been active since. New matches, new messages, late-night swipes. The longer you wait, the more you miss.`,
        kick: `Everything we recovered is still one tap away:`,
        cta: `See what changed`,
    },
    3: {
        subject: (h) => `Last chance to open @${h}'s report`,
        title: () => `We're about to close this report.`,
        lead: (h, first) => `${first ? first + ', ' : ''}reports we don't open get purged from our servers — it's how we keep this private. <b>@${esc(h)}</b>'s file is one of the next to go. After that you'd have to run the whole scan again.`,
        kick: `Open it now while it's still here:`,
        cta: `Open before it's deleted`,
    },
};

function buildEmail(lead, emailNum) {
    const c = COPY[emailNum];
    const h = lead.ig_handle || 'their profile';
    const first = firstName(lead);
    const url = ctaUrl(lead, emailNum);
    // Descadastro REAL (rota assinada que grava em resend_suppressions), não um
    // link decorativo: é exigência de compliance e o que Gmail/Yahoo cobram pra
    // não jogar envio em massa no spam.
    const unsub = unsubUrl(lead.email, BASE_URL);
    const subject = c.subject(h);
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0f0f12;font-family:Arial,Helvetica,sans-serif;color:#e9e9ee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f0f12;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#17171c;border-radius:16px;overflow:hidden">
<tr><td style="padding:22px 28px;font-size:20px;font-weight:800;color:#fff;background:linear-gradient(90deg,#FD297B,#FF655B)">🔥 Tinder <span style="opacity:.85">Detect</span></td></tr>
<tr><td style="padding:30px 28px 8px">
<h1 style="font-size:22px;line-height:1.3;margin:0 0 14px;color:#fff">${c.title()}</h1>
<p style="font-size:15px;line-height:1.65;margin:0 0 18px;color:#c8c8d2">${c.lead(h, first)}</p>
<p style="font-size:15px;line-height:1.6;margin:0 0 22px;color:#c8c8d2">${c.kick}</p>
<div style="text-align:center;margin:0 0 26px"><a href="${url}" style="display:inline-block;background:linear-gradient(90deg,#FD297B,#FF655B);color:#fff;text-decoration:none;font-size:16px;font-weight:800;padding:15px 34px;border-radius:999px">${c.cta} →</a></div>
<p style="font-size:12px;line-height:1.5;color:#7a7a86;margin:0 0 4px">100% anonymous · they are never notified</p>
</td></tr>
<tr><td style="background:#101014;padding:16px 28px;text-align:center;font-size:11px;color:#66666f">
<p style="margin:0 0 6px">Tinder Detect is an independent tool, not affiliated with Tinder or Match Group.</p>
<p style="margin:0"><a href="${esc(unsub)}" style="color:#66666f">Unsubscribe</a></p>
</td></tr></table></td></tr></table></body></html>`;
    const text = `${c.title()}\n\n${c.lead(h, first).replace(/<[^>]+>/g, '')}\n\n${c.kick}\n${url}\n\n100% anonymous — they are never notified.\n\nUnsubscribe: ${unsub}`;
    const headers = {
        'List-Unsubscribe': `<${unsub}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
    return { subject, html, text, headers };
}

/** Um lead está "coberto" no número N se já existe log sent daquele número. */
async function sentNums(email) {
    const r = await pool.query(
        `SELECT email_num FROM email_dispatch_log WHERE lower(email)=lower($1) AND category=$2 AND status='sent'`,
        [email, CATEGORY]
    ).catch(() => ({ rows: [] }));
    return new Set(r.rows.map((x) => Number(x.email_num)));
}

async function lastSentAt(email) {
    const r = await pool.query(
        `SELECT max(sent_at) t FROM email_dispatch_log WHERE lower(email)=lower($1) AND category=$2 AND status='sent'`,
        [email, CATEGORY]
    ).catch(() => ({ rows: [{ t: null }] }));
    return r.rows[0] && r.rows[0].t ? new Date(r.rows[0].t) : null;
}

/** Já comprou? (venda aprovada no e-mail) — não recuperar quem converteu. */
async function alreadyBought(email) {
    const r = await pool.query(
        `SELECT 1 FROM transactions WHERE lower(email)=lower($1) AND lower(status)='approved' LIMIT 1`,
        [email]
    ).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
}

/** Próximo número devido pro lead (1,2,3) ou null se em dia / concluído. */
function nextDue(nums, last) {
    if (!nums.has(1)) return 1;
    for (const n of [2, 3]) {
        if (nums.has(n)) continue;
        const gapMs = (GAP_HOURS[n] || 24) * 3600 * 1000;
        if (last && (Date.now() - last.getTime()) >= gapMs) return n;
        return null; // ainda no intervalo
    }
    return null; // todos enviados
}

/**
 * Cron. Liga sozinho; desliga com TINDER_RECOVERY_AUTO=0.
 * Retorna { sent, considered, skipped } — sem lançar.
 */
async function autoDriveTinderRecovery() {
    if (process.env.TINDER_RECOVERY_AUTO === '0') return { sent: 0, considered: 0, reason: 'idle' };
    if (!(await resendBlast.isConfigured())) return { sent: 0, considered: 0, reason: 'resend_not_configured' };

    await globalBlocks.ensureFresh().catch(() => {}); // popula o cache do isEmailBlockedSync
    const domainsState = await resendBlast.listDomains();
    const budget = await resendBlast.totalRemainingToday(domainsState);
    if (budget <= 0) return { sent: 0, considered: 0, reason: 'no_budget' };

    // Candidatos: têm e-mail, não converteram, capturados há > DELAY_MIN e < MAX_AGE.
    const cand = await pool.query(`
        SELECT id, ig_handle, name, email, visitor_id, contact_captured_at
          FROM tinder_spy_leads
         WHERE email IS NOT NULL AND email <> ''
           AND converted = false
           AND contact_captured_at IS NOT NULL
           AND contact_captured_at <= now() - ($1 || ' minutes')::interval
           AND contact_captured_at >= now() - ($2 || ' days')::interval
         ORDER BY contact_captured_at DESC
         LIMIT $3
    `, [String(DELAY_MIN), String(MAX_AGE_DAYS), BATCH]).catch((e) => { console.error('[tinder-recovery] query:', e.message); return { rows: [] }; });

    let sent = 0, considered = 0;
    for (const lead of cand.rows) {
        if (sent >= budget) break;
        const email = String(lead.email).toLowerCase();
        considered++;
        try {
            if (globalBlocks.isEmailBlockedSync(email)) continue;
            if (await alreadyBought(email)) continue;
            const nums = await sentNums(email);
            if (nums.size >= LAST_NUM) continue;
            const last = nums.size ? await lastSentAt(email) : null;
            const due = nextDue(nums, last);
            if (!due) continue;

            const { subject, html, text, headers } = buildEmail(lead, due);
            const r = await resendBlast.sendBlast({ to: email, subject, html, text, headers, language: LANG, emailNum: due, category: CATEGORY, domainsState });
            if (r.sent) { sent++; console.log(`🔥 tinder-recovery #${due} → ${email} (via ${r.from})`); }
        } catch (e) {
            console.error('[tinder-recovery] lead error:', e.message);
        }
    }
    if (sent) console.log(`🔥 tinder-recovery: ${sent} enviados (${considered} avaliados, teto ${budget})`);
    return { sent, considered };
}

module.exports = { autoDriveTinderRecovery, buildEmail, ctaUrl, CATEGORY };
