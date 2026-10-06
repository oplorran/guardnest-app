'use strict';

/**
 * cloak-fp-inject
 * ===============
 *
 * Injeta o cloak-fp.js nas páginas de OFERTA (black), num único ponto — sem
 * editar os index.html dos funis. Mesmo padrão do upsell-inbox-bar (buffer da
 * resposta + injeção), registrado DEPOIS do compression() pra capturar o HTML
 * sem compressão e deixar o gzip refazer.
 *
 * Por quê: o cloak-fp.js rodava só na white. Faltava rodar na OFERTA pra pegar
 * um scanner que renderiza JS e passa pelos filtros de header/IP. Aqui ele roda
 * lá também.
 *
 * Seguro por construção:
 *  - só age em GET de página HTML (assets com extensão são ignorados);
 *  - pula /api, /admin, /cybershield (white já tem), /shared, /afiliados, etc.;
 *  - só injeta se Content-Type for text/html, status 200 e houver </head>;
 *  - não injeta duas vezes (checa cloak-fp.js no HTML);
 *  - remove Content-Length (o corpo muda de tamanho);
 *  - modo vem do servidor (CLOAKING_FP_MODE): "shadow" (padrão) só MEDE, a
 *    oferta fica idêntica pro usuário real; "block" liga o bloqueio;
 *  - kill switch: CLOAKING_FP_INJECT=false desliga na hora;
 *  - qualquer exceção cai no comportamento original (fail-open).
 */

const SKIP_PREFIXES = [
    '/api', '/admin', '/cybershield', '/shared', '/afiliados', '/legal',
    '/privacy', '/robots.txt', '/sitemap', '/upsell', '/t/', '/r/', '/go/'
];

function enabled() {
    return String(process.env.CLOAKING_FP_INJECT || 'shadow').trim().toLowerCase() !== 'false';
}
function mode() {
    return String(process.env.CLOAKING_FP_MODE || 'shadow').trim().toLowerCase();
}

/** É uma requisição de PÁGINA (não um asset com extensão) e não um caminho pulado? */
function isOfferPage(req) {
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

function cloakFpInject(req, res, next) {
    if (!enabled() || !isOfferPage(req)) return next();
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
                    if (html.includes('</head>') && !html.includes('cloak-fp.js')) {
                        const tag = '<script src="/shared/js/cloak-fp.js" data-cf-mode="' + mode() + '" data-cf-where="offer"></script>';
                        html = html.replace('</head>', tag + '</head>');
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

module.exports = { cloakFpInject };
