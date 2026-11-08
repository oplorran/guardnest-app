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

// Copy curta de propósito: no celular a tarja tomava 3 linhas (~75px) e comia
// a primeira tela, onde precisam caber a manchete e o botão de compra. Ficou
// só "Spam", que é a pasta que mais esconde o e-mail de acesso; "Promoções"
// saiu para ganhar uma linha.
const COPY = {
    pt: 'Não feche esta página! Seu acesso foi enviado por e-mail — confira o <b>Spam</b>.',
    en: "Don't close this page! Your access was emailed — check <b>Spam</b> too.",
    es: '¡No cierres esta página! Tu acceso fue enviado por correo — revisa el <b>Spam</b>.',
    fr: 'Ne fermez pas cette page ! Votre accès a été envoyé par e-mail — vérifiez les <b>Spams</b>.',
    it: 'Non chiudere questa pagina! Il tuo accesso è arrivato per e-mail — controlla lo <b>Spam</b>.',
    de: 'Seite nicht schließen! Ihr Zugang kam per E-Mail — prüfen Sie den <b>Spam</b>.',
};

function langFromPath(pathname) {
    for (const seg of String(pathname || '').toLowerCase().split('/')) {
        const s = seg.replace(/-iso$/, '');
        if (s && LANG_BY_TOKEN[s]) return LANG_BY_TOKEN[s];
    }
    return null;
}

// Domínio próprio serve o funil na raiz (/upsell/up1/), sem idioma no caminho:
// o idioma sai da pasta mapeada em DIRECT_FUNNEL_DOMAINS (ex.: insta-stalker/pt-iso).
function langFromHost(host) {
    const h = String(host || '').toLowerCase().split(':')[0].replace(/^www\./, '');
    if (!h) return null;
    for (const pair of String(process.env.DIRECT_FUNNEL_DOMAINS || '').split(',')) {
        const [k, dir] = pair.split('=').map((s) => (s || '').trim().toLowerCase());
        if (k && dir && k.replace(/^www\./, '') === h) return langFromPath(dir);
    }
    return null;
}

function detectLang(pathname, host) {
    return langFromPath(pathname) || langFromHost(host) || 'en';
}

/**
 * Enxugamento vertical para celular.
 *
 * Medido com Chrome em 390x844 (iPhone) na página no ar: o botão de compra
 * terminava em 869-989px no up1 e 977-1077px no up2, ou seja FORA da primeira
 * tela — e quase 100% do acesso é celular. Os degraus up3..up7 já cabem
 * (575-711px) e o funil de crédito também (515-589px), então estas regras
 * mexem no que sobra de espaço morto, sem tocar em nenhum texto de oferta.
 *
 * Aqui e não nos 126 index.html porque é um só lugar, é reversível na hora e
 * CSS não tem como quebrar o cloaking de preço.
 *
 * Kill switch próprio: UPSELL_COMPACT=0.
 */
function compactCss() {
    return `<style id="zsp-compact">
/* Padrao de DOIS BOTOES, copiado do funil de credito (cu1..cu7), onde o "nao"
   e um botao de bloco vermelho em vez de um link discreto. Valores iguais aos
   de la, para os tres funis ficarem no mesmo padrao.
   ATENCAO: no modo sem preco o cloaking reescreve o href da recusa para o
   mesmo link de compra - quem clica no vermelho tambem e cobrado. Isso ja era
   verdade quando a recusa era um link; o botao apenas deixa mais visivel. */
/* Botao de compra na mesma geometria do credito: 16px, padding 17/18, radius 12.
   Sai o pulsar, a borda tracejada e o brilho - a cor de cada funil fica. */
.btn-mega,.btn-mega.btn-pulse{
  display:block!important;width:100%!important;box-sizing:border-box!important;
  text-align:center!important;text-decoration:none!important;cursor:pointer!important;
  font-size:16px!important;font-weight:700!important;padding:17px 18px!important;
  border-radius:12px!important;border:0!important;outline:0!important;
  box-shadow:none!important;animation:none!important;transform:none!important;
  transition:opacity .15s ease}
.btn-mega:active{opacity:.9!important}
.decline-link{
  display:block!important;width:100%!important;box-sizing:border-box!important;
  text-align:center!important;cursor:pointer!important;text-decoration:none!important;
  background:#dc2626!important;color:#fff!important;font-size:15px!important;
  font-weight:600!important;padding:16px 18px!important;border-radius:12px!important;
  border:0!important;margin-top:12px!important;transition:opacity .15s ease}
.decline-link:hover{opacity:.92!important;text-decoration:none!important}
.decline-link:active{opacity:.88!important}
@media(max-width:480px){
  /* Emojis-selo em circulo: 88px de altura + 32 de margem antes da manchete.
     Fora - na primeira tela do celular so precisa caber manchete e botao. */
  .hero-icon,.whatsapp-icon,.confetti-icon,.success-icon{display:none!important}
  /* Respiro entre secoes: era 24-32px em cada emenda */
  .hero,.hero-section,.success-header,.product-intro,.intro-section{margin-bottom:14px!important}
  /* Cartao de descricao do up2: a moldura custava ~50px so de respiro, e em
     frances/alemao (palavra comprida) era o que jogava o botao fora da tela */
  .intro-card{padding-top:8px!important;padding-bottom:8px!important}
  .congratulations{font-size:15px!important;line-height:1.35!important}
  /* Titulos longos: 28px estourava para 3 linhas no up2 */
  .product-name{font-size:18px!important;line-height:1.25!important;margin-bottom:6px!important}
  .product-description{font-size:14px!important;line-height:1.4!important}
  .intro-card{padding-left:14px!important;padding-right:14px!important}
  .headline,.main-title{margin-top:6px!important;margin-bottom:6px!important}
  .subhead,.congratulations,.product-description{margin-bottom:10px!important}
  /* Paragrafo dentro do cartao de compra: repetia a submanchete, 120px */
  .final-cta-subtitle{display:none!important}
  .final-cta-title,.cta-title{margin-bottom:8px!important}
}
</style>`;
}

function compactOn() {
    return String(process.env.UPSELL_COMPACT ?? '1').trim().toLowerCase() !== '0';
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
/* Empurrao base, valendo desde o 1o pixel pintado (o JS abaixo refina com a
   altura real da tarja). Sem isto, existe uma janela em que a tarja cobre a
   manchete antes do script rodar. */
body{padding-top:42px}
@media(max-width:480px){body{padding-top:50px}}
#zsp-inbox-spacer{display:none}
@keyframes zspInbox{0%,100%{filter:brightness(1)}50%{filter:brightness(1.18)}}
@media(max-width:480px){#zsp-inbox-bar{font-size:12px;padding:7px 12px}#zsp-inbox-spacer{height:34px}}
</style>
<div id="zsp-inbox-bar" role="alert"><span class="zsp-ic">⚠️</span>${msg}</div>
<div id="zsp-inbox-spacer"></div>
<script>
/* O espacador era fixo (52px no celular) e a tarja, com o texto quebrando em
   3 linhas, passava de 70px. A diferenca ficava COBRINDO o topo do conteudo:
   a manchete aparecia cortada ao meio. Agora o espacador copia a altura real
   da tarja, em qualquer idioma e qualquer largura de tela. */
(function () {
    /* O espacador nao servia para nada: a injecao acontece antes do </body>,
       logo ele nascia no FIM da pagina. A tarja e position:fixed no topo e o
       conteudo comecava em y=0, atras dela - a manchete aparecia cortada.
       O empurrao tem que vir de padding no proprio body, que funciona
       independente de onde este bloco foi injetado. */
    function ajusta() {
        var b = document.getElementById('zsp-inbox-bar');
        if (!b || !document.body) return;
        var h = b.offsetHeight || 0;
        if (h > 0) document.body.style.paddingTop = h + 'px';
        var s = document.getElementById('zsp-inbox-spacer');
        if (s) s.style.display = 'none';   /* sobra do modelo antigo */
    }
    ajusta();
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', ajusta);
    window.addEventListener('load', ajusta);
    window.addEventListener('resize', ajusta);
    window.addEventListener('orientationchange', function () { setTimeout(ajusta, 150); });
    /* A fonte da pagina troca depois do load e a tarja muda de altura: sem
       isto, o empurrao fica calculado na fonte errada. */
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(ajusta).catch(function () { });
    if (window.ResizeObserver) {
        try { new ResizeObserver(ajusta).observe(b); } catch (e) { }
    }
    setTimeout(ajusta, 400); setTimeout(ajusta, 1500);
})();
</script>`;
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

/** Upsells de CRÉDITO (console) ficam fora: quem compra crédito já está no
 *  console (a faixa "acesso enviado por e-mail" não se aplica) e a recusa ali é
 *  um link discreto que recusa de verdade (Paggins), sem o botão vermelho.
 *  originalUrl porque os mounts (/credits-<lang>) tiram o prefixo do req.path. */
function isCreditUpsell(req) {
    const u = String(req.originalUrl || req.path || '').split('?')[0];
    return /\/credits(-[a-z]{2})?\/upsell\//i.test(u);
}

function upsellInboxBar(req, res, next) {
    if (!enabled() || !isUpsellPage(req) || isCreditUpsell(req)) return next();
    // Capturado JÁ AQUI: os mounts (app.use('/pt', static...)) removem o prefixo
    // de req.url durante o atendimento, então em res.end o idioma já sumiu.
    const lang = detectLang(String(req.originalUrl || req.path).split('?')[0], req.hostname);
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
                    // Upsells v3 ("Continue →", CTA acima da dobra): SEM tarja — ela
                    // comia ~50px da primeira tela e fazia a página parecer venda.
                    // A tarja segue no thankyou (que não é v3), onde faz sentido.
                    const v3 = html.includes('data-zs-upsell="v3"');
                    if (!v3 && html.includes('</body>') && !html.includes('id="zsp-inbox-bar"')) {
                        // Páginas geradas pelo build_upsells.py (data-zs-upsell="v2") já têm
                        // layout próprio e recusa discreta: recebem só a faixa, sem o
                        // enxugamento que força o botão vermelho e a geometria do CTA.
                        const v2 = html.includes('data-zs-upsell="v2"');
                        const extra = (compactOn() && !v2 ? compactCss() : '') + barHtml(lang);
                        html = html.replace('</body>', extra + '</body>');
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
