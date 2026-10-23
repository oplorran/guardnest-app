'use strict';

/**
 * Injeta a tag da trilha da barricada em cada funil.
 * A chave segue o caminho da página, então WhatsApp, Instagram e os demais
 * entram em trilhas separadas. Kill switch: TRILHA_INJECT=0.
 */

const DEFAULT_BASE = 'https://barricadacupula.online';

const RULES = [
    ['/whatsapp/pt', 'px_9j0EDFebEEqMGgbfOycB736O'],
    ['/portugues', 'px_9j0EDFebEEqMGgbfOycB736O'],
    ['/pt', 'px_9j0EDFebEEqMGgbfOycB736O'],
    ['/whatsapp/en', 'px_FymUsjtPZq-cOIrHZsZvSWYt'],
    ['/whatsapp/u', 'px_FymUsjtPZq-cOIrHZsZvSWYt'],
    ['/ingles', 'px_FymUsjtPZq-cOIrHZsZvSWYt'],
    ['/en', 'px_FymUsjtPZq-cOIrHZsZvSWYt'],
    ['/whatsapp/es', 'px_r95Q_Th_lqKkk8lgrnp78xte'],
    ['/whatsapp/ue', 'px_r95Q_Th_lqKkk8lgrnp78xte'],
    ['/espanhol', 'px_r95Q_Th_lqKkk8lgrnp78xte'],
    ['/es', 'px_r95Q_Th_lqKkk8lgrnp78xte'],
    ['/whatsapp/fr', 'px_3PyyI-wjEk3myN_12y6WDYN3'],
    ['/frances', 'px_3PyyI-wjEk3myN_12y6WDYN3'],
    ['/fr', 'px_3PyyI-wjEk3myN_12y6WDYN3'],
    ['/whatsapp/de', 'px_X2__a_JbhFR_n5nQNr3QOts0'],
    ['/alemao', 'px_X2__a_JbhFR_n5nQNr3QOts0'],
    ['/de', 'px_X2__a_JbhFR_n5nQNr3QOts0'],
    ['/whatsapp/it', 'px_1BU8glbjI11_VYwR-ErDE-7O'],
    ['/italiano', 'px_1BU8glbjI11_VYwR-ErDE-7O'],
    ['/it', 'px_1BU8glbjI11_VYwR-ErDE-7O'],
    ['/instagram/pt', 'px_Trf8Hu-cOBoSguLz5I9NOyUB'],
    ['/insta-pt', 'px_Trf8Hu-cOBoSguLz5I9NOyUB'],
    ['/instagram/en', 'px_y1aD31o3VasaLxcAaH7RgtYJ'],
    ['/instagram/us', 'px_y1aD31o3VasaLxcAaH7RgtYJ'],
    ['/instagram/u', 'px_y1aD31o3VasaLxcAaH7RgtYJ'],
    ['/insta-en', 'px_y1aD31o3VasaLxcAaH7RgtYJ'],
    ['/instagram/es', 'px_8f3aZhcq_Zs4w6dAYdQkrFUP'],
    ['/instagram/ue', 'px_8f3aZhcq_Zs4w6dAYdQkrFUP'],
    ['/insta-es', 'px_8f3aZhcq_Zs4w6dAYdQkrFUP'],
    ['/instagram/fr', 'px_lqwzzZlnqhzYuG7gl-mYZSdy'],
    ['/insta-fr', 'px_lqwzzZlnqhzYuG7gl-mYZSdy'],
    ['/instagram/de', 'px_E7aPoYBdiBfx175GPuuhKwgO'],
    ['/insta-de', 'px_E7aPoYBdiBfx175GPuuhKwgO'],
    ['/instagram/it', 'px_LmI79OJ8XYbKzGPJPh9Z-oGg'],
    ['/insta-it', 'px_LmI79OJ8XYbKzGPJPh9Z-oGg'],
    ['/fidelo', 'px_-hYwddRwAkU6j6LySES_yU_W'],
    ['/mtz-en', 'px_4rk-4yKfnv0-Fd9qTpnndmPv'],
    ['/mtz-es', 'px_eDV7cmTfYYCegu2ESAp10FEx'],
    ['/tinder-en', 'px_4VDaSJ1acUwL2MbD_6SPbQ-_'],
    ['/snap-en', 'px_N5CoKfrJVBjq1CE61_P688HW']
].sort((a, b) => b[0].length - a[0].length);

function enabled() {
    return process.env.TRILHA_INJECT !== '0' && process.env.TRILHA_INJECT !== 'false';
}

function isPage(req) {
    if (req.method !== 'GET') return false;
    const p = String(req.path || '').toLowerCase();
    if (p === '/api' || p.startsWith('/api/')) return false;
    const last = p.split('/').pop();
    if (last.includes('.') && !last.endsWith('.html') && !last.endsWith('.htm')) return false;
    return true;
}

function chaveFor(path) {
    const value = String(path || '').toLowerCase();
    for (const [prefix, chave] of RULES) {
        if (value === prefix || value.startsWith(prefix + '/')) return chave;
    }
    return '';
}

function tag(chave, req) {
    const host = String(req.hostname || '').toLowerCase();
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    const base = local
        ? 'http://localhost:3000'
        : (process.env.BARRICADA_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
    return `<!-- Registra a trilha e coloca utm_trilha com o id da sessão na URL. -->\n    <script async src="${base}/api/trilha/script" data-chave="${chave}"></script>`;
}

function trilhaInject(req, res, next) {
    const chave = enabled() && isPage(req) ? chaveFor(req.path) : '';
    if (!chave) return next();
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
                    if (html.includes('<head') && !html.includes('/api/trilha/script')) {
                        html = html.replace(/<head[^>]*>/i, (open) => open + '\n    ' + tag(chave, req));
                        buf = Buffer.from(html, 'utf8');
                        res.removeHeader('Content-Length');
                    }
                }
                return origEnd(buf, typeof encoding === 'function' ? undefined : encoding,
                    typeof encoding === 'function' ? encoding : cb);
            } catch (e) {
                try { res.write = origWrite; res.end = origEnd; return origEnd(Buffer.concat(chunks)); }
                catch { return origEnd(); }
            }
        };
    } catch { /* segue sem a tag */ }
    return next();
}

module.exports = { trilhaInject };
