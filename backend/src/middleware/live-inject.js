'use strict';

/**
 * live-inject
 * ===========
 *
 * Injeta o beacon de presença (/shared/js/zspy-live.js) em TODA página HTML de
 * funil, num único ponto — sem editar os ~140 HTML dos funis nem depender do
 * cache de 7 dias do /shared (a tag, com ?v=, é controlada aqui).
 *
 * Mesmo padrão do cloak-fp-inject / upsell-inbox-bar: buffer da resposta +
 * injeção antes do </head>, registrado DEPOIS do compression() pra pegar o
 * HTML cru e deixar o gzip refazer.
 *
 * Seguro por construção:
 *  - só age em GET de página HTML (assets com extensão são ignorados);
 *  - pula painéis/admin, white pages, legal, API, shared etc.;
 *  - só injeta se Content-Type for text/html, status 200 e houver </head>;
 *  - não injeta duas vezes;
 *  - remove Content-Length (o corpo muda de tamanho);
 *  - kill switch: LIVE_PRESENCE_INJECT=false desliga na hora;
 *  - qualquer exceção cai no comportamento original (fail-open).
 */

const SCRIPT_TAG = '<script src="/shared/js/zspy-live.js?v=1" async></script>';

const SKIP_PREFIXES = [
    '/api', '/admin', '/painel', '/ao-vivo', '/tracking', '/cybershield', '/familyguard',
    '/white', '/shared', '/afiliados', '/legal', '/privacy', '/terms', '/robots.txt',
    '/sitemap', '/healthz', '/.well-known', '/t/', '/r/', '/go/', '/crm', '/dispatch',
    '/contingencia', '/spy-app', '/app-pt',
];

function enabled() {
    return String(process.env.LIVE_PRESENCE_INJECT || 'true').trim().toLowerCase() !== 'false';
}

/** É uma requisição de PÁGINA (não um asset com extensão) e não um caminho pulado? */
function isFunnelPage(req) {
    if (req.method !== 'GET') return false;
    const accept = String(req.headers.accept || '');
    if (accept.indexOf('text/html') === -1) return false;
    const p = String(req.path || '').toLowerCase();
    for (const pre of SKIP_PREFIXES) {
        if (p === pre || p.startsWith(pre.endsWith('/') ? pre : pre + '/') || p.startsWith(pre)) return false;
    }
    const last = p.split('/').pop();
    return p.endsWith('/') || p.endsWith('.html') || !last.includes('.');
}

function liveInject(req, res, next) {
    if (!enabled() || !isFunnelPage(req)) return next();
    try {
        const chunks = [];
        const origWrite = res.write.bind(res);
        const origEnd = res.end.bind(res);

        res.write = function (chunk, encoding, cb) {
            if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
            if (typeof encoding === 'function') encoding();
            else if (typeof cb === 'function') cb();
            return true;
        };

        res.end = function (chunk, encoding, cb) {
            try {
                if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
                res.write = origWrite;
                res.end = origEnd;
                const ct = String(res.getHeader('Content-Type') || '');
                const status = res.statusCode || 200;
                let buf = Buffer.concat(chunks);
                if (status === 200 && ct.includes('text/html')) {
                    let html = buf.toString('utf8');
                    if (html.includes('</head>') && !html.includes('zspy-live.js')) {
                        html = html.replace('</head>', SCRIPT_TAG + '</head>');
                        buf = Buffer.from(html, 'utf8');
                        res.removeHeader('Content-Length'); // corpo mudou de tamanho
                    }
                }
                return origEnd(buf, typeof encoding === 'function' ? undefined : encoding,
                    typeof encoding === 'function' ? encoding : cb);
            } catch (e) {
                try { res.write = origWrite; res.end = origEnd; return origEnd(Buffer.concat(chunks)); }
                catch { return origEnd(); }
            }
        };
    } catch { /* fail-open: segue sem injeção */ }
    return next();
}

module.exports = { liveInject, isFunnelPage };
