'use strict';

/**
 * gestor-checkout
 * ===============
 *
 * Nos domínios de gestor (services/gestor-domains), troca os códigos de plano
 * da PerfectPay do funil pelos do gestor antes de entregar HTML/JS. Um só
 * ponto, sem duplicar os funis: o Magnum e o Gabriel servem os mesmos arquivos
 * e cada um sai com o próprio checkout — inclusive dividindo o mesmo domínio
 * por rota (funil/idioma).
 *
 * Registrar DEPOIS do compression() e ANTES dos express.static dos funis —
 * captura o corpo cru e o compression comprime o resultado.
 *
 * Seguro por construção:
 *  - só age em GET/HEAD de página (sem extensão, "/" ou .html) e de .js, e só
 *    em host de gestor que tenha pelo menos um código configurado;
 *  - derruba If-None-Match/If-Modified-Since/Range: o ETag do static é do
 *    arquivo em disco, e um 304 devolveria ao navegador o corpo com o código
 *    antigo;
 *  - Cache-Control: no-cache no resultado, pra troca de código valer na hora;
 *  - qualquer exceção entrega o corpo original (fail-open).
 */

const gestorDomains = require('../services/gestor-domains');
const pixelPool = require('../services/cloak-pixel-pool');
const afiliadoDominio = require('../services/afiliado-dominio');

// Pixel do navegador do funil Zap vem HARDCODED no HTML (fbq('init', ...)), um
// por idioma. Pra rodar num domínio novo com pixel novo, trocamos o default do
// idioma na entrega quando o host+rota tem pixel próprio. Uma página só tem o
// pixel do próprio idioma, então trocar qualquer default conhecido é seguro.
// WA_DEFAULT_BROWSER_PIXEL (env) entra na lista se o default do HTML mudar.
const DEFAULT_WA_PIXELS = [
    '726299943423075',  // ingles
    '534495082571779',  // espanhol
    '820651673268238',  // portugues
    '1152754042657342', // frances
    '2428826447595834', // italiano
    '1042189908225707', // alemao
    ...String(process.env.WA_DEFAULT_BROWSER_PIXEL || '').split(',').map(s => s.trim()).filter(Boolean),
];

// Pixels DEFAULT do funil de Instagram (GRAM), um por idioma, HARDCODED no
// pixel-loader.js (BROWSER_PIXELS) e nas páginas de UPSELL (fbq('init',...)).
// Trocados pelo pixel do gestor igual aos de WhatsApp — assim um domínio gestor
// (zapstalker/oak) sai 100% no pixel próprio (browser + upsell), sem tocar no
// arquivo compartilhado dos demais domínios. Só age em host gestor (per-host).
const DEFAULT_INSTA_PIXELS = [
    '1419946402834818', // PABLO - INSTA - 06/10/26 001 (todos os idiomas)
    '1511221260183373', // legado en (GRAM SPY - 2026) — mantido pra swap
    '992392907152672',  // legado es
    '894907326565104',  // legado pt
    '1782030366444441', // legado fr
    '4663056003978130', // legado it
    '1523959606196468', // legado de
    ...String(process.env.INSTA_DEFAULT_BROWSER_PIXEL || '').split(',').map(s => s.trim()).filter(Boolean),
];

const DEFAULT_TINDER_PIXELS = [
    '1073494625412903',
    ...String(process.env.TINDER_DEFAULT_BROWSER_PIXEL || '').split(',').map(s => s.trim()).filter(Boolean),
];

function isTarget(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const p = req.path || '';
    if (p.startsWith('/api/')) return false;
    const last = p.split('/').pop();
    return p.endsWith('/') || p.endsWith('.html') || p.endsWith('.js') || !last.includes('.');
}

function gestorCheckout(req, res, next) {
    if (!isTarget(req)) return next();
    // req.path aqui ainda é o caminho completo (os mounts de static ainda não
    // tiraram o prefixo), então a rota do gestor (/instagram/en...) é visível.
    const entry = gestorDomains.gestorForRequest(req.hostname, req.path);
    const temPixel = !!(entry && entry.pixel && entry.pixel.id);

    // ── Pixel por BM (escopado): só em host da allowlist + ?px=<id> no pool ──
    // Grava cookie cloak_px pra o resto da sessão (navegador + CAPI) usar o
    // pixel daquela BM. Sem isso, tudo segue o comportamento de hoje.
    let pxId = null;
    try {
        if (pixelPool.isPxHost(req.hostname)) {
            const reqFunnel = /\/instagram\b/i.test(req.path) ? 'instagram' : (/\/whatsapp\b/i.test(req.path) ? 'whatsapp' : '');
            const p = pixelPool.resolve((req.query || {}).px, reqFunnel);
            if (p && p.id) pxId = p.id;
        }
    } catch (_) {}
    if (pxId) {
        try {
            res.cookie('cloak_px', pxId, { maxAge: 30 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', path: '/', secure: req.secure || req.headers['x-forwarded-proto'] === 'https' });
        } catch (_) {}
    }

    // Pixel do domínio do afiliado. Sem id cadastrado, a página segue com o
    // pixel padrão. O px da BM e o pixel do gestor continuam na frente.
    const affPx = afiliadoDominio.pixelPara(req.hostname);
    const affId = affPx && affPx.id;

    if (!pxId && !affId && (!entry || (!Object.keys(entry.codes).length && !temPixel))) return next();

    // Pixel alvo do navegador: px da BM vence; senão o pixel do gestor; senão o do domínio.
    const targetPixel = pxId || (temPixel ? entry.pixel.id : null) || affId || null;

    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
    delete req.headers.range;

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
                if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding : undefined));
                let buf = Buffer.concat(chunks);
                const ct = String(res.getHeader('Content-Type') || '');
                if (buf.length && (ct.includes('text/html') || ct.includes('javascript'))) {
                    const before = buf.toString('utf8');
                    let after = entry ? gestorDomains.swapCodes(entry, before) : before;
                    // Troca o pixel do navegador (Zap: hardcoded no HTML) pelo alvo
                    // (px da BM, ou o pixel do gestor).
                    if (targetPixel) {
                        for (const def of [...DEFAULT_WA_PIXELS, ...DEFAULT_INSTA_PIXELS, ...DEFAULT_TINDER_PIXELS]) {
                            if (def !== targetPixel) after = after.split(def).join(targetPixel);
                        }
                    }
                    // Pixels adicionais: inicia cada um logo depois do snippet do pixel principal.
                    const extraPx = (entry && Array.isArray(entry.extraPixels) ? entry.extraPixels : [])
                        .map(x => x.id).filter(id => id && id !== targetPixel);
                    if (extraPx.length && ct.includes('text/html') && !after.includes('data-zs-extra-px')) {
                        const inits = extraPx.map(id => "fbq('init','" + id + "');").join('');
                        const tag = '<script data-zs-extra-px>if(window.fbq){' + inits + '}</script>';
                        after = after.replace('</head>', tag + '</head>');
                    }
                    if (after !== before) {
                        buf = Buffer.from(after, 'utf8');
                        res.removeHeader('Content-Length');
                        res.removeHeader('ETag');
                        res.setHeader('Cache-Control', 'no-cache');
                    }
                }
                return origEnd(buf, done);
            } catch (e) {
                try { return origEnd(Buffer.concat(chunks), done); } catch { return origEnd(); }
            }
        };
    } catch { /* fail-open */ }
    return next();
}

module.exports = { gestorCheckout };
