/**
 * Middleware de bloqueio global.
 *
 * Barra visitantes/usuários que estão na tabela `global_blocks` (por IP,
 * e-mail ou telefone presente na requisição). Responde 403 com uma página
 * neutra — não revela o motivo nem que existe um bloqueio nominal.
 *
 * Colocado logo após o cookieParser e ANTES do cloaking/estático, para
 * cobrir páginas de funil + APIs públicas. Endpoints servidor-a-servidor
 * (postbacks/webhooks) e health checks são ignorados: o e-mail do comprador
 * chega no corpo desses webhooks, não em query/cookie, então processos de
 * venda/estorno/analytics continuam funcionando normalmente.
 */
const blocks = require('../lib/global-blocks');

// Prefixos que NUNCA são bloqueados (servidor-a-servidor + saúde).
const SKIP_PREFIXES = [
    '/api/postback',
    '/api/webhooks',
    '/api/checkout-analytics',
    '/api/upsell-mode',
    '/health',
    '/healthz',
    '/favicon',
];

function getClientIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
        const first = String(forwarded).split(',')[0].trim();
        if (first) return first;
    }
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress || null;
}

// Coleta e-mail/telefone candidatos da requisição (query + cookies), sem
// tocar no corpo (para não interferir em webhooks).
function candidateEmails(req) {
    const out = [];
    const q = req.query || {};
    for (const k of ['email', 'payerEmail', 'customer_email', 'e', 'cu_email']) {
        if (q[k]) out.push(String(q[k]));
    }
    const c = req.cookies || {};
    if (c.cu_email) out.push(String(c.cu_email));
    return out;
}
function candidatePhones(req) {
    const out = [];
    const q = req.query || {};
    for (const k of ['phone', 'whatsapp', 'payerPhone', 'telefone']) {
        if (q[k]) out.push(String(q[k]));
    }
    const c = req.cookies || {};
    if (c.cu_phone) out.push(String(c.cu_phone));
    return out;
}

// Página de "site fora do ar" — instabilidade/manutenção. Para o usuário
// bloqueado, TODA URL nossa aparece assim (não revela que é um bloqueio
// nominal). 503 + Retry-After para parecer indisponibilidade temporária.
const OFFLINE_HTML =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow"><title>Temporarily unavailable</title></head>' +
    '<body style="margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;' +
    'background:#0b0b0f;color:#c7ccd4;min-height:100vh;display:flex;align-items:center;justify-content:center;">' +
    '<div style="max-width:460px;text-align:center;padding:28px;">' +
    '<div style="font-size:40px;line-height:1;margin-bottom:18px;">\u26A0\uFE0F</div>' +
    '<h1 style="font-size:20px;font-weight:700;margin:0 0 10px;color:#e5e7eb;">Service temporarily unavailable</h1>' +
    '<p style="font-size:14px;line-height:1.6;margin:0 0 8px;color:#9aa0aa;">' +
    'We are experiencing instability and our systems are temporarily offline for maintenance. ' +
    'Please try again later.</p>' +
    '<p style="font-size:12.5px;line-height:1.6;margin:14px 0 0;color:#6b7280;">' +
    'If you need assistance with your account, our team will contact you by email.</p>' +
    '</div></body></html>';

function deny(res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Retry-After', '3600');
    res.status(503).type('html').send(OFFLINE_HTML);
}

async function globalBlockMiddleware(req, res, next) {
    try {
        const p = req.path || req.url || '';
        if (SKIP_PREFIXES.some((s) => p.startsWith(s))) return next();

        await blocks.ensureFresh();

        const ip = getClientIP(req);
        if (blocks.isIpBlockedSync(ip)) return deny(res);

        for (const em of candidateEmails(req)) {
            if (blocks.isEmailBlockedSync(em)) return deny(res);
        }
        for (const ph of candidatePhones(req)) {
            if (blocks.isPhoneBlockedSync(ph)) return deny(res);
        }

        return next();
    } catch (_e) {
        // Fail-open: nunca derruba tráfego legítimo por erro do bloqueio.
        return next();
    }
}

module.exports = globalBlockMiddleware;
module.exports.getClientIP = getClientIP;
