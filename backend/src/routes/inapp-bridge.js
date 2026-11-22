'use strict';

/**
 * In-App Browser Bridge (/go) — tira o comprador do WebView do Instagram/
 * Facebook e abre o CHECKOUT no navegador padrão (Safari/Chrome).
 *
 * O funil (landing/quiz/chat/CTA) carrega normalmente no in-app browser.
 * O escape acontece SÓ no momento do "Buy Now" — quando o comprador já está
 * comprometido e o diálogo iOS ("This web page is trying to open an app
 * outside of Instagram") faz sentido (abertura de checkout seguro).
 *
 * Uso:
 *   /go?to=https://paggins.com/checkout/ID?params
 *   /go?fbclid=X&utm_source=FB  (sem "to" → redireciona pra raiz + params)
 *
 * MATRIZ (2026):
 *  - Instagram/Threads iOS: <meta refresh> → instagram://extbrowser/?url=…
 *  - Android (qualquer in-app): intent:// (navegador padrão)
 *  - Facebook/Messenger iOS: x-safari-https://
 *  - Navegador normal: 302 direto, zero fricção
 */

// Domínios seguros: só redireciona pra esses (anti open-redirect).
const SAFE_HOSTS = /^(?:[\w-]+\.)?(paggins\.com|kidshield\.online|guardnest\.online|oakandtruth\.com|tryfidelo\.(?:com|pro)|go\.zappdetect\.com)$/i;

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

const STRIP_PARAMS = ['cb', 'cloak_bypass'];

function cleanQs(raw) {
    if (!raw) return '';
    const cleaned = raw.split('&').filter(p => {
        const k = p.split('=')[0];
        return !STRIP_PARAMS.includes(k);
    }).join('&');
    return cleaned;
}

// Se ?to=URL → usa como destino (validado contra SAFE_HOSTS).
// Senão → raiz do funil no mesmo host + params.
function destUrl(req) {
    const to = req.query && req.query.to;
    if (to) {
        try {
            const u = new URL(to);
            if (SAFE_HOSTS.test(u.hostname)) return to;
        } catch (_) {}
    }
    const host = String(req.hostname || '').toLowerCase().replace(/^www\./, '');
    const rawIdx = req.originalUrl.indexOf('?');
    const raw = rawIdx >= 0 ? req.originalUrl.slice(rawIdx + 1) : '';
    const cleaned = cleanQs(raw);
    return 'https://' + host + '/' + (cleaned ? '?' + cleaned : '');
}

function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function bridgeHtml(dest, isCheckout) {
    const encDest = encodeURIComponent(dest);
    const u = (function () { try { return new URL(dest); } catch (_) { return null; } })();
    const intentUrl = u
        ? 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;S.browser_fallback_url=' + encDest + ';end'
        : dest;
    const igScheme = 'instagram://extbrowser/?url=' + encDest;
    const safariScheme = 'x-safari-' + dest;
    const jDest = JSON.stringify(dest);
    const jIntent = JSON.stringify(intentUrl);
    const jSafari = JSON.stringify(safariScheme);
    const jIg = JSON.stringify(igScheme);

    const title = isCheckout ? 'Opening Secure Checkout…' : 'Opening your report…';
    const subtitle = isCheckout
        ? 'Your payment page is opening in your browser for additional security. Tap continue if it doesn\'t open automatically.'
        : 'For security, your report opens in your browser. Tap continue if it doesn\'t open automatically.';

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escHtml(title)}</title>
<script>
(function(){
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/i.test(ua);
  var android = /Android/i.test(ua);
  var instagram = /Instagram/i.test(ua);
  var threads = /Threads|Barcelona/i.test(ua);
  var inapp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger|Threads|Barcelona/i.test(ua);
  var DEST = ${jDest}, INTENT = ${jIntent}, SAFARI = ${jSafari}, IG = ${jIg};
  if (!inapp) { location.replace(DEST); return; }
  if (android) { try { location.replace(INTENT); } catch(e){} return; }
  if (ios && !instagram && !threads) { try { location.replace(SAFARI); } catch(e){} return; }
})();
</script>
<!--IG_META-->
</head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#0f1115;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;">
<div style="max-width:320px;padding:28px 22px;">
  <div style="margin:0 auto 18px;">
    <svg width="46" height="46" viewBox="0 0 46 46" fill="none">
      <circle cx="23" cy="23" r="21" stroke="rgba(255,255,255,.15)" stroke-width="3"/>
      <path d="M12 23 L20 31 L34 17" stroke="#4ADE80" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    </svg>
  </div>
  <h1 style="font-size:19px;font-weight:800;margin:0 0 8px;">${escHtml(title)}</h1>
  <p style="font-size:14px;color:#9aa3ad;margin:0 0 22px;line-height:1.5;">${escHtml(subtitle)}</p>
  <a id="go" href="${escHtml(dest)}" style="display:inline-block;background:linear-gradient(135deg,#4ADE80,#22C55E);color:#fff;text-decoration:none;font-size:16px;font-weight:800;padding:15px 30px;border-radius:12px;box-shadow:0 4px 14px rgba(74,222,128,.35);">Continue →</a>
  <p style="font-size:11px;color:#555;margin:14px 0 0;">🔒 256-bit SSL encrypted</p>
  <p id="retry-msg" style="display:none;font-size:13px;color:#f59e0b;margin:16px 0 0;line-height:1.5;">Tap <b>"Open"</b> on the popup to proceed securely to checkout.</p>
</div>
<script>
(function(){
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/i.test(ua);
  var android = /Android/i.test(ua);
  var instagram = /Instagram/i.test(ua);
  var threads = /Threads|Barcelona/i.test(ua);
  var DEST = ${jDest}, INTENT = ${jIntent}, SAFARI = ${jSafari}, IG = ${jIg};

  // Tracking: registra visualização da bridge e se completou o escape.
  try { navigator.sendBeacon && navigator.sendBeacon('/api/t/ping?e=bridge_view&os=' + (ios?'ios':'android') + '&app=' + (instagram?'ig':threads?'th':'fb')); } catch(e){}

  // Se o diálogo do iOS foi cancelado e a pessoa volta à bridge, mostra
  // a mensagem de retry (aparece após 2s — tempo do meta refresh + dialog).
  setTimeout(function(){
    var rm = document.getElementById('retry-msg');
    if (rm) rm.style.display = '';
    // Tracking: bridge ainda visível = provavelmente cancelou o diálogo
    try { navigator.sendBeacon && navigator.sendBeacon('/api/t/ping?e=bridge_still&os=' + (ios?'ios':'android')); } catch(e){}
  }, 2500);

  var btn = document.getElementById('go');
  btn.addEventListener('click', function(ev){
    ev.preventDefault();
    try { navigator.sendBeacon && navigator.sendBeacon('/api/t/ping?e=bridge_tap'); } catch(e){}
    try {
      if (android) { location.href = INTENT; return; }
      if (ios && (instagram || threads)) { window.open(SAFARI, '_blank'); location.href = IG; return; }
      if (ios) { window.open(SAFARI, '_blank'); return; }
      location.href = DEST;
    } catch(e) { location.href = DEST; }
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
        const isCheckout = dest.includes('paggins.com') || dest.includes('checkout');

        if (!info.inapp) return res.redirect(302, dest);

        let html = bridgeHtml(dest, isCheckout);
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
