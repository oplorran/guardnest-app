'use strict';

/**
 * upsell-inbox-bar
 * ================
 *
 * Injeta uma TARJA VERMELHA fixa no topo de TODAS as páginas de upsell de
 * TODOS os funis (Whats Spy/perfectpay, Insta, Credits, Snap, Tinder), em um
 * único ponto — sem editar os 159 index.html.
 *
 * Objetivo: elevar a abertura do e-mail de entrega. O comprador acabou de
 * pagar; a tarja pede pra não fechar a página e conferir a caixa de entrada
 * (inclusive Promoções e Spam), onde o acesso chega.
 *
 * Como: buffer da resposta e injeção antes de </body>. Registrar DEPOIS do
 * compression() — assim capturamos o HTML sem compressão e o compression
 * comprime o resultado já com a tarja.
 *
 * Seguro por construção:
 *  - só age em GET de páginas HTML cujo path contém "/upsell/" (assets .css/.js
 *    /.png têm extensão e são ignorados — nada de bufferizar binário à toa);
 *  - só injeta se o Content-Type for text/html e houver </body>;
 *  - remove Content-Length (o corpo muda de tamanho);
 *  - qualquer exceção cai no comportamento original (fail-open);
 *  - kill switch: UPSELL_INBOX_BAR=0 desliga na hora.
 */

const LANG_BY_TOKEN = {
    ingles: 'en', en: 'en', 'insta-en': 'en', 'credits-en': 'en', 'snap-en': 'en', 'tinder-en': 'en', 'mtz-en': 'en', 'report-en': 'en',
    portugues: 'pt', pt: 'pt', 'insta-pt': 'pt', 'credits-pt': 'pt',
    espanhol: 'es', es: 'es', 'insta-es': 'es', 'credits-es': 'es', 'mtz-es': 'es',
    frances: 'fr', fr: 'fr', 'insta-fr': 'fr', 'credits-fr': 'fr',
    italiano: 'it', it: 'it', 'insta-it': 'it', 'credits-it': 'it',
    alemao: 'de', de: 'de', 'insta-de': 'de', 'credits-de': 'de',
};

const COPY = {
    pt: 'Não feche esta página! O acesso do seu produto foi enviado por e-mail. Confira sua caixa de entrada — inclusive as abas <b>Promoções</b> e <b>Spam</b>.',
    en: 'Do not close this page! Your product access was sent to your email. Check your inbox — including the <b>Promotions</b> and <b>Spam</b> folders.',
    es: '¡No cierres esta página! El acceso a tu producto fue enviado por correo. Revisa tu bandeja de entrada — incluidas las carpetas <b>Promociones</b> y <b>Spam</b>.',
    fr: 'Ne ferme pas cette page ! L\'accès à ton produit a été envoyé par e-mail. Vérifie ta boîte de réception — y compris les dossiers <b>Promotions</b> et <b>Spam</b>.',
    it: 'Non chiudere questa pagina! L\'accesso al tuo prodotto è stato inviato via e-mail. Controlla la tua casella — comprese le cartelle <b>Promozioni</b> e <b>Spam</b>.',
    de: 'Schließe diese Seite nicht! Der Zugang zu deinem Produkt wurde per E-Mail gesendet. Prüfe dein Postfach — auch die Ordner <b>Werbung</b> und <b>Spam</b>.',
};

function detectLang(pathname) {
    for (const seg of String(pathname || '').toLowerCase().split('/')) {
        if (seg && LANG_BY_TOKEN[seg]) return LANG_BY_TOKEN[seg];
    }
    return 'en';
}

function barHtml(lang) {
    const msg = COPY[lang] || COPY.en;
    // Estilos inline + id único (dedupe). z-index máximo pra aparecer inclusive
    // por cima do overlay de loading das páginas. spacer empurra o conteúdo pra
    // baixo pra tarja não cobrir o topo permanentemente.
    return `<style>
#zsp-inbox-bar{position:fixed;top:0;left:0;right:0;z-index:2147483647;background:linear-gradient(90deg,#c81e33,#e23b52,#c81e33);color:#fff;font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:13px;line-height:1.35;font-weight:600;text-align:center;padding:9px 40px 9px 14px;box-shadow:0 2px 14px rgba(0,0,0,.35);animation:zspInbox 1.6s ease-in-out infinite}
#zsp-inbox-bar b{font-weight:800;text-decoration:underline}
#zsp-inbox-bar .zsp-ic{font-size:15px;margin-right:5px}
#zsp-inbox-spacer{height:40px}
@keyframes zspInbox{0%,100%{filter:brightness(1)}50%{filter:brightness(1.18)}}
@media(max-width:480px){#zsp-inbox-bar{font-size:12px;padding:8px 12px}#zsp-inbox-spacer{height:52px}}
</style>
<div id="zsp-inbox-bar" role="alert"><span class="zsp-ic">⚠️</span>${msg}</div>
<div id="zsp-inbox-spacer"></div>`;
}

function enabled() {
    return String(process.env.UPSELL_INBOX_BAR ?? '1').trim().toLowerCase() !== '0';
}

/** É uma requisição de PÁGINA de upsell (não um asset com extensão)? */
function isUpsellPage(req) {
    if (req.method !== 'GET') return false;
    const p = req.path || '';
    if (!p.includes('/upsell/')) return false;
    const last = p.split('/').pop();
    return p.endsWith('/') || p.endsWith('.html') || !last.includes('.');
}

function upsellInboxBar(req, res, next) {
    if (!enabled() || !isUpsellPage(req)) return next();
    // Capturado JÁ AQUI: os mounts (app.use('/pt', static...)) removem o prefixo
    // de req.url durante o atendimento, então em res.end o idioma já sumiu.
    const lang = detectLang(String(req.originalUrl || req.path).split('?')[0]);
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
                let buf = Buffer.concat(chunks);
                if (ct.includes('text/html')) {
                    let html = buf.toString('utf8');
                    if (html.includes('</body>') && !html.includes('zsp-inbox-bar')) {
                        html = html.replace('</body>', barHtml(lang) + '</body>');
                        buf = Buffer.from(html, 'utf8');
                        res.removeHeader('Content-Length'); // corpo mudou de tamanho
                    }
                }
                return origEnd(buf, typeof encoding === 'function' ? undefined : encoding,
                    typeof encoding === 'function' ? encoding : cb);
            } catch (e) {
                // Falha na injeção: emite o que tiver, sem quebrar a página.
                try { res.write = origWrite; res.end = origEnd; return origEnd(Buffer.concat(chunks)); }
                catch { return origEnd(); }
            }
        };
    } catch { /* fail-open: segue sem tarja */ }
    return next();
}

module.exports = { upsellInboxBar };
