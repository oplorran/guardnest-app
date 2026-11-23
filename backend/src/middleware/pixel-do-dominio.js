'use strict';

/**
 * pixel-do-dominio
 * ================
 *
 * Injeta o pixel do DOMÍNIO do afiliado no HTML dos funis Next exportados
 * (/csc e /dfc), que NÃO têm pixel hardcoded no build e não passam pelo
 * `gestorCheckout` porque são servidos pelos próprios mounts `/csc` e `/dfc`.
 *
 * O gestorCheckout resolve o mesmo problema nos funis estáticos de
 * perfectpay/ (troca o `fbq('init', ...)` hardcoded). Aqui a abordagem é a
 * inversa e mais simples: o build não traz pixel nenhum, então nós é que
 * inserimos o `fbq('init')` — não há default a trocar.
 *
 * Sem pixel cadastrado no domínio, nenhum byte muda: a página continua com o
 * comportamento atual (e o /dfc segue com o pixel do próprio componente
 * React). Só o id vai pro navegador; o token do CAPI nunca sai do servidor.
 *
 * Fail-open em tudo: qualquer exceção devolve o corpo original.
 */

const afiliadoDominio = require('../services/afiliado-dominio');

// Só páginas de funil. Assets (.js/.css/imagem) passam direto.
function isTarget(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const p = req.path || '/';
    if (p.startsWith('/_next/') || p.startsWith('/api/')) return false;
    const last = p.split('/').pop() || '';
    if (last.includes('.') && !/\.html?$/i.test(last)) return false;
    return true;
}

function snippet(pixelId) {
    // fbevents + init + PageView. Mesmo formato do snippet do Meta, com o id do
    // domínio. `fbq` fica na fila até o fbevents carregar — o resto do funil
    // (eventos de checkout) usa a mesma fila e herda este pixel.
    return (
        '<script id="fb-pixel-dominio">' +
        '!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?' +
        'n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;' +
        "n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;" +
        "t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}" +
        "(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');" +
        `fbq('init','${pixelId}');fbq('track','PageView');` +
        '</script>'
    );
}

/**
 * Devolve um middleware. `funnels` é a lista de prefixos que ele atende
 * (ex.: ['/csc']), pra ficar montado antes do static de cada funil.
 *
 * `envPadrao` (opcional) é o nome de uma env com o pixel PADRÃO do funil, usado
 * quando o domínio não tem pixel próprio. No /csc é `FB_PIXEL_ID` — a mesma
 * env que o CAPI já lê —, então ligar o pixel do produtor é setar UMA variável
 * (browser e servidor passam a marcar juntos, sem rebuild).
 */
function pixelDoDominio(funnels, envPadrao) {
    const prefixos = (funnels || []).map((f) => f.replace(/\/+$/, '')).filter(Boolean);

    return function middleware(req, res, next) {
        // Montado com app.use('/csc', ...) o Express já tirou o prefixo de
        // `req.path`, então o teste contra os prefixos usa a URL original.
        const url = String(req.originalUrl || req.url || '/');
        if (!prefixos.some((pre) => url === pre || url.startsWith(pre + '/'))) return next();
        if (!isTarget(req)) return next();

        let px = null;
        try {
            const host = String(req.headers['x-forwarded-host'] || req.hostname || '')
                .split(',')[0].trim();
            px = afiliadoDominio.pixelPara(host);
            // Ainda não sincronizou (boot): deixa esta request seguir e libera um
            // refresh em segundo plano. A partir da próxima o pixel está lá.
            if (!px) afiliadoDominio.aquecer();
        } catch (_) { /* fail-open */ }
        // Sem pixel do domínio, cai no papel padrão do funil (se houver).
        if ((!px || !px.id) && envPadrao) {
            const idPadrao = String(process.env[envPadrao] || '').trim();
            if (/^\d{10,20}$/.test(idPadrao)) px = { id: idPadrao };
        }
        if (!px || !px.id) return next();

        // O Host muda a resposta: o cache por URL pura entregaria o pixel errado.
        res.setHeader('Cache-Control', 'no-cache');
        if (px.id) res.setHeader('X-Cloak-Pixel', px.id);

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
                res.write = origWrite;
                res.end = origEnd;
                const done = typeof encoding === 'function' ? encoding : cb;
                try {
                    if (chunk) {
                        chunks.push(Buffer.isBuffer(chunk)
                            ? chunk
                            : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined));
                    }
                    let buf = Buffer.concat(chunks);
                    const ct = String(res.getHeader('Content-Type') || '');
                    if (buf.length && ct.includes('text/html')) {
                        let html = buf.toString('utf8');
                        // O <noscript> do Meta é uma URL fixa com o id do pixel.
                        // Trocar o id nele é sempre seguro e evita que o fallback
                        // (JS desligado) marque no pixel errado.
                        html = html.replace(
                            /(facebook\.com\/tr\?id=)\d{10,20}/g,
                            '$1' + px.id
                        );
                        // Um funil que já tem fbq próprio não recebe o nosso (o
                        // /dfc é assim). Evita init duplicado e mistura de pixels.
                        const jaTem = /fbq\(\s*['"]init['"]/.test(html);
                        if (!jaTem) {
                            if (html.includes('</head>')) {
                                html = html.replace('</head>', snippet(px.id) + '</head>');
                            } else {
                                html = snippet(px.id) + html;
                            }
                        }
                        if (html !== buf.toString('utf8')) {
                            buf = Buffer.from(html, 'utf8');
                            res.removeHeader('Content-Length');
                            res.removeHeader('ETag');
                        }
                    }
                    return origEnd(buf, done);
                } catch (e) {
                    try { return origEnd(Buffer.concat(chunks), done); } catch { return origEnd(); }
                }
            };
        } catch { /* fail-open */ }

        return next();
    };
}

module.exports = { pixelDoDominio };
