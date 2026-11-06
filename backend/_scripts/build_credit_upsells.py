#!/usr/bin/env python3
"""
Gera as 7 páginas de upsell de crédito (cu1..cu7) do console a partir de um
template único + um dicionário de copy por idioma.

Uso:  python3 backend/_scripts/build_credit_upsells.py en
Saída: backend/public/credits/<lang>/upsell/cuN/index.html

Cada upsell vende um RESULTADO entregue por uma camada que o console já tem
(acelerar, perfis ocultos, recuperação, localização, monitoramento, IA, PDF).
Os links accept/decline do Paggins ficam em PAGGINS_LINKS; sem eles, os botões
avançam pra próxima etapa.
"""
import os
import sys
from string import Template

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public', 'credits')

CHECK = ('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6d28d9" '
         'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
         '<polyline points="20 6 9 17 4 12"/></svg>')

PAGE = Template(r"""<!doctype html>
<html lang="$lang">
<head>
    <script src="https://cdn.utmify.com.br/scripts/utms/latest.js" data-utmify-prevent-xcod-sck data-utmify-prevent-subids async defer></script>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta name="robots" content="noindex, nofollow">
    <title>$title</title>
    <meta name="description" content="$metadesc">
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>$icon</text></svg>">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
    <style>
    :root{--bg:#fff;--ink:#0e1116;--text:#374151;--muted:#6b7280;--faint:#f3f4f6;--line:#e5e7eb;--accent:#6d28d9;--accent-2:#7c3aed;--accent-weak:#f4f0fd;--red:#b91c1c;}
    *{box-sizing:border-box;}
    html,body{max-width:100vw;overflow-x:hidden;}
    body{margin:0;background:var(--bg);color:var(--ink);font-family:'Inter',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-font-smoothing:antialiased;line-height:1.5;}
    .loading-overlay{position:fixed;inset:0;z-index:99999;background:var(--bg);display:flex;align-items:center;justify-content:center;transition:opacity .5s ease;padding:24px;}
    .loading-overlay.fade-out{opacity:0;pointer-events:none;}
    .loading-container{width:100%;max-width:360px;}
    .loading-icon{font-size:30px;text-align:center;margin-bottom:18px;}
    .loading-title{font-size:16px;font-weight:600;text-align:center;margin:0 0 22px;}
    .progress-wrapper{background:var(--faint);border-radius:99px;height:3px;overflow:hidden;margin-bottom:22px;}
    .progress-bar{height:100%;width:0%;background:var(--accent);transition:width .45s ease;}
    .loading-steps{list-style:none;padding:0;margin:0;}
    .loading-step{display:flex;align-items:center;gap:11px;padding:7px 0;font-size:13.5px;color:#c2c5cc;opacity:0;transform:translateY(4px);transition:all .4s ease;}
    .loading-step.active,.loading-step.done{opacity:1;transform:none;}
    .loading-step.active{color:var(--ink);}
    .loading-step.done{color:var(--muted);}
    .loading-step .step-icon{width:18px;height:18px;flex-shrink:0;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;}
    .loading-step .step-icon.pending{border:1.5px solid var(--line);}
    .loading-step.active .step-icon.pending{border-color:var(--accent);}
    .loading-step .step-icon.check{background:var(--accent);color:#fff;border:0;}
    .page.hidden-content{opacity:0;pointer-events:none;}
    .page.reveal-content{animation:fade .5s ease forwards;}
    @keyframes fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
    .timerbar{position:sticky;top:0;z-index:5;background:var(--ink);color:#fff;text-align:center;font-size:12.5px;font-weight:600;padding:9px 12px;}
    .timerbar b{color:#facc15;font-variant-numeric:tabular-nums;}
    .wrap{max-width:440px;margin:0 auto;padding:26px 20px 110px;}
    .center{text-align:center;}
    .greet{display:none;text-align:center;font-size:13px;font-weight:700;color:#15803d;margin:0 0 10px;}
    .badge{display:inline-flex;align-items:center;gap:6px;margin:0 0 12px;font-size:11px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:var(--accent);background:var(--accent-weak);padding:5px 11px;border-radius:99px;}
    .headline{font-size:28px;line-height:1.16;font-weight:900;letter-spacing:-.7px;text-align:center;margin:0 0 14px;}
    .headline .hl{color:var(--accent);}
    .urgency{text-align:center;font-size:13.5px;font-weight:700;color:var(--red);background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:9px 12px;margin:0 0 14px;}
    .subhead{font-size:15.5px;color:var(--text);text-align:center;margin:0 0 20px;}
    .wg{border:1px solid var(--line);border-radius:14px;padding:14px;margin:0 0 20px;background:#fafafa;}
    .wg.dark{background:#0f1115;border-color:#1f2430;color:#e5e7eb;}
    .wg-title{font-size:11.5px;font-weight:800;text-transform:uppercase;letter-spacing:.8px;color:var(--muted);margin:0 0 10px;}
    .wg.dark .wg-title{color:#9ca3af;}
    .wg-row{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13.5px;padding:8px 0;border-bottom:1px dashed var(--line);}
    .wg-row:last-child{border-bottom:0;}
    .wg-row.hi{background:var(--accent-weak);margin:8px -8px 0;padding:10px 8px;border-radius:9px;border:0;}
    .wg-val{font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;}
    .wg-val.bad{color:var(--red);}
    .wg-val.good{color:var(--accent);}
    .wg-bar{height:6px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin:8px 0 2px;}
    .wg-bar i{display:block;height:100%;background:#ef4444;border-radius:99px;}
    .lock{font-size:12px;font-weight:700;color:var(--muted);white-space:nowrap;}
    .blur{filter:blur(5px);-webkit-filter:blur(5px);user-select:none;}
    .bub{background:#1f2430;border-radius:14px 14px 14px 4px;padding:9px 12px;font-size:13px;margin:0 0 8px;display:flex;justify-content:space-between;gap:10px;align-items:center;}
    .bub .tag{font-size:10.5px;font-weight:800;color:#f87171;white-space:nowrap;}
    .map{position:relative;height:150px;border-radius:10px;overflow:hidden;background:#e8eef3;background-image:linear-gradient(#d5dde4 1px,transparent 1px),linear-gradient(90deg,#d5dde4 1px,transparent 1px);background-size:26px 26px;filter:blur(1.2px);}
    .map .road{position:absolute;background:#fff;}
    .pin{position:absolute;width:15px;height:15px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#ef4444;box-shadow:0 0 0 5px rgba(239,68,68,.22);}
    .pin.p2{background:#f59e0b;box-shadow:0 0 0 5px rgba(245,158,11,.22);}
    .map-leg{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;margin-top:10px;}
    .alert{display:flex;gap:10px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:12px;padding:9px 11px;margin:0 0 8px;font-size:18px;box-shadow:0 2px 6px rgba(0,0,0,.04);}
    .alert:last-child{margin-bottom:0;}
    .alert b{display:block;font-size:13px;}
    .alert span{display:block;font-size:11.5px;color:var(--muted);}
    .chat .me{background:var(--accent);color:#fff;border-radius:14px 14px 4px 14px;padding:9px 12px;font-size:13px;margin:0 0 8px auto;max-width:82%;width:fit-content;}
    .chat .ai{background:#fff;border:1px solid var(--line);border-radius:14px 14px 14px 4px;padding:10px 12px;font-size:13px;max-width:92%;}
    .doc{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;position:relative;box-shadow:0 6px 18px rgba(0,0,0,.06);}
    .doc h4{margin:0 0 2px;font-size:13px;letter-spacing:1.5px;}
    .doc .meta{font-size:11px;color:var(--muted);margin-bottom:10px;}
    .doc .ln{display:flex;gap:10px;font-size:12px;padding:6px 0;border-bottom:1px solid #f1f1f1;}
    .doc .ln:last-child{border-bottom:0;}
    .doc .ts{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;}
    .stamp{position:absolute;top:12px;right:10px;border:2px solid #dc2626;color:#dc2626;font-size:9.5px;font-weight:900;letter-spacing:1.5px;padding:2px 6px;border-radius:4px;transform:rotate(8deg);}
    .value{list-style:none;padding:0;margin:0 0 22px;}
    .value li{display:flex;align-items:flex-start;gap:11px;font-size:15px;font-weight:600;padding:9px 0;}
    .value li svg{flex-shrink:0;margin-top:2px;}
    #qbx{display:none;text-align:center;margin:0 0 18px;}
    #qbx .amt{display:block;font-size:34px;font-weight:800;letter-spacing:-1px;}
    #qbx .fine{display:block;font-size:12px;color:var(--muted);margin-top:4px;}
    .btn-mega{display:block;width:100%;text-decoration:none;text-align:center;cursor:pointer;background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff;font-size:17px;font-weight:800;padding:18px;border-radius:13px;border:0;box-shadow:0 10px 26px rgba(109,40,217,.3);animation:pulse 2.2s ease-in-out infinite;}
    .btn-mega:active{transform:scale(.99);}
    @keyframes pulse{0%,100%{box-shadow:0 10px 26px rgba(109,40,217,.3)}50%{box-shadow:0 10px 36px rgba(109,40,217,.5)}}
    .secure{text-align:center;font-size:12.5px;color:var(--muted);margin:10px 0 0;}
    .decline-link{display:block;text-align:center;margin:16px auto 0;font-size:13.5px;color:#9ca3af;text-decoration:underline;text-underline-offset:3px;cursor:pointer;}
    .decline-link:hover{color:var(--muted);}
    .quote{margin:24px 0 0;padding:14px 15px;border-radius:12px;background:#fafafa;border:1px solid var(--line);}
    .quote .stars{color:#f59e0b;font-size:13px;letter-spacing:1px;}
    .quote p{margin:6px 0;font-size:14px;font-style:italic;color:var(--text);}
    .quote .who{font-size:12px;color:var(--muted);font-weight:700;}
    .social{text-align:center;margin:20px 0 0;font-size:13px;color:var(--muted);}
    .social b{color:var(--ink);font-weight:800;}
    .footer{text-align:center;margin-top:28px;}
    .smallprint{font-size:11px;color:#b8bcc4;}
    .sticky{position:fixed;left:0;right:0;bottom:0;z-index:6;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:rgba(255,255,255,.97);box-shadow:0 -6px 18px rgba(0,0,0,.08);transform:translateY(110%);transition:transform .3s ease;}
    .sticky.on{transform:none;}
    .sticky .btn-mega{max-width:440px;margin:0 auto;padding:15px;animation:none;}
    @media (max-width:480px){.headline{font-size:25px;}.wrap{padding-top:20px;}}
    </style>
</head>
<body>
    <div class="loading-overlay" id="loadingOverlay">
        <div class="loading-container">
            <div class="loading-icon">$icon</div>
            <div class="loading-title">$loading_title</div>
            <div class="progress-wrapper"><div class="progress-bar" id="progressBar"></div></div>
            <ul class="loading-steps">
                <li class="loading-step"><span class="step-icon pending"></span><span>$step1</span></li>
                <li class="loading-step"><span class="step-icon pending"></span><span>$step2</span></li>
                <li class="loading-step"><span class="step-icon pending"></span><span>$step3</span></li>
                <li class="loading-step"><span class="step-icon pending"></span><span>$step4</span></li>
                <li class="loading-step"><span class="step-icon pending"></span><span>$step5</span></li>
            </ul>
        </div>
    </div>

    <div class="page" id="mainPage">
        <div class="timerbar">$timer_label <b id="cdown">10:00</b></div>
        <div class="wrap">
            <p class="greet" id="greet"></p>
            <div class="center"><span class="badge">$icon $eyebrow</span></div>
            <h1 class="headline">$headline</h1>
            <p class="urgency">$urgency</p>
            <p class="subhead">$subhead</p>
            $widget
            <ul class="value">
                <li>$check <span>$b1</span></li>
                <li>$check <span>$b2</span></li>
                <li>$check <span>$b3</span></li>
            </ul>
            <div id="qbx"><span class="amt">$price</span><span class="fine">$price_fine</span></div>
            <a href="$accept" class="btn-mega" id="mainCta" role="button">$cta</a>
            <p class="secure">$secure</p>
            <a href="$decline" class="decline-link">$decline_text</a>
            <div class="quote"><div class="stars">&#9733;&#9733;&#9733;&#9733;&#9733;</div><p>&ldquo;$quote&rdquo;</p><div class="who">$quote_who &middot; $verified</div></div>
            <p class="social"><b class="scount">$social_n</b> $social_text</p>
            <footer class="footer"><div class="smallprint">&copy; <span id="year"></span> XAI Monitor &middot; $footer_note</div></footer>
        </div>
    </div>

    <div class="sticky" id="stickyCta"><a href="$accept" class="btn-mega" role="button">$cta</a></div>

    <script src="../polyfills.js?v=8.0"></script>
    <script>document.getElementById('year').textContent = new Date().getFullYear();</script>
    <script src="../upsell-tracking.js?v=3.2"></script>
    <script>
    (function () {
        // Saudação pelo primeiro nome, quando o checkout repassa (name/first_name).
        try {
            var q = new URLSearchParams(location.search);
            var nm = String(q.get('first_name') || q.get('name') || q.get('fn') || '').trim().split(/\s+/)[0];
            if (nm && nm.length < 25 && !/@/.test(nm)) {
                nm = nm.charAt(0).toUpperCase() + nm.slice(1).toLowerCase();
                var g = document.getElementById('greet');
                g.textContent = '\u2713 ' + '$greet_tpl'.replace('{name}', nm);
                g.style.display = 'block';
            }
        } catch (e) {}

        // Contagem regressiva por sessão (urgência; reinicia ao expirar).
        var key = 'cs_cd_' + location.pathname, end = Number(sessionStorage.getItem(key) || 0);
        if (!end || end < Date.now()) { end = Date.now() + 10 * 60 * 1000; sessionStorage.setItem(key, String(end)); }
        var cd = document.getElementById('cdown');
        (function tick() {
            var s = Math.max(0, Math.round((end - Date.now()) / 1000)), m = Math.floor(s / 60), r = s % 60;
            if (cd) cd.textContent = (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
            if (s > 0) setTimeout(tick, 1000);
        })();

        function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

        // Prova social viva.
        var sc = document.querySelector('.scount');
        if (sc) setInterval(function () { sc.textContent = fmt((Number(sc.textContent.replace(/\D/g, '')) || 0) + 1); }, 27000);

        // Posição na fila (Fast-Track): vai andando devagar, sem nunca zerar.
        var qp = document.getElementById('qpos');
        if (qp) setInterval(function () {
            var v = Number(qp.textContent.replace(/\D/g, '')) || 2384;
            if (v > 1900) qp.textContent = '#' + fmt(v - (1 + Math.floor(Math.random() * 3)));
        }, 3500);

        // CTA fixo no rodapé quando o principal sai da tela.
        var main = document.getElementById('mainCta'), sticky = document.getElementById('stickyCta');
        if (main && sticky && 'IntersectionObserver' in window) {
            new IntersectionObserver(function (es) {
                es.forEach(function (e) { sticky.classList.toggle('on', !e.isIntersecting && e.boundingClientRect.top < 0); });
            }).observe(main);
        }

        // Paggins (SDK externo): repassa os parâmetros da URL da VSL para os links
        // de aceitar/recusar (contexto da sessão pós-compra). Idempotente.
        function fwd() {
            var inc; try { inc = new URLSearchParams(location.search); } catch (e) { return; }
            var ls = document.querySelectorAll('a[href*="api.paggins.com/offers/"]');
            for (var i = 0; i < ls.length; i++) {
                try {
                    var u = new URL(ls[i].getAttribute('href'), location.href);
                    inc.forEach(function (v, k) { if (!u.searchParams.has(k)) u.searchParams.append(k, v); });
                    ls[i].setAttribute('href', u.toString());
                } catch (e) {}
            }
        }
        fwd();
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fwd);
        setTimeout(fwd, 1800);

        // Overlay de preparação (~3,5s) antes de revelar a oferta.
        var ov = document.getElementById('loadingOverlay'), mp = document.getElementById('mainPage');
        var pb = document.getElementById('progressBar'), st = document.querySelectorAll('.loading-step');
        if (!ov || !mp) return;
        mp.classList.add('hidden-content');
        var i = 0;
        (function step() {
            if (i > 0 && st[i - 1]) {
                st[i - 1].classList.remove('active'); st[i - 1].classList.add('done');
                var ic = st[i - 1].querySelector('.step-icon');
                if (ic) { ic.classList.remove('pending'); ic.classList.add('check'); ic.textContent = '\u2713'; }
            }
            if (i < st.length) {
                st[i].classList.add('active');
                if (pb) pb.style.width = Math.round((i + 1) / st.length * 100) + '%';
                i++; setTimeout(step, 700);
            } else {
                setTimeout(function () {
                    ov.classList.add('fade-out');
                    mp.classList.remove('hidden-content'); mp.classList.add('reveal-content');
                    setTimeout(function () { ov.style.display = 'none'; }, 500);
                }, 300);
            }
        })();
    })();
    </script>
</body>
</html>
""")

LOCK = '<span class="lock">&#128274; Locked</span>'

# ---------------------------------------------------------------------------
# Copy por idioma. Campos comuns ficam em COMMON[lang]; o resto, por página.
# ---------------------------------------------------------------------------
COMMON = {
    'en': {
        'timer_label': '\U0001F525 Your one-tap offer expires in',
        'secure': '\U0001F512 One tap &middot; same card &middot; 60-day money-back guarantee',
        'price_fine': 'One-time &middot; added to your console',
        'footer_note': 'one-click checkout',
        'step1': 'Payment confirmed',
        'step2': 'Securing one-tap access',
        'greet_tpl': '{name}, your purchase is confirmed',
        'verified': 'verified buyer',
    },
}

PAGES = {
    'en': [
        {  # cu1 — Instant Fast-Track
            'icon': '\u26A1', 'eyebrow': 'Priority Access', 'title': 'Instant Fast-Track',
            'metadesc': 'Skip the queue and see every result now.',
            'loading_title': 'Checking your place in line',
            'step3': 'Measuring queue length', 'step4': 'Reserving a priority slot', 'step5': 'Ready',
            'headline': 'Your report is <span class="hl">#2,384 in line</span>.',
            'urgency': 'Every hour you wait is another hour they can delete the evidence.',
            'subhead': 'Stories vanish in 24 hours. Messages get unsent. Jump the queue and see everything now &mdash; before it disappears.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Queue status</div>'
                '<div class="wg-row"><span>Your position</span><span class="wg-val bad" id="qpos">#2,384</span></div>'
                '<div class="wg-row"><span>Estimated wait</span><span class="wg-val bad">~3h 47m</span></div>'
                '<div class="wg-bar"><i style="width:14%"></i></div>'
                '<div class="wg-row hi"><span><b>With Fast-Track</b></span><span class="wg-val good">&#9889; Instant</span></div>'
                '</div>'),
            'b1': 'See every result in seconds &mdash; not hours',
            'b2': 'Catch deleted messages before they&rsquo;re gone for good',
            'b3': 'Every future search skips the line too',
            'price': '$49', 'cta': 'Yes &mdash; show me everything now',
            'decline_text': 'No thanks, I&rsquo;ll wait hours and risk missing it',
            'quote': 'I paid to skip the wait and ten minutes later I knew everything. Worth every cent.',
            'quote_who': 'Jessica R.',
            'social_n': '1,284', 'social_text': 'people skipped the line today',
        },
        {  # cu2 — Hidden Profiles & Dating Apps
            'icon': '\U0001F575\uFE0F', 'eyebrow': 'Hidden Profile Scan', 'title': 'Hidden Profiles & Dating Apps',
            'metadesc': 'Find the secret accounts and dating profiles they hide.',
            'loading_title': 'Preparing the hidden-profile scan',
            'step3': 'Indexing dating apps', 'step4': 'Loading face-match engine', 'step5': 'Ready',
            'headline': 'If they&rsquo;re hiding a profile, <span class="hl">this is where you&rsquo;ll find it</span>.',
            'urgency': 'The account they&rsquo;d never tell you about is usually the one that matters most.',
            'subhead': 'We run their face and username through dating apps, secret Instagram accounts and messaging platforms &mdash; and show you every profile tied to them.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Scan ready &middot; 14 platforms</div>'
                '<div class="wg-row"><span>Tinder</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Bumble</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Hinge</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Secret Instagram accounts</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Telegram &amp; Snapchat</span>' + LOCK + '</div>'
                '<div class="wg-row hi"><span><b>Face + username match</b></span><span class="wg-val good">Ready</span></div>'
                '</div>'),
            'b1': 'Checks 14 dating apps and hidden-account platforms',
            'b2': 'Reverse face search finds profiles under fake names',
            'b3': 'Completely anonymous &mdash; they&rsquo;ll never know you looked',
            'price': '$65', 'cta': 'Yes &mdash; find their hidden profiles',
            'decline_text': 'No thanks, I&rsquo;d rather not know',
            'quote': 'He swore he deleted Tinder. The scan found it active, with a new photo from last week.',
            'quote_who': 'Amanda K.',
            'social_n': '847', 'social_text': 'hidden profiles uncovered today',
        },
        {  # cu3 — Deleted Chats & Media
            'icon': '\U0001F5D1\uFE0F', 'eyebrow': 'Deleted Data Recovery', 'title': 'Deleted Chats & Media',
            'metadesc': 'Read the chats, photos and voice notes they deleted.',
            'loading_title': 'Preparing deleted-data recovery',
            'step3': 'Scanning message traces', 'step4': 'Rebuilding deleted media', 'step5': 'Ready',
            'headline': 'What did they <span class="hl">delete</span> before you could see it?',
            'urgency': 'Deleted messages can only be recovered for a limited time &mdash; then they&rsquo;re gone forever.',
            'subhead': 'Unsent chats, vanish-mode messages, deleted photos and voice notes leave traces. We rebuild them so you can read exactly what they tried to erase.',
            'widget': (
                '<div class="wg dark">'
                '<div class="wg-title">Recoverable traces &middot; preview</div>'
                '<div class="bub"><span class="blur">hey can you delete this after you read it</span><span class="tag">deleted &middot; 2h ago</span></div>'
                '<div class="bub"><span class="blur">don&rsquo;t tell anyone about last night ok</span><span class="tag">unsent</span></div>'
                '<div class="bub"><span class="blur">sent you a photo, open it now</span><span class="tag">vanish mode</span></div>'
                '<div class="bub"><span>&#127908; Voice note &middot; 0:42</span><span class="tag">deleted</span></div>'
                '</div>'),
            'b1': 'Recovers deleted and unsent chats, including vanish mode',
            'b2': 'Restores deleted photos, videos and voice notes',
            'b3': 'Fully private &mdash; nothing is ever notified',
            'price': '$79', 'cta': 'Yes &mdash; recover what they deleted',
            'decline_text': 'No thanks, let it stay deleted',
            'quote': 'The chats were deleted every night. Recovery showed me all of them. I finally had my answer.',
            'quote_who': 'Laura M.',
            'social_n': '2,031', 'social_text': 'deleted conversations recovered today',
        },
        {  # cu4 — Location & Routes
            'icon': '\U0001F4CD', 'eyebrow': 'Location Intelligence', 'title': 'Location & Routes',
            'metadesc': 'See where they really go.',
            'loading_title': 'Preparing location intelligence',
            'step3': 'Collecting recent check-ins', 'step4': 'Mapping recurring routes', 'step5': 'Ready',
            'headline': '<span class="hl">Where do they really go</span> when they say they&rsquo;re at work?',
            'urgency': 'Words can lie. Locations don&rsquo;t.',
            'subhead': 'See their recent locations and the routes they repeat &mdash; late-night stops, addresses that don&rsquo;t add up, and places they never mention.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Location history &middot; preview</div>'
                '<div class="map">'
                '<div class="road" style="left:0;right:0;top:58%;height:9px"></div>'
                '<div class="road" style="top:0;bottom:0;left:36%;width:9px"></div>'
                '<div class="road" style="top:0;bottom:0;left:74%;width:7px"></div>'
                '<span class="pin" style="left:22%;top:28%"></span>'
                '<span class="pin p2" style="left:61%;top:68%"></span>'
                '<span class="pin" style="left:83%;top:20%"></span>'
                '</div>'
                '<div class="map-leg"><span>&#128205; <b>Recurring places</b> &middot; late-night stops</span>' + LOCK + '</div>'
                '</div>'),
            'b1': 'Recent locations pinned on a map',
            'b2': 'Recurring places and late-night stops revealed',
            'b3': 'Silent &mdash; no app on their phone, no alert, no trace',
            'price': '$97', 'cta': 'Yes &mdash; show me where they go',
            'decline_text': 'No thanks, I&rsquo;ll keep guessing',
            'quote': 'Same address, every Tuesday night. He said it was the gym. It wasn&rsquo;t.',
            'quote_who': 'Rachel T.',
            'social_n': '1,560', 'social_text': 'locations mapped today',
        },
        {  # cu5 — 24/7 Live Monitoring
            'icon': '\U0001F514', 'eyebrow': 'Live Monitoring &middot; 30 days', 'title': '24/7 Live Monitoring',
            'metadesc': 'Be the first to know the moment something happens.',
            'loading_title': 'Setting up live monitoring',
            'step3': 'Connecting activity feed', 'step4': 'Arming real-time alerts', 'step5': 'Ready',
            'headline': 'Be the <span class="hl">first to know</span> &mdash; the moment it happens.',
            'urgency': 'Today&rsquo;s report shows the past. Live monitoring catches what happens next.',
            'subhead': 'For the next 30 days we watch around the clock. The instant they come online at 2 AM, change their photo or start talking to someone new &mdash; your phone buzzes.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Example alerts you&rsquo;ll get</div>'
                '<div class="alert">&#128994;<div><b>Came online</b><span>2:14 AM &middot; just now</span></div></div>'
                '<div class="alert">&#128248;<div><b>Changed profile photo</b><span>Today &middot; 11:32 PM</span></div></div>'
                '<div class="alert">&#10133;<div><b>Followed a new account</b><span>Yesterday &middot; 1:05 AM</span></div></div>'
                '</div>'),
            'b1': 'Instant alerts on new activity, 24/7',
            'b2': '30 days of non-stop monitoring',
            'b3': 'Stop anytime with one tap',
            'price': '$109', 'cta': 'Yes &mdash; turn on live monitoring',
            'decline_text': 'No thanks, I&rsquo;ll keep checking manually',
            'quote': 'The alert went off at 1:47 AM. I didn&rsquo;t have to wonder anymore.',
            'quote_who': 'Megan S.',
            'social_n': '938', 'social_text': 'people turned on live alerts today',
        },
        {  # cu6 — AI Private Investigator
            'icon': '\U0001F9E0', 'eyebrow': 'AI Investigator', 'title': 'AI Private Investigator',
            'metadesc': 'Know what it all means and exactly what to do next.',
            'loading_title': 'Briefing your AI investigator',
            'step3': 'Reading every finding', 'step4': 'Connecting behavior patterns', 'step5': 'Ready',
            'headline': 'You have the data. <span class="hl">Now know what it means.</span>',
            'urgency': 'Confronting without a plan is how most people lose the truth.',
            'subhead': 'Your personal AI investigator reads every finding, connects the dots, flags the real red flags and coaches you on exactly what to say &mdash; 24/7, unlimited.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your AI investigator</div>'
                '<div class="chat">'
                '<div class="me">Is this normal, or should I be worried?</div>'
                '<div class="ai">Three patterns stand out: late-night activity, <span class="blur">messages deleted within minutes and one contact who keeps</span>&hellip; <b>Unlock to read the full analysis.</b></div>'
                '</div>'
                '</div>'),
            'b1': 'Unlimited conversations with your AI investigator',
            'b2': 'Behavior and red-flag analysis in plain words',
            'b3': 'A step-by-step plan for the conversation that matters',
            'price': '$127', 'cta': 'Yes &mdash; give me my AI investigator',
            'decline_text': 'No thanks, I&rsquo;ll figure it out alone',
            'quote': 'It told me which signs were real and which I was imagining. I walked into that talk calm and prepared.',
            'quote_who': 'Nicole P.',
            'social_n': '1,102', 'social_text': 'people talked to their AI investigator today',
        },
        {  # cu7 — Evidence Report
            'icon': '\U0001F4C4', 'eyebrow': 'Evidence Report', 'title': 'Evidence Report',
            'metadesc': 'Turn your findings into an organized, timestamped report.',
            'loading_title': 'Preparing your evidence report',
            'step3': 'Organizing every finding', 'step4': 'Timestamping the evidence', 'step5': 'Ready',
            'headline': 'Turn what you found into <span class="hl">proof they can&rsquo;t deny</span>.',
            'urgency': 'Screenshots get questioned. A documented report doesn&rsquo;t.',
            'subhead': 'We compile every finding from your investigation into one organized, timestamped report &mdash; ready for your lawyer, a mediator, or the moment you lay it all on the table.',
            'widget': (
                '<div class="wg">'
                '<div class="doc">'
                '<span class="stamp">CONFIDENTIAL</span>'
                '<h4>EVIDENCE REPORT</h4>'
                '<div class="meta">PDF &middot; timestamped &middot; prepared for you</div>'
                '<div class="ln"><span class="ts">02:14</span><span class="blur">Deleted message recovered &mdash; contact #3</span></div>'
                '<div class="ln"><span class="ts">23:48</span><span class="blur">Recurring address &mdash; 4th late-night visit</span></div>'
                '<div class="ln"><span class="ts">01:05</span><span class="blur">Hidden profile match &mdash; active</span></div>'
                '<div class="ln"><span class="ts">&mdash;</span><span class="lock">+ every other finding, organized</span></div>'
                '</div>'
                '</div>'),
            'b1': 'Every finding organized with dates and times',
            'b2': 'Professional PDF you download and keep forever',
            'b3': 'Organized the way a lawyer wants to see it',
            'price': '$147', 'cta': 'Yes &mdash; build my evidence report',
            'decline_text': 'No thanks, I&rsquo;ll rely on screenshots',
            'quote': 'My lawyer said it was the most organized evidence a client had ever brought her.',
            'quote_who': 'Diana L.',
            'social_n': '674', 'social_text': 'evidence reports generated today',
        },
    ],
}

# Links accept/decline do funil externo de crédito no Paggins, por etapa
# (iguais pra todos os idiomas). Ex.: {1: {'accept': 'https://api.paggins.com/offers/…/accept?offerProductId=…', 'decline': '…/decline'}}
PAGGINS_LINKS = {}


def build(lang):
    pages = PAGES[lang]
    common = COMMON[lang]
    for n, page in enumerate(pages, start=1):
        data = dict(common)
        data.update(page)
        # Sem link do Paggins ainda: os dois botões só avançam pra próxima etapa
        # (não cobram nada) pra esteira ser navegável na revisão.
        nxt = f'../cu{n + 1}/' if n < len(pages) else '../thankyou/'
        links = PAGGINS_LINKS.get(n, {})
        data.update({
            'lang': lang,
            'check': CHECK,
            'accept': links.get('accept', nxt),
            'decline': links.get('decline', nxt),
        })
        out_dir = os.path.join(ROOT, lang, 'upsell', f'cu{n}')
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, 'index.html'), 'w', encoding='utf-8') as fh:
            fh.write(PAGE.substitute(data))
        print(f'{lang}/cu{n}: {page["title"]}')


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else 'en')
