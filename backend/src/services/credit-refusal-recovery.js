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

// Recuperação de recusa é e-mail que mexe com dinheiro: sai do domínio LIMPO
// (stalkerspy.xyz via RESEND_FROM_RECOVERY) pra NÃO dividir reputação com o
// blast frio (xaimonitor). Cai no RESEND_FROM padrão se o env não estiver setado.
const RECOVERY_FROM = () => process.env.RESEND_FROM_RECOVERY || process.env.RESEND_FROM;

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
const CONSOLE_RECHARGE_URL = require('../lib/link-base')
    .baseConsole(process.env.CONSOLE_APP_URL) + '/dashboard?recharge=1';

function enabled() {
    const v = String(process.env.CREDIT_REFUSAL_RECOVERY_ENABLED ?? '1').trim().toLowerCase();
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

// ==================== MOTIVO DA RECUSA ====================
// A PerfectPay manda `sale_status_detail` no webhook e a gente já gravava sem
// usar. Medido em 14 dias: 58% é o emissor barrando a transação (não é falta de
// dinheiro), 26% é saldo de verdade e ~11% é falha técnica que passa na segunda
// tentativa. Mandar os três pro mesmo link — o checkout que acabou de recusar —
// foi por que a versão anterior não teve lift nenhum (23,8% com e-mail contra
// 24,7% sem). Cada motivo precisa de saída diferente.
const MOTIVO = {
    SALDO: 'saldo',
    BLOQUEIO: 'bloqueio',
    TECNICO: 'tecnico',
    DESCONHECIDO: 'desconhecido',
};

function classificaMotivo(detail) {
    const d = String(detail || '').toLowerCase();
    if (!d) return MOTIVO.DESCONHECIDO;
    if (/no balance|insufficient|sem saldo|sin saldo/.test(d)) return MOTIVO.SALDO;
    if (/blocked|not authorized|not allowed|restricted|card administrator|lost card|stolen/.test(d)) {
        return MOTIVO.BLOQUEIO;
    }
    if (/expired|authentication|security code|cvv|invalid card|invalid credit card|invalid transaction|could not be processed|too many attempts/.test(d)) {
        return MOTIVO.TECNICO;
    }
    return MOTIVO.DESCONHECIDO;
}

// Grupo de controle: sem ele não há como separar o efeito do e-mail dos 26% que
// voltam a comprar sozinhos em 7 dias. Sorteio estável pelo e-mail (não random)
// pra que o mesmo endereço caia sempre do mesmo lado.
function noControle(email) {
    const pct = Math.min(Math.max(parseInt(process.env.REFUSAL_HOLDOUT_PCT || '10', 10), 0), 50);
    if (!pct) return false;
    let h = 0;
    for (let i = 0; i < email.length; i += 1) h = (h * 31 + email.charCodeAt(i)) % 100003;
    return (h % 100) < pct;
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

// Linha que troca conforme o motivo, sobreposta à copy base. Só o miolo muda:
// o que o comprador precisa FAZER é diferente em cada caso, e é isso que a
// versão anterior não dizia.
const POR_MOTIVO = {
    en: {
        [MOTIVO.SALDO]: {
            body: (p) => `Your card didn't have enough available balance for <strong>${p}</strong>.`,
            hint: 'A smaller pack goes through on the same card — you keep the credits and can top up again whenever you want.',
        },
        [MOTIVO.BLOQUEIO]: {
            body: (p) => `Your bank blocked the charge for <strong>${p}</strong> — the card is fine, the bank just refused this specific transaction.`,
            hint: 'A different card almost always goes through on the first try. Debit cards and virtual cards work too.',
        },
        [MOTIVO.TECNICO]: {
            body: (p) => `The checkout session for <strong>${p}</strong> expired before the payment was confirmed.`,
            hint: 'Nothing was charged. Trying again usually works right away.',
        },
    },
    es: {
        [MOTIVO.SALDO]: {
            body: (p) => `Tu tarjeta no tenía saldo disponible suficiente para <strong>${p}</strong>.`,
            hint: 'Un paquete más pequeño se aprueba con la misma tarjeta — los créditos quedan contigo y puedes recargar cuando quieras.',
        },
        [MOTIVO.BLOQUEIO]: {
            body: (p) => `Tu banco bloqueó el cargo de <strong>${p}</strong> — la tarjeta está bien, el banco solo rechazó esta transacción.`,
            hint: 'Con otra tarjeta suele aprobarse al primer intento. Débito y tarjetas virtuales también funcionan.',
        },
        [MOTIVO.TECNICO]: {
            body: (p) => `La sesión de pago de <strong>${p}</strong> expiró antes de confirmarse.`,
            hint: 'No se cobró nada. Intentar de nuevo casi siempre funciona.',
        },
    },
    pt: {
        [MOTIVO.SALDO]: {
            body: (p) => `Seu cartão não tinha limite disponível suficiente para <strong>${p}</strong>.`,
            hint: 'Um pacote menor passa no mesmo cartão — os créditos ficam com você e dá pra recarregar quando quiser.',
        },
        [MOTIVO.BLOQUEIO]: {
            body: (p) => `Seu banco bloqueou a cobrança de <strong>${p}</strong> — o cartão está normal, o banco só recusou esta transação.`,
            hint: 'Com outro cartão costuma passar de primeira. Débito, cartão virtual e PIX também funcionam.',
        },
        [MOTIVO.TECNICO]: {
            body: (p) => `A sessão de pagamento de <strong>${p}</strong> expirou antes de confirmar.`,
            hint: 'Nada foi cobrado. Tentar de novo quase sempre resolve.',
        },
    },
};

function copyPara(lang, motivo) {
    const base = COPY[lang] || COPY.en;
    const ex = (POR_MOTIVO[lang] || POR_MOTIVO.en)[motivo];
    return ex ? { ...base, body: ex.body, hint: ex.hint } : base;
}

function renderHtml(c, { name, productName, link }) {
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

function renderText(c, { name, productName, link }) {
    const firstName = String(name || '').trim().split(/\s+/)[0] || '';
    const body = c.body(productName).replace(/<[^>]+>/g, '');
    return `${c.greet(firstName)}\n\n${body}\n\n${c.cta}:\n${link}\n\n${c.hint}\n${c.ignore}\n`;
}

/**
 * Dispara o e-mail de recuperação de recusa. Fire-and-forget: nunca lança —
 * loga e devolve { sent, reason }. `pool` é o do postbacks (mesma conexão).
 *
 * `statusDetail` é o sale_status_detail do webhook, que decide a copy e a saída.
 * `fluxo` é 'credito' (recarga/cu1–cu7) ou 'funil' (upsell do funil, público que
 * o sale_cancelled exclui por já ter compra aprovada).
 */
async function sendCreditRefusalRecovery(pool, {
    email, name, productCode, productName, planCode, language, country,
    statusDetail = null, fluxo = 'credito',
}) {
    try {
        if (!enabled()) return { sent: false, reason: 'disabled' };
        if (!isConfigured()) return { sent: false, reason: 'resend_not_configured' };
        const to = String(email || '').trim().toLowerCase();
        if (!to || !to.includes('@')) return { sent: false, reason: 'no_email' };

        // Categoria separada por fluxo: o de funil é público novo (comprador
        // recusado no upsell, que o sale_cancelled exclui de propósito), e medir
        // os dois juntos esconderia qual deles funciona.
        const categoria = fluxo === 'funil' ? 'upsell_refusal' : 'credit_refusal';

        // No fluxo de funil, só quem JÁ comprou. Quem nunca comprou é público do
        // sale_cancelled (esteira de 4 e-mails no AC) e receberia dois e-mails
        // pela mesma recusa. A lacuna que este fluxo fecha é exatamente o
        // complemento: o comprador que o sale_cancelled exclui.
        if (fluxo === 'funil') {
            const comprador = await pool.query(
                `SELECT 1 FROM transactions
                  WHERE lower(email) = $1 AND lower(status) IN ('approved','paid','completed')
                  LIMIT 1`,
                [to],
            ).catch(() => ({ rows: [] }));
            if (!comprador.rows.length) return { sent: false, reason: 'nao_comprador_vai_pro_sale_cancelled' };
        }

        // Dedupe 24h: retries do webhook e novas tentativas do comprador geram
        // várias recusas em sequência — um único e-mail já cobre todas. Vale
        // entre os dois fluxos: quem foi recusado no upsell de funil e na
        // recarga no mesmo dia recebe um e-mail, não dois.
        const dup = await pool.query(
            `SELECT 1 FROM email_dispatch_log
              WHERE email = $1 AND category IN ('credit_refusal','upsell_refusal')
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

        // Controle: registra como 'holdout' e não envia, pra que a comparação
        // saia da mesma query do resultado em vez de eu reconstruir o grupo
        // depois. Sem isso não há como separar o efeito do e-mail dos 26% que
        // voltam a comprar sozinhos em 7 dias.
        //
        // Sorteia DEPOIS das guardas de propósito: se viesse antes, caixa com
        // bounce cairia no controle (onde é contada) mas seria pulada no grupo
        // que recebe. O controle ficaria cheio de endereço morto, que não
        // converte, e o e-mail pareceria funcionar melhor do que funciona.
        if (noControle(to)) {
            await pool.query(
                `INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at)
                 VALUES ($1, $2, $3, 1, 'holdout', NOW())
                 ON CONFLICT (email, category, language, email_num) DO NOTHING`,
                [to, categoria, normalizeLang(language, productName, country)],
            ).catch(() => {});
            return { sent: false, reason: 'holdout' };
        }

        const code = String(productCode || '').toUpperCase();
        const plan = String(planCode || '').toUpperCase();
        const ppu = UPSELL_CHECKOUT[code] || UPSELL_CHECKOUT[plan] || null;

        // Destino. No fluxo de crédito, de volta ao mesmo degrau (o comprador
        // quer aquele pacote). No fluxo de funil não existe mapa de checkout dos
        // upsells — e mandar de volta pro mesmo upsell seria reconquistar uma
        // venda de ~26% de margem, porque em geral foi o mentorado que vendeu o
        // front. O console é o downsell certo: ticket menor (o que os 26% de
        // "sem saldo" precisam) e ~85% de margem no extrato da PerfectPay.
        const motivo = classificaMotivo(statusDetail);
        const lang = normalizeLang(language, productName, country);

        // Destino do crédito: só o PT continua na PerfectPay (crédito PT não
        // migrou). Todo o resto vai pro console, que abre o checkout do Paggins
        // (defaultCheckout → INTL_PAGGINS_URL p/ não-PT). Assim a recarga/upsell
        // de crédito internacional reabre no Paggins, não num PPU morto.
        const link = fluxo === 'funil'
            ? CONSOLE_RECHARGE_URL
            : (lang === 'pt' && ppu ? `https://go.perfectpay.com.br/${ppu}` : CONSOLE_RECHARGE_URL);
        const c = copyPara(lang, motivo);
        const product = String(productName || 'your credits').trim();

        const r = await sendResendEmail({
            to,
            from: RECOVERY_FROM(),
            subject: c.subject,
            html: renderHtml(c, { name, productName: product, link }),
            text: renderText(c, { name, productName: product, link }),
        });

        await pool.query(
            `INSERT INTO email_dispatch_log (email, category, language, email_num, status, dispatched_at, sent_at)
             VALUES ($1, $2, $3, 1, $4, NOW(), ${r.sent ? 'NOW()' : 'NULL'})
             ON CONFLICT (email, category, language, email_num)
             DO UPDATE SET status = $4${r.sent ? ', sent_at = NOW()' : ''}`,
            [to, categoria, lang, r.sent ? 'sent' : 'error'],
        ).catch(() => {});

        console.log(`💳↩️ ${categoria} ${r.sent ? 'SENT' : `skip (${r.reason})`} -> ${to} [${lang}/${motivo}] ${fluxo === 'funil' ? 'console' : (ppu ? `cu:${ppu}` : 'recharge')}`);
        return r;
    } catch (e) {
        console.error('💳↩️ credit refusal recovery failed (non-fatal):', e.message);
        return { sent: false, reason: 'exception' };
    }
}

module.exports = { sendCreditRefusalRecovery, classificaMotivo, MOTIVO };
