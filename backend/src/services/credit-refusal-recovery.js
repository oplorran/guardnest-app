'use strict';

/**
 * Recuperação instantânea de RECUSA de crédito (recargas p1–p5 e upsells cu1–cu7).
 *
 * ~60% das tentativas de compra no cu1 são recusadas (anti-fraude do emissor) e o
 * comprador cai numa página da própria PerfectPay que não controlamos — sem
 * downsell, sem retry guiado. Este módulo transforma o webhook de recusa
 * (sale_status_enum=5) num e-mail transacional que chega em segundos, com link
 * pro checkout completo do MESMO produto, onde dá pra tentar outro cartão (e
 * PIX, no caso do público PT). É o downsell que a plataforma não oferece.
 *
 * Guardas:
 *  - kill-switch por env (CREDIT_REFUSAL_RECOVERY_ENABLED=0 desliga; ligado por padrão);
 *  - dedupe de 24h por e-mail (retries de webhook e múltiplos cliques no 1-click
 *    geram vários eventos de recusa em minutos — só o primeiro dispara);
 *  - pula endereços com bounce/complaint registrados (transacional ignora
 *    opt-out de marketing, mas nunca insiste em caixa morta).
 */

const { sendResendEmail, isConfigured } = require('./resend-mailer');

// PPP (product.code, o que chega no webhook) -> PPU (código do checkout).
// Mesma ordem cu1→cu7 das listas em lib/credit-product.js.
const UPSELL_CHECKOUT = {
    PPPBFB5D: 'PPU38CQFJNL', // cu1
    PPPBFB5E: 'PPU38CQFJNN', // cu2
    PPPBFB5F: 'PPU38CQFJNP', // cu3
    PPPBFB5G: 'PPU38CQFJNR', // cu4
    PPPBFB5H: 'PPU38CQFJNT', // cu5
    PPPBFB5I: 'PPU38CQFJO0', // cu6
    PPPBFB5J: 'PPU38CQFJO2', // cu7
};

// Recusa de RECARGA (modal do console): manda de volta pro fluxo de recarga do
// console — lá o comprador reabre o checkout e escolhe outro meio de pagamento.
const CONSOLE_RECHARGE_URL =
    (process.env.CONSOLE_APP_URL || 'https://app.zappdetect.com').replace(/\/+$/, '')
    + '/dashboard?recharge=1';

function enabled() {
    const v = String(process.env.CREDIT_REFUSAL_RECOVERY_ENABLED ?? '1').trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

// Cascata de sinais: idioma explícito do webhook > nome do produto (PT "Espião"
// vs ES "Espía") > país do comprador. Sem sinal, inglês.
const ES_COUNTRIES = new Set(['MX', 'AR', 'CO', 'CL', 'PE', 'EC', 'ES', 'VE', 'GT', 'BO', 'DO', 'HN', 'PY', 'SV', 'NI', 'CR', 'PA', 'UY']);
function normalizeLang(language, productName, country) {
    const l = String(language || '').trim().toLowerCase();
    if (l.startsWith('es')) return 'es';
    if (l.startsWith('pt')) return 'pt';
    if (l.startsWith('en')) return 'en';
    const name = String(productName || '').toLowerCase();
    if (/espi[ãa]o/.test(name)) return 'pt';
    if (/esp[íi]a/.test(name)) return 'es';
    const cc = String(country || '').trim().toUpperCase();
    if (cc === 'BR') return 'pt';
    if (ES_COUNTRIES.has(cc)) return 'es';
    return 'en';
}

const COPY = {
    en: {
        subject: 'Your payment was declined — your credits are on hold',
        greet: (n) => `Hi${n ? ` ${n}` : ''},`,
        body: (product) =>
            `Your card issuer declined the payment for <strong>${product}</strong>. `
            + `This is almost always the bank's automatic anti-fraud check on online purchases — not a problem on your side.`,
        cta: 'Complete my purchase with another card',
        hint: 'It takes about 30 seconds. Using a different card usually goes through on the first try.',
        ignore: 'If you already completed this purchase, you can safely ignore this e-mail.',
    },
    es: {
        subject: 'Tu pago fue rechazado — tus créditos están en espera',
        greet: (n) => `Hola${n ? ` ${n}` : ''},`,
        body: (product) =>
            `El emisor de tu tarjeta rechazó el pago de <strong>${product}</strong>. `
            + `Casi siempre es el control antifraude automático del banco en compras online — no es un problema tuyo.`,
        cta: 'Completar mi compra con otra tarjeta',
        hint: 'Toma unos 30 segundos. Con otra tarjeta suele aprobarse al primer intento.',
        ignore: 'Si ya completaste esta compra, puedes ignorar este correo.',
    },
    pt: {
        subject: 'Seu pagamento foi recusado — seus créditos estão reservados',
        greet: (n) => `Olá${n ? ` ${n}` : ''},`,
        body: (product) =>
            `O emissor do seu cartão recusou o pagamento de <strong>${product}</strong>. `
            + `Isso quase sempre é o antifraude automático do banco em compras online — não é um problema seu.`,
        cta: 'Concluir minha compra com outro cartão ou PIX',
        hint: 'Leva uns 30 segundos. Com outro cartão (ou PIX, aprovação na hora) costuma passar de primeira.',
        ignore: 'Se você já concluiu esta compra, pode ignorar este e-mail.',
    },
};

function renderHtml(lang, { name, productName, link }) {
    const c = COPY[lang] || COPY.en;
    const firstName = String(name || '').trim().split(/\s+/)[0] || '';
    return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f5f7;">
<div style="max-width:520px;margin:0 auto;padding:32px 20px;font-family:Arial,Helvetica,sans-serif;color:#1a1a2e;">
  <div style="background:#ffffff;border-radius:12px;padding:32px 28px;border:1px solid #e5e7eb;">
    <p style="font-size:16px;margin:0 0 16px;">${c.greet(firstName)}</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">${c.body(productName)}</p>
    <p style="text-align:center;margin:28px 0;">
      <a href="${link}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;padding:14px 28px;border-radius:8px;">${c.cta}</a>
    </p>
    <p style="font-size:13px;line-height:1.6;color:#555;margin:0 0 8px;">${c.hint}</p>
    <p style="font-size:12px;line-height:1.6;color:#999;margin:16px 0 0;">${c.ignore}</p>
  </div>
</div>
</body></html>`;
}

function renderText(lang, { name, productName, link }) {
    const c = COPY[lang] || COPY.en;
    const firstName = String(name || '').trim().split(/\s+/)[0] || '';
    const body = c.body(productName).replace(/<[^>]+>/g, '');
    return `${c.greet(firstName)}\n\n${body}\n\n${c.cta}:\n${link}\n\n${c.hint}\n${c.ignore}\n`;
}

/**
 * Dispara o e-mail de recuperação de recusa. Fire-and-forget: nunca lança —
 * loga e devolve { sent, reason }. `pool` é o do postbacks (mesma conexão).
 */
async function sendCreditRefusalRecovery(pool, {
    email, name, productCode, productName, planCode, language, country,
}) {
    try {
        if (!enabled()) return { sent: false, reason: 'disabled' };
        if (!isConfigured()) return { sent: false, reason: 'resend_not_configured' };
        const to = String(email || '').trim().toLowerCase();
        if (!to || !to.includes('@')) return { sent: false, reason: 'no_email' };

        // Dedupe 24h: retries do webhook e novas tentativas do comprador geram
        // várias recusas em sequência — um único e-mail já cobre todas.
        const dup = await pool.query(
            `SELECT 1 FROM email_dispatch_log
              WHERE email = $1 AND category = 'credit_refusal'
                AND sent_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
            [to],
        ).catch(() => ({ rows: [] }));
        if (dup.rows.length) return { sent: false, reason: 'dedupe_24h' };

        // Caixa morta: transacional ignora opt-out de marketing, mas não insiste
        // em endereço com bounce/complaint. Best-effort (tabela pode não existir).
        const supp = await pool.query(
            `SELECT 1 FROM resend_suppressions
              WHERE lower(email) = $1
                AND (reason ILIKE '%bounce%' OR reason ILIKE '%complaint%' OR reason ILIKE '%spam%')
              LIMIT 1`,
            [to],
        ).catch(() => ({ rows: [] }));
        if (supp.rows.length) return { sent: false, reason: 'suppressed_bounce' };

        const code = String(productCode || '').toUpperCase();
        const plan = String(planCode || '').toUpperCase();
        const ppu = UPSELL_CHECKOUT[code] || UPSELL_CHECKOUT[plan] || null;
        const link = ppu ? `https://go.perfectpay.com.br/${ppu}` : CONSOLE_RECHARGE_URL;

        const lang = normalizeLang(language, productName, country);
        const c = COPY[lang] || COPY.en;
        const product = String(productName || 'your credits').trim();

        const r = await sendResendEmail({
            to,
            subject: c.subject,
            html: renderHtml(lang, { name, productName: product, link }),
            text: renderText(lang, { name, productName: product, link }),
        });

        await pool.query(
            `INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at, sent_at)
             VALUES ($1, 'credit_refusal', $2, 1, $3, NOW(), ${r.sent ? 'NOW()' : 'NULL'})
             ON CONFLICT (email, category, language, email_num)
             DO UPDATE SET status = $3${r.sent ? ', sent_at = NOW()' : ''}`,
            [to, lang, r.sent ? 'sent' : 'error'],
        ).catch(() => {});

        console.log(`💳↩️ credit refusal recovery ${r.sent ? 'SENT' : `skip (${r.reason})`} -> ${to} [${lang}] ${ppu ? `cu:${ppu}` : 'recharge'}`);
        return r;
    } catch (e) {
        console.error('💳↩️ credit refusal recovery failed (non-fatal):', e.message);
        return { sent: false, reason: 'exception' };
    }
}

module.exports = { sendCreditRefusalRecovery };
