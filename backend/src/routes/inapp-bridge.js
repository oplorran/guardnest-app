'use strict';

/**
 * In-App Browser Bridge (/go) — tira o comprador do navegador embutido do
 * Instagram/Facebook e abre o funil no navegador PADRÃO do aparelho (Safari/
 * Chrome). No navegador externo o cookie de sessão do Paggins sobrevive, então
 * o checkout e os upsells de 1 clique voltam a funcionar (o WebView do iOS, com
 * ITP, é que quebrava a sessão cross-domain).
 *
 * MATRIZ (testada em dispositivos reais, 2026):
 *  - Instagram/Threads iOS: <meta refresh> p/ instagram://extbrowser/?url=…
 *    (declarativo, SEM gesto; navegação por JS é descartada em silêncio).
 *  - Android (qualquer in-app): intent://HOST/PATH#Intent;scheme=https;
 *    S.browser_fallback_url=…;end  (abre o navegador padrão; não fixa Chrome).
 *  - Facebook/Messenger iOS: x-safari-https:// (precisa de gesto → botão).
 *  - Navegador normal (não in-app): 302 direto pro funil, sem fricção.
 *  - Fallback universal: botão "Continue" que re-dispara o escape no gesto.
 *
 * Tracking: a bridge NÃO dispara pixel/CAPI (seria no contexto errado, o
 * WebView). Ela só repassa TODOS os parâmetros (fbclid, utm_*, sck, etc.) pro
 * funil, que dispara o PageView/ViewContent já no navegador externo.
 */

function detect(ua) {
    ua = String(ua || '');
    return {
        ios: /iPhone|iPad|iPod/i.test(ua),
        android: /Android/i.test(ua),
        instagram: /Instagram/i.test(ua),
        threads: /Threads|Barcelona/i.test(ua),
        facebook: /FBAN|FBAV|FB_IAB|FBIOS|Messenger/i.test(ua),
        inapp: /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Threads|Barcelona/i.test(ua),
    };
}

// Params internos que NÃO devem vazar pro destino (bypass de cloaker, etc.).
const STRIP_PARAMS = ['cb', 'cloak_bypass'];

// Monta a URL de destino: raiz do funil no mesmo host + TODOS os params
// (exceto tokens internos de bypass).
function destUrl(req) {
    const host = String(req.hostname || '').toLowerCase().replace(/^www\./, '');
    const raw = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    if (!raw) return 'https://' + host + '/';
    const cleaned = raw.split('&').filter(p => {
        const k = p.split('=')[0];
        return !STRIP_PARAMS.includes(k);
    }).join('&');
    return 'https://' + host + '/' + (cleaned ? '?' + cleaned : '');
}

function escHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function bridgeHtml(dest) {
    const encDest = encodeURIComponent(dest);
    const u = (function () { try { return new URL(dest); } catch (e) { return null; } })();
    const intentUrl = u
        ? 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;S.browser_fallback_url=' + encDest + ';end'
        : dest;
    const igScheme = 'instagram://extbrowser/?url=' + encDest;
    const safariScheme = 'x-safari-' + dest; // x-safari-https://...
    const jDest = JSON.stringify(dest);
    const jIntent = JSON.stringify(intentUrl);
    const jSafari = JSON.stringify(safariScheme);
    const jIg = JSON.stringify(igScheme);

    // A meta refresh só é emitida para Instagram/Threads iOS (único caso em que
    // o escape declarativo funciona sem gesto). Nos demais, o JS/gesto resolve.
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Opening your report…</title>
<script>
(function(){
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/i.test(ua);
  var android = /Android/i.test(ua);
  var instagram = /Instagram/i.test(ua);
  var threads = /Threads|Barcelona/i.test(ua);
  var inapp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Threads|Barcelona/i.test(ua);
  var DEST = ${jDest}, INTENT = ${jIntent}, SAFARI = ${jSafari}, IG = ${jIg};

  // Navegador normal (não in-app): segue direto pro funil, sem fricção.
  if (!inapp) { location.replace(DEST); return; }

  // iOS Instagram/Threads: o escape é a meta refresh no <head> (emitida abaixo).
  // Aqui só tratamos Android e os demais in-app via JS declarativo-equivalente.
  if (android) {
    // Android: intent:// abre o navegador padrão (com fallback embutido).
    try { location.replace(INTENT); } catch (e) {}
    return;
  }
  if (ios && !instagram && !threads) {
    // Facebook/Messenger/outros iOS: x-safari funciona (muitas vezes sem gesto).
    try { location.replace(SAFARI); } catch (e) {}
    return;
  }
  // iOS Instagram/Threads: a meta refresh já disparou; nada a fazer por JS.
})();
</script>
${'<!--IG_META-->'}
</head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#0f1115;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;">
<div style="max-width:320px;padding:28px 22px;">
  <div style="width:46px;height:46px;margin:0 auto 18px;border:3px solid rgba(255,255,255,.2);border-top-color:#E8475F;border-radius:50%;animation:s 1s linear infinite"></div>
  <h1 style="font-size:19px;font-weight:800;margin:0 0 8px;">Preparing your report…</h1>
  <p style="font-size:14px;color:#9aa3ad;margin:0 0 20px;line-height:1.5;">For security, your report opens in your browser. Tap continue if it doesn't open automatically.</p>
  <a id="go" href="${dest}" style="display:inline-block;background:linear-gradient(135deg,#E8475F,#d6366b);color:#fff;text-decoration:none;font-size:16px;font-weight:800;padding:15px 30px;border-radius:12px;">Continue →</a>
</div>
<style>@keyframes s{to{transform:rotate(360deg)}}</style>
<script>
(function(){
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/i.test(ua);
  var android = /Android/i.test(ua);
  var instagram = /Instagram/i.test(ua);
  var threads = /Threads|Barcelona/i.test(ua);
  var DEST = ${jDest}, INTENT = ${jIntent}, SAFARI = ${jSafari}, IG = ${jIg};
  var btn = document.getElementById('go');
  // O botão (gesto do usuário) re-dispara o escape — necessário quando o auto
  // falha (iOS exige gesto para window.open; Instagram exige o IG scheme).
  btn.addEventListener('click', function(ev){
    ev.preventDefault();
    try {
      if (android) { location.href = INTENT; return; }
      if (ios && (instagram || threads)) { window.open(SAFARI, '_blank'); location.href = IG; return; }
      if (ios) { window.open(SAFARI, '_blank'); return; }
      location.href = DEST;
    } catch (e) { location.href = DEST; }
  });
})();
</script>
</body>
</html>`;
}

function handler(req, res) {
    try {
        const ua = req.headers['user-agent'] || '';
        const info = detect(ua);
        const dest = destUrl(req);

        // Navegador normal: 302 server-side (mais rápido, zero flash).
        if (!info.inapp) {
            return res.redirect(302, dest);
        }

        let html = bridgeHtml(dest);
        // Meta refresh SÓ para Instagram/Threads iOS (escape declarativo sem gesto).
        if (info.ios && (info.instagram || info.threads)) {
            const ig = 'instagram://extbrowser/?url=' + encodeURIComponent(dest);
            html = html.replace('<!--IG_META-->',
                '<meta http-equiv="refresh" content="0;url=' + escHtml(ig) + '">');
        }
        res.set('Cache-Control', 'no-store');
        return res.type('html').send(html);
    } catch (e) {
        try { return res.redirect(302, destUrl(req)); } catch (_) { return res.status(500).end(); }
    }
}

module.exports = { handler, detect, destUrl };
