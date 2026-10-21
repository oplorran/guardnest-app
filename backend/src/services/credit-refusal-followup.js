'use strict';

/**
 * 2º TOQUE da recuperação de recusa de crédito/upsell.
 *
 * O 1º toque (credit-refusal-recovery, instantâneo no webhook de recusa)
 * converte 15-18% mas é ÚNICO: quem não agiu some. Este follow-up pega esse
 * público quente — recusado nas últimas 24-72h, ainda sem compra — e manda UM
 * lembrete com urgência, levando à vitrine de recarga do console (que agora
 * mostra o bônus real de 1ª recarga). Público pequeno e de altíssima intenção.
 *
 * Guardas (espelham o 1º toque):
 *  - gated por CREDIT_REFUSAL_FOLLOWUP_ENABLED=1 (default OFF);
 *  - holdout preservado: só pega quem RECEBEU o 1º (status='sent'); o controle
 *    (status='holdout') nunca entra, então a medição do 1º toque fica intacta;
 *  - dedupe por email_num=2 (um follow-up por recusa);
 *  - pula quem já comprou depois do 1º toque e caixa morta (bounce/complaint).
 */

const { sendResendEmail, isConfigured } = require('./resend-mailer');

// 2º toque da recuperação de recusa: mesmo domínio LIMPO do 1º toque
// (stalkerspy.xyz via RESEND_FROM_RECOVERY), isolado do blast frio.
const RECOVERY_FROM = () => process.env.RESEND_FROM_RECOVERY || process.env.RESEND_FROM;

const CONSOLE_RECHARGE_URL = require('../lib/link-base')
    .baseConsole(process.env.CONSOLE_APP_URL) + '/dashboard?recharge=1';

const BATCH = () => Math.max(1, parseInt(process.env.CREDIT_REFUSAL_FOLLOWUP_BATCH || '150', 10) || 150);

function enabled() {
    return String(process.env.CREDIT_REFUSAL_FOLLOWUP_ENABLED ?? '0').trim().toLowerCase() === '1';
}

const COPY = {
    en: {
        subject: 'Last chance — your credits are still on hold',
        greet: (n) => `Hi${n ? ` ${n}` : ''},`,
        body: `Your payment didn't go through and your credits are still reserved for you — but not for much longer. Cards that fail the first time almost always go through on the second try, and a different card (or a smaller pack) usually clears right away.`,
        cta: 'Complete my purchase now',
        hint: 'It takes about 30 seconds — and your first-recharge bonus is still waiting on your account.',
        ignore: 'If you already completed this purchase, you can ignore this e-mail.',
    },
    es: {
        subject: 'Última oportunidad — tus créditos siguen en espera',
        greet: (n) => `Hola${n ? ` ${n}` : ''},`,
        body: `Tu pago no se procesó y tus créditos siguen reservados para ti — pero no por mucho más. Las tarjetas que fallan la primera vez casi siempre se aprueban al segundo intento, y con otra tarjeta (o un paquete más pequeño) suele pasar de inmediato.`,
        cta: 'Completar mi compra ahora',
        hint: 'Toma unos 30 segundos — y tu bono de primera recarga sigue esperando en tu cuenta.',
        ignore: 'Si ya completaste esta compra, puedes ignorar este correo.',
    },
    pt: {
        subject: 'Última chance — seus créditos ainda estão reservados',
        greet: (n) => `Olá${n ? ` ${n}` : ''},`,
        body: `Seu pagamento não foi concluído e seus créditos ainda estão reservados pra você — mas não por muito tempo. Cartão que falha na primeira quase sempre passa na segunda tentativa, e com outro cartão (ou um pacote menor) costuma aprovar na hora.`,
        cta: 'Concluir minha compra agora',
        hint: 'Leva uns 30 segundos — e seu bônus de primeira recarga continua esperando na sua conta.',
        ignore: 'Se você já concluiu esta compra, pode ignorar este e-mail.',
    },
};

function renderHtml(c, link) {
    return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f5f7;">
<div style="max-width:520px;margin:0 auto;padding:32px 20px;font-family:Arial,Helvetica,sans-serif;color:#1a1a2e;">
  <div style="background:#ffffff;border-radius:12px;padding:32px 28px;border:1px solid #e5e7eb;">
    <p style="font-size:16px;margin:0 0 16px;">${c.greet('')}</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">${c.body}</p>
    <p style="text-align:center;margin:28px 0;">
      <a href="${link}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;padding:14px 28px;border-radius:8px;">${c.cta}</a>
    </p>
    <p style="font-size:13px;line-height:1.6;color:#555;margin:0 0 8px;">${c.hint}</p>
    <p style="font-size:12px;line-height:1.6;color:#999;margin:16px 0 0;">${c.ignore}</p>
  </div>
</div>
</body></html>`;
}

function renderText(c, link) {
    return `${c.greet('')}\n\n${c.body}\n\n${c.cta}:\n${link}\n\n${c.hint}\n${c.ignore}\n`;
}

async function tick(pool) {
    if (!enabled()) return { sent: 0, reason: 'disabled' };
    if (!isConfigured()) return { sent: 0, reason: 'resend_not_configured' };
    let sent = 0, skipped = 0;
    try {
        const cand = await pool.query(
            `SELECT d.email, d.category, d.language
               FROM email_dispatch_log d
              WHERE d.category IN ('credit_refusal','upsell_refusal')
                AND d.email_num = 1 AND d.status = 'sent'
                AND d.sent_at < NOW() - INTERVAL '24 hours'
                AND d.sent_at > NOW() - INTERVAL '72 hours'
                AND NOT EXISTS (SELECT 1 FROM email_dispatch_log f
                                 WHERE f.email = d.email AND f.category = d.category AND f.email_num = 2)
                AND NOT EXISTS (SELECT 1 FROM transactions t
                                 WHERE lower(t.email) = d.email AND t.status = 'approved' AND t.created_at > d.sent_at)
                AND NOT EXISTS (SELECT 1 FROM resend_suppressions s
                                 WHERE lower(s.email) = d.email
                                   AND (s.reason ILIKE '%bounce%' OR s.reason ILIKE '%complaint%' OR s.reason ILIKE '%spam%'))
              ORDER BY d.sent_at ASC
              LIMIT $1`,
            [BATCH()],
        );
        for (const row of cand.rows) {
            const to = row.email;
            const lang = ['en', 'es', 'pt'].includes(row.language) ? row.language : 'en';
            const c = COPY[lang] || COPY.en;
            // Reserva o slot ANTES de enviar (idempotência anti-corrida): se outra
            // execução pegar o mesmo, o ON CONFLICT barra o segundo.
            const slot = await pool.query(
                `INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at)
                 VALUES ($1, $2, $3, 2, 'sending', NOW())
                 ON CONFLICT (email, category, language, email_num) DO NOTHING
                 RETURNING id`,
                [to, row.category, lang],
            ).catch(() => ({ rows: [] }));
            if (!slot.rows.length) { skipped++; continue; }
            const r = await sendResendEmail({
                to, from: RECOVERY_FROM(), subject: c.subject,
                html: renderHtml(c, CONSOLE_RECHARGE_URL),
                text: renderText(c, CONSOLE_RECHARGE_URL),
            }).catch(() => ({ sent: false }));
            await pool.query(
                `UPDATE email_dispatch_log SET status = $4${r.sent ? ', sent_at = NOW()' : ''}
                  WHERE email = $1 AND category = $2 AND language = $3 AND email_num = 2`,
                [to, row.category, lang, r.sent ? 'sent' : 'error'],
            ).catch(() => {});
            if (r.sent) sent++;
            // throttle leve pra não martelar o Resend
            await new Promise((res) => setTimeout(res, 400));
        }
        if (sent || skipped) console.log(`💳↩️2 credit-refusal follow-up: ${sent} enviados, ${skipped} pulados`);
        return { sent, skipped };
    } catch (e) {
        console.error('credit-refusal-followup (non-fatal):', e.message);
        return { sent, reason: 'exception' };
    }
}

module.exports = { tick, enabled };
