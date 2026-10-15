/**
 * Portão das rotas que gastam RapidAPI.
 *
 * O navegador não deixa a página trocar Origin nem Sec-Fetch-Site. Um site
 * copiado chama a API com o domínio dele e toma 403. Um script sem esses
 * cabeçalhos também toma 403.
 *
 * Curl que forja Origin de um domínio nosso ainda passa: o teto em
 * rapid-budget.js é o que impede essa chamada de virar fatura.
 *
 * Tráfego da isca chega pelo Worker com X-ZP-Proxy (segredo só no servidor).
 */
const crypto = require('crypto');

function hostOf(url) {
    if (!url) return '';
    try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
}

function secretsMatch(given, expected) {
    if (!given || !expected) return false;
    const a = Buffer.from(String(given));
    const b = Buffer.from(String(expected));
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function decidePaidAccess(input) {
    const origin = input.origin || '';
    const referer = input.referer || '';
    const site = String(input.secFetchSite || '').toLowerCase();
    const ownHost = String(input.requestHost || '').toLowerCase();
    const isAllowedHost = input.isAllowedHost || (() => false);

    if (secretsMatch(input.proxyHeader, input.workerSecret)) {
        return { ok: true, via: 'worker' };
    }
    if (secretsMatch(input.ewCookie, input.workerSecret)) {
        return { ok: true, via: 'ew-cookie' };
    }

    const caller = hostOf(origin) || hostOf(referer);
    const callerOk = () => !!caller && (caller === ownHost || isAllowedHost(caller));

    if (site === 'same-origin' || site === 'same-site') {
        if (!caller || callerOk()) return { ok: true, via: site };
        return { ok: false, via: 'foreign-same-site' };
    }
    if (site === 'cross-site') {
        if (caller && isAllowedHost(caller)) return { ok: true, via: 'cross-site' };
        return { ok: false, via: 'cross-site' };
    }
    // Sem Sec-Fetch-Site: navegador antigo. Com "none": a pessoa abriu a URL
    // direto, e essa rota só existe para o fetch do funil.
    if (site === 'none') return { ok: false, via: 'navigate' };
    if (callerOk()) return { ok: true, via: 'legacy' };
    return { ok: false, via: 'no-headers' };
}

function paidApiGuard(req, res, next) {
    const isAllowed = (req.app && req.app.locals && req.app.locals.isAllowedFrontHost) || (() => false);
    const decision = decidePaidAccess({
        origin: req.get('origin') || '',
        referer: req.get('referer') || '',
        secFetchSite: req.get('sec-fetch-site') || '',
        proxyHeader: req.get('x-zp-proxy') || '',
        ewCookie: (req.cookies && req.cookies.cloak_ew) || '',
        workerSecret: process.env.ENTRY_WORKER_SECRET || '',
        requestHost: req.hostname || '',
        isAllowedHost: isAllowed
    });
    if (decision.ok) return next();
    const url = req.originalUrl || req.url || '';
    if (url.indexOf('/api/whatsapp-check') !== -1) {
        return res.status(403).json({ registered: true, picture: null, name: null, error: 'forbidden' });
    }
    return res.status(403).json({ error: 'Forbidden' });
}

module.exports = { decidePaidAccess, paidApiGuard, hostOf };
