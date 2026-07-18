/**
 * Entrega de acesso ao relatório via WhatsApp (Z-API) para compradores do funil
 * de Instagram (Gram Detect).
 *
 * A entrega REAL do produto é por email (credenciais + área de membros — ver
 * página de thankyou). Esta mensagem é uma CONFIRMAÇÃO truthful que:
 *   - avisa que o relatório está pronto,
 *   - aponta o comprador para o email (acesso/login),
 *   - oferece suporte respondendo o WhatsApp.
 *
 * Segurança / anti-ban:
 *   - Desligado por padrão. Ative com INSTA_WHATSAPP_DELIVERY=1.
 *   - Só envia para COMPRADORES (volume baixo), nunca em massa.
 *   - Idempotente por transação (tabela insta_whatsapp_log) — reenvio de webhook
 *     não dispara mensagem duplicada.
 */
const pool = require('../database');
const { zapiSendText } = require('./zapi');

const ENABLED =
    process.env.INSTA_WHATSAPP_DELIVERY === '1' ||
    process.env.INSTA_WHATSAPP_DELIVERY === 'true';

function isEnabled() {
    return ENABLED;
}

function normalizeWaPhone(raw) {
    if (!raw) return null;
    let d = String(raw).replace(/\D/g, '');
    if (!d) return null;
    d = d.replace(/^0+/, '');
    // E.164 sem '+': entre 8 e 15 dígitos.
    if (d.length < 8 || d.length > 15) return null;
    return d;
}

function buildMessage({ name, username, lang }) {
    const first = (name || '').trim().split(/\s+/)[0] || '';
    const hi = first ? `${first}, ` : '';
    const uname = username && !/^\(/.test(username) ? String(username).replace(/^@/, '') : '';
    const at = uname ? (lang === 'es' ? ` sobre @${uname}` : ` on @${uname}`) : '';
    if (lang === 'es') {
        return (
            `¡Hola ${hi}👀 tu informe de Gram Detect${at} ya está listo.\n\n` +
            `Acabamos de enviarte el acceso y las credenciales a tu correo — ` +
            `revisa tu bandeja de entrada (y la carpeta de spam).\n\n` +
            `¿Necesitas ayuda? Responde a este mensaje. — Gram Detect`
        );
    }
    return (
        `Hi ${hi}👀 your Gram Detect report${at} is ready.\n\n` +
        `We've just emailed your access + login credentials — ` +
        `check your inbox (and your spam folder).\n\n` +
        `Need help? Just reply to this message. — Gram Detect`
    );
}

/**
 * Envia (uma única vez) a confirmação de entrega por WhatsApp.
 * Fire-and-forget: nunca lança; retorna um objeto de status.
 */
async function sendInstaReportWhatsApp({ transactionId, phone, name, username, lang } = {}) {
    if (!ENABLED) return { skipped: 'disabled' };
    const norm = normalizeWaPhone(phone);
    if (!norm) return { skipped: 'no_phone' };
    if (!transactionId) return { skipped: 'no_tx' };

    // Idempotência: reivindica a transação. Se já existe, não reenvia.
    try {
        const claim = await pool.query(
            `INSERT INTO insta_whatsapp_log (transaction_id, phone, status, created_at)
             VALUES ($1, $2, 'sending', NOW())
             ON CONFLICT (transaction_id) DO NOTHING
             RETURNING transaction_id`,
            [transactionId, norm]
        );
        if (claim.rowCount === 0) return { skipped: 'already_sent' };
    } catch (e) {
        console.error('insta-whatsapp claim error:', e.message);
        return { skipped: 'log_error' };
    }

    try {
        const message = buildMessage({ name, username, lang });
        const res = await zapiSendText(norm, message);
        const ok = !!(res && res.ok);
        await pool
            .query(`UPDATE insta_whatsapp_log SET status = $2, sent_at = NOW() WHERE transaction_id = $1`, [
                transactionId,
                ok ? 'sent' : 'failed'
            ])
            .catch(() => {});
        if (ok) console.log(`📲 WhatsApp entrega enviado → ${norm} (tx ${transactionId})`);
        else console.warn(`📲 WhatsApp entrega FALHOU → ${norm} (tx ${transactionId})`);
        return { ok, phone: norm };
    } catch (e) {
        console.error('insta-whatsapp send error:', e.message);
        await pool
            .query(`UPDATE insta_whatsapp_log SET status = 'failed' WHERE transaction_id = $1`, [transactionId])
            .catch(() => {});
        return { ok: false, error: e.message };
    }
}

module.exports = { sendInstaReportWhatsApp, isEnabled, normalizeWaPhone };
