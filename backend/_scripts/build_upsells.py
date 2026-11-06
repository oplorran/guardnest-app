#!/usr/bin/env python3
"""
Gera as páginas de upsell (7 por funil) a partir de um template único +
um dicionário de copy por funil e idioma.

Uso:
    python3 backend/_scripts/build_upsells.py credits en
    python3 backend/_scripts/build_upsells.py insta en

Saídas:
    credits -> backend/public/credits/<lang>/upsell/cuN/index.html
    insta   -> backend/public/insta-stalker/<lang>/upsell/upN/index.html

Cada página vende um RESULTADO, com um elemento visual próprio. Links
accept/decline do Paggins ficam em LINKS; sem eles, os botões só avançam pra
próxima etapa. No Instagram, os scripts de tracking do <head> (pixel, fc.js,
CAPI por etapa, afiliado) vêm de partials/insta-<lang>/upN.head.html.
"""
import os
import sys
from string import Template

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(HERE, '..', 'public')

CHECK = ('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6d28d9" '
         'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
         '<polyline points="20 6 9 17 4 12"/></svg>')
LOCK = '<span class="lock">&#128274; Locked</span>'
UTMIFY = ('    <script src="https://cdn.utmify.com.br/scripts/utms/latest.js" '
          'data-utmify-prevent-xcod-sck data-utmify-prevent-subids async defer></script>\n')

PAGE = Template(r"""<!doctype html>
<html lang="$lang">
<head>
    <meta charset="utf-8">
$head_extra    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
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
    html,body{max-width:100vw;}
    html{overflow-x:hidden;}
    body{overflow-x:clip;}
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
    .wg-bar,.cmp-bar{height:7px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin:6px 0 4px;}
    .wg-bar i,.cmp-bar i{display:block;height:100%;border-radius:99px;}
    .wg-bar i{background:#ef4444;}
    .cmp-row{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13.5px;margin-top:10px;}
    .lock{font-size:12px;font-weight:700;color:var(--muted);white-space:nowrap;}
    .blur{filter:blur(5px);-webkit-filter:blur(5px);user-select:none;}
    .bub{background:#1f2430;border-radius:14px 14px 14px 4px;padding:9px 12px;font-size:13px;margin:0 0 8px;display:flex;justify-content:space-between;gap:10px;align-items:center;}
    .bub:last-child{margin-bottom:0;}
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
    .viewers{display:flex;align-items:center;margin:2px 0 10px;}
    .viewers .av{width:30px;height:30px;border-radius:50%;border:2px solid #fff;margin-right:-8px;background:linear-gradient(135deg,#fa7e1e,#d62976,#4f5bd5);}
    .viewers .av:nth-child(2){background:linear-gradient(135deg,#94a3b8,#475569);}
    .viewers .av:nth-child(3){background:linear-gradient(135deg,#fbbf24,#f97316);}
    .viewers .av:nth-child(4){background:linear-gradient(135deg,#34d399,#0ea5e9);}
    .viewers .you{margin-left:16px;font-size:12px;font-weight:800;color:var(--red);background:#fef2f2;border:1px solid #fecaca;border-radius:99px;padding:4px 10px;}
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
<body data-zs-upsell="v2">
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
        <div class="timerbar" id="timerbar">$timer_label <b id="cdown">10:00</b></div>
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
            <footer class="footer"><div class="smallprint">&copy; <span id="year"></span> $brand &middot; $footer_note</div></footer>
        </div>
    </div>

    <div class="sticky" id="stickyCta"><a href="$accept" class="btn-mega" role="button">$cta</a></div>

    <script src="../polyfills.js?v=8.0"></script>
    <script>document.getElementById('year').textContent = new Date().getFullYear();</script>
    <script src="../upsell-tracking.js?v=$track_v"></script>
    <script>
    (function () {
        function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }

        // Saudação: primeiro nome e @ do alvo, quando vierem na URL ou já
        // estiverem salvos neste domínio (funil no mesmo host).
        try {
            var q = new URLSearchParams(location.search);
            var nm = String(q.get('first_name') || q.get('name') || q.get('fn') || ls('userName')).trim().split(/\s+/)[0];
            if (!nm || nm.length > 24 || /@/.test(nm)) nm = '';
            if (nm) nm = nm.charAt(0).toUpperCase() + nm.slice(1).toLowerCase();
            var tg = String(q.get('insta_user') || q.get('target') || ls('espionado_username') || ls('instagram_username')).replace(/^@+/, '').trim();
            if (!/^[A-Za-z0-9._]{1,30}$$/.test(tg) || tg === 'unknown') tg = '';
            var msg = '';
            if (nm && tg) msg = '$greet_both';
            else if (tg) msg = '$greet_target';
            else if (nm) msg = '$greet_name';
            if (msg) {
                var g = document.getElementById('greet');
                g.textContent = '\u2713 ' + msg.replace('{name}', nm).replace('{target}', '@' + tg);
                g.style.display = 'block';
            }
        } catch (e) {}

        // Timer fica logo abaixo da faixa fixa de "acesso enviado" (quando existir).
        function syncTop() {
            var b = document.getElementById('zsp-inbox-bar'), t = document.getElementById('timerbar');
            if (t) t.style.top = (b ? b.offsetHeight : 0) + 'px';
        }
        window.addEventListener('load', syncTop);
        window.addEventListener('resize', syncTop);
        setTimeout(syncTop, 400); setTimeout(syncTop, 1500);

        // Contagem regressiva por sessão (urgência; reinicia ao expirar).
        var key = 'cs_cd_' + location.pathname, end = Number(sessionStorage.getItem(key) || 0);
        if (!end || end < Date.now()) { end = Date.now() + 10 * 60 * 1000; sessionStorage.setItem(key, String(end)); }
        var cd = document.getElementById('cdown');
        (function tick() {
            if (end <= Date.now()) { end = Date.now() + 10 * 60 * 1000; sessionStorage.setItem(key, String(end)); }
            var s = Math.max(0, Math.round((end - Date.now()) / 1000)), m = Math.floor(s / 60), r = s % 60;
            if (cd) cd.textContent = (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
            setTimeout(tick, 1000);
        })();

        function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

        // Prova social viva.
        var sc = document.querySelector('.scount');
        if (sc) setInterval(function () { sc.textContent = fmt((Number(sc.textContent.replace(/\D/g, '')) || 0) + 1); }, 27000);

        // Posição na fila: vai andando devagar, sem nunca zerar.
        var qp = document.getElementById('qpos');
        if (qp) {
            var floor = Math.round((Number(qp.textContent.replace(/\D/g, '')) || 2384) * 0.8);
            setInterval(function () {
                var v = Number(qp.textContent.replace(/\D/g, '')) || 0;
                if (v > floor) qp.textContent = '#' + fmt(v - (1 + Math.floor(Math.random() * 3)));
            }, 3500);
        }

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
            var lks = document.querySelectorAll('a[href*="api.paggins.com/offers/"]');
            for (var i = 0; i < lks.length; i++) {
                try {
                    var u = new URL(lks[i].getAttribute('href'), location.href);
                    inc.forEach(function (v, k) { if (!u.searchParams.has(k)) u.searchParams.append(k, v); });
                    lks[i].setAttribute('href', u.toString());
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
                    try { if (window.UpsellTracker && UpsellTracker.trackPageReady) UpsellTracker.trackPageReady(); } catch (e) {}
                    syncTop();
                }, 300);
            }
        })();
    })();
    </script>
</body>
</html>
""")

# ===========================================================================
# CRÉDITOS (console) — cu1..cu7
# ===========================================================================
CREDITS_COMMON = {
    'en': {
        'timer_label': '\U0001F525 Your one-tap offer expires in',
        'secure': '\U0001F512 One tap &middot; same card &middot; 60-day money-back guarantee',
        'price_fine': 'One-time &middot; added to your console',
        'footer_note': 'one-click checkout',
        'step1': 'Payment confirmed',
        'step2': 'Securing one-tap access',
        'greet_name': '{name}, your purchase is confirmed',
        'greet_target': 'Your investigation on {target} is active',
        'greet_both': '{name}, your investigation on {target} is active',
        'verified': 'verified buyer',
    },
}

CREDITS_PAGES = {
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

# ===========================================================================
# INSTAGRAM (Gram Detect) — up1..up7 (mesmas 7 ofertas dos produtos Paggins)
# ===========================================================================
INSTA_COMMON = {
    'en': {
        'timer_label': '\U0001F525 Your one-tap upgrade expires in',
        'secure': '\U0001F512 One tap &middot; same card &middot; 60-day money-back guarantee',
        'price_fine': 'One-time &middot; added to your report',
        'footer_note': 'one-click checkout',
        'step1': 'Payment confirmed',
        'step2': 'Securing one-tap access',
        'greet_name': '{name}, your purchase is confirmed',
        'greet_target': 'Your report on {target} is ready',
        'greet_both': '{name}, your report on {target} is ready',
        'verified': 'verified buyer',
    },
}

INSTA_PAGES = {
    'en': [
        {  # up1 — Message Vault (Deleted DM Recovery)
            'icon': '\U0001F513', 'eyebrow': 'Deleted DM Recovery', 'title': 'Gram Detect - Message Vault',
            'metadesc': 'Recover the Instagram DMs they deleted, including vanish mode.',
            'loading_title': 'Preparing DM recovery',
            'step3': 'Scanning DM traces', 'step4': 'Rebuilding deleted messages', 'step5': 'Ready',
            'headline': 'See every Instagram DM they <span class="hl">deleted</span> &mdash; even vanish mode.',
            'urgency': 'Deleted DMs can only be recovered for a limited time. After that, they&rsquo;re gone forever.',
            'subhead': 'Unsent messages, deleted photos and vanish-mode chats leave traces. Add recovery to your report and read exactly what they tried to erase &mdash; with only the @username.',
            'widget': (
                '<div class="wg dark">'
                '<div class="wg-title">Recoverable DMs &middot; preview</div>'
                '<div class="bub"><span class="blur">are you alone right now?</span><span class="tag">unsent</span></div>'
                '<div class="bub"><span class="blur">delete this chat after you read it</span><span class="tag">deleted &middot; 3h ago</span></div>'
                '<div class="bub"><span class="blur">sending you something, open it fast</span><span class="tag">vanish mode</span></div>'
                '<div class="bub"><span>&#128247; Photo &middot; 1 item</span><span class="tag">deleted</span></div>'
                '</div>'),
            'b1': 'Recovers deleted and unsent DMs, including vanish mode',
            'b2': 'Restores deleted photos and voice messages',
            'b3': 'Only the @username &mdash; no access to their phone',
            'price': '$49', 'cta': 'Yes &mdash; recover their deleted DMs',
            'decline_text': 'No thanks, leave their DMs deleted',
            'quote': 'He deleted every chat before bed. The recovery showed me who he was really talking to.',
            'quote_who': 'Brianna W.',
            'social_n': '2,417', 'social_text': 'deleted DMs recovered today',
        },
        {  # up2 — 360° Tracker (all social networks + GPS)
            'icon': '\U0001F310', 'eyebrow': '360&deg; Tracker', 'title': 'Gram Detect - 360 Tracker',
            'metadesc': 'See every social network they use, plus real-time GPS.',
            'loading_title': 'Preparing the cross-platform scan',
            'step3': 'Linking their other apps', 'step4': 'Connecting real-time GPS', 'step5': 'Ready',
            'headline': 'Instagram is only <span class="hl">30% of the truth</span>.',
            'urgency': 'Most secret conversations don&rsquo;t happen on Instagram.',
            'subhead': 'Add TikTok, Snapchat, Facebook and X &mdash; plus real-time GPS &mdash; and see everything they&rsquo;re doing across every app, in one report.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your coverage right now</div>'
                '<div class="cmp-row" style="margin-top:0"><span>Instagram only</span><b class="wg-val bad">30%</b></div>'
                '<div class="cmp-bar"><i style="width:30%;background:#ef4444"></i></div>'
                '<div class="wg-row"><span>Instagram</span><span class="wg-val good">&#10003; Included</span></div>'
                '<div class="wg-row"><span>TikTok</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Snapchat</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Facebook &amp; X</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Real-time GPS</span>' + LOCK + '</div>'
                '<div class="wg-row hi"><span><b>With 360&deg; Tracker</b></span><span class="wg-val good">100% coverage</span></div>'
                '</div>'),
            'b1': 'Monitors TikTok, Snapchat, Facebook and X',
            'b2': 'Real-time GPS location and history',
            'b3': 'Everything in one report &mdash; nothing slips through',
            'price': '$45', 'cta': 'Yes &mdash; show me every platform',
            'decline_text': 'No thanks, I&rsquo;ll only see 30%',
            'quote': 'Instagram looked clean. Snapchat was where it was all happening.',
            'quote_who': 'Kayla D.',
            'social_n': '1,693', 'social_text': 'people upgraded to 360&deg; today',
        },
        {  # up3 — VIP Priority Access (5 min instead of 3 days)
            'icon': '\u26A1', 'eyebrow': 'VIP Priority', 'title': 'Gram Detect - VIP Access',
            'metadesc': 'Get your full report in 5 minutes instead of 3 days.',
            'loading_title': 'Checking the delivery queue',
            'step3': 'Measuring queue length', 'step4': 'Reserving a VIP slot', 'step5': 'Ready',
            'headline': 'Get your results in <span class="hl">5 minutes</span>, not 3 days.',
            'urgency': 'In 3 days they can delete everything you&rsquo;re about to see.',
            'subhead': 'Standard reports wait in line for up to 72 hours. VIP jumps yours to the front and delivers everything in minutes.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Delivery time</div>'
                '<div class="cmp-row" style="margin-top:0"><span>Standard queue &middot; <span class="wg-val bad" id="qpos">#3,118</span></span><b class="wg-val bad">up to 72h</b></div>'
                '<div class="cmp-bar"><i style="width:100%;background:#ef4444"></i></div>'
                '<div class="cmp-row"><span><b>VIP Priority</b></span><b class="wg-val good">~5 min</b></div>'
                '<div class="cmp-bar"><i style="width:5%;background:#6d28d9"></i></div>'
                '</div>'),
            'b1': 'Your full report in about 5 minutes',
            'b2': 'Front of the line on every future search',
            'b3': 'Priority support from our team',
            'price': '$43', 'cta': 'Yes &mdash; get my results in 5 minutes',
            'decline_text': 'No thanks, I&rsquo;ll wait 3 days',
            'quote': 'I couldn&rsquo;t spend three more days not knowing. Five minutes later I had everything.',
            'quote_who': 'Tiffany G.',
            'social_n': '1,904', 'social_text': 'people went VIP today',
        },
        {  # up4 — Invisible Mode Pro (stories)
            'icon': '\U0001F47B', 'eyebrow': 'Invisible Mode', 'title': 'Gram Detect - Invisible Mode Pro',
            'metadesc': 'View their stories without appearing in their viewer list.',
            'loading_title': 'Activating stealth mode',
            'step3': 'Masking your visits', 'step4': 'Removing viewer traces', 'step5': 'Ready',
            'headline': 'They can <span class="hl">see that you looked</span>. Unless you&rsquo;re invisible.',
            'urgency': 'Instagram shows who viewed a story. One slip and they&rsquo;ll know you&rsquo;re watching.',
            'subhead': 'Invisible Mode lets you watch their stories, highlights and posts without ever appearing in their viewer list &mdash; so they never suspect a thing.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Their story viewer list</div>'
                '<div class="viewers"><span class="av"></span><span class="av"></span><span class="av"></span><span class="av"></span><span class="you">&#128065; You</span></div>'
                '<div class="wg-row"><span>Without Invisible Mode</span><span class="wg-val bad">You appear</span></div>'
                '<div class="wg-row hi"><span><b>With Invisible Mode</b></span><span class="wg-val good">Never shown</span></div>'
                '</div>'),
            'b1': 'Watch stories and highlights 100% anonymously',
            'b2': 'You never show up in their viewer list',
            'b3': 'No trace, no notification, no suspicion',
            'price': '$41', 'cta': 'Yes &mdash; make me invisible',
            'decline_text': 'No thanks, I&rsquo;ll risk being seen',
            'quote': 'I was afraid to even open her stories. Now I watch every one and she has no idea.',
            'quote_who': 'Marcus J.',
            'social_n': '1,288', 'social_text': 'people went invisible today',
        },
        {  # up5 — Live Activity Radar
            'icon': '\U0001F534', 'eyebrow': 'Live Activity Radar', 'title': 'Gram Detect - Live Activity Radar',
            'metadesc': 'See what they are doing on Instagram right now.',
            'loading_title': 'Connecting the live radar',
            'step3': 'Opening live activity feed', 'step4': 'Arming instant alerts', 'step5': 'Ready',
            'headline': 'See what they&rsquo;re doing on Instagram <span class="hl">right now</span>.',
            'urgency': 'Your report shows the past. The radar shows what&rsquo;s happening this minute.',
            'subhead': 'Get a live feed of their activity &mdash; when they come online, who they interact with, what they like &mdash; the moment it happens.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Live activity &middot; example</div>'
                '<div class="alert">&#128994;<div><b>Online now</b><span>2:14 AM &middot; just now</span></div></div>'
                '<div class="alert">&#10084;&#65039;<div><b>Liked a photo from <span class="blur">@someone</span></b><span>3 min ago</span></div></div>'
                '<div class="alert">&#128172;<div><b>Active in DMs</b><span>6 min ago</span></div></div>'
                '</div>'),
            'b1': 'Live online and offline status',
            'b2': 'Real-time likes, follows and comments',
            'b3': 'Instant alerts on suspicious activity',
            'price': '$39', 'cta': 'Yes &mdash; turn on the live radar',
            'decline_text': 'No thanks, I&rsquo;ll only see the past',
            'quote': 'The radar showed him online at 3 AM while he was supposedly asleep. That was all I needed.',
            'quote_who': 'Jasmine L.',
            'social_n': '1,377', 'social_text': 'live radars activated today',
        },
        {  # up6 — Multi-Profile License (second account)
            'icon': '\U0001F575\uFE0F', 'eyebrow': 'Multi-Profile License', 'title': 'Gram Detect - Multi-Profile License',
            'metadesc': 'Investigate their secret second account and up to 5 extra profiles.',
            'loading_title': 'Expanding your license',
            'step3': 'Adding profile slots', 'step4': 'Linking to your report', 'step5': 'Ready',
            'headline': 'What if they have a <span class="hl">second account</span>?',
            'urgency': 'Secret accounts are where people hide what they don&rsquo;t want you to see.',
            'subhead': 'Unlock 5 extra profiles &mdash; their secret account, a backup account, or the person they keep talking to &mdash; and investigate them all in the same report.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Profile slots &middot; 1 of 6 used</div>'
                '<div class="wg-row"><span>Main account</span><span class="wg-val good">&#10003; In your report</span></div>'
                '<div class="wg-row"><span>Secret account</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Backup account</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>The person they talk to most</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>2 extra slots</span>' + LOCK + '</div>'
                '<div class="wg-row hi"><span><b>With Multi-Profile</b></span><span class="wg-val good">+5 profiles</span></div>'
                '</div>'),
            'b1': 'Investigate 5 extra profiles in the same report',
            'b2': 'Uncover secret and backup accounts',
            'b3': 'Check the person they keep talking to',
            'price': '$37', 'cta': 'Yes &mdash; unlock 5 more profiles',
            'decline_text': 'No thanks, one account is enough',
            'quote': 'His main account was spotless. The second one wasn&rsquo;t.',
            'quote_who': 'Olivia H.',
            'social_n': '964', 'social_text': 'extra licenses activated today',
        },
        {  # up7 — AI Behavior Analyst
            'icon': '\U0001F9E0', 'eyebrow': 'AI Behavior Analyst', 'title': 'Gram Detect - AI Behavior Analyst',
            'metadesc': 'Let AI read the signs in their behavior and tell you what to do.',
            'loading_title': 'Briefing the AI analyst',
            'step3': 'Reading your report', 'step4': 'Connecting behavior patterns', 'step5': 'Ready',
            'headline': 'Stop guessing. Let AI <span class="hl">read the signs</span> for you.',
            'urgency': 'The signs are already in the data. Most people just don&rsquo;t know how to read them.',
            'subhead': 'Our AI analyzes their activity patterns, flags the real red flags and predicts what they&rsquo;re likely to do next &mdash; then tells you exactly how to handle it.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your AI analyst</div>'
                '<div class="chat">'
                '<div class="me">Why do they hide their phone at night?</div>'
                '<div class="ai">Based on the activity in your report, three patterns stand out: <span class="blur">late-night logins, chats deleted within minutes and one account they</span>&hellip; <b>Unlock to read the full analysis.</b></div>'
                '</div>'
                '</div>'),
            'b1': 'Red-flag and pattern analysis in plain words',
            'b2': 'Predicts their most likely next moves',
            'b3': 'A clear plan for what to do next',
            'price': '$35', 'cta': 'Yes &mdash; analyze their behavior',
            'decline_text': 'No thanks, I&rsquo;ll keep guessing',
            'quote': 'It connected things I hadn&rsquo;t noticed. Suddenly the whole picture made sense.',
            'quote_who': 'Hannah C.',
            'social_n': '1,121', 'social_text': 'AI analyses run today',
        },
    ],
}

# Links do Paggins por etapa (iguais pra todos os idiomas do funil).
def _pg(offer, product):
    return {'accept': f'https://api.paggins.com/offers/{offer}/accept?offerProductId={product}',
            'decline': f'https://api.paggins.com/offers/{offer}/decline'}


INSTA_LINKS = {
    1: _pg('95e1440a-e130-4a64-a0b1-173cab0e0d92', '7c5a4e59-2541-4d12-b5b5-484fb00dd1b5'),
    2: _pg('7e68436c-cb69-479c-93fd-3f27e4268532', '95894657-dc33-4c0f-a0e4-8afe63f5c4ef'),
    3: _pg('b58ce0ed-adeb-4add-b99a-64ee03ba2319', '6b5dc238-d8c9-4599-8881-a57d64652932'),
    4: _pg('bac969cf-c4e0-4e23-a7dd-27dbf09d177c', '94691f48-1af3-4479-82a9-765cbf623c14'),
    5: _pg('a61969d7-ec42-49a7-a760-e3a3915cb702', 'ac15405f-3c27-40ea-91b8-2ef614cdf643'),
    6: _pg('811a12c8-7f85-455f-a730-d0dff1dd5502', 'a145c149-a27b-4720-a552-75be593e79b6'),
    7: _pg('e1562d68-7ecd-4e6c-bcfb-6c914a3777d1', '7bdaf0d5-4298-409b-b8c3-bae5499257e7'),
}
CREDITS_LINKS = {}  # preencher quando o funil de crédito existir no Paggins

FUNNELS = {
    'credits': {
        'dir': lambda lang: os.path.join(PUBLIC, 'credits', lang, 'upsell'),
        'step': 'cu', 'brand': 'XAI Monitor', 'track_v': '3.2',
        'common': CREDITS_COMMON, 'pages': CREDITS_PAGES, 'links': CREDITS_LINKS,
        'head': lambda lang, n: UTMIFY,
    },
    'insta': {
        'dir': lambda lang: os.path.join(PUBLIC, 'insta-stalker', lang, 'upsell'),
        'step': 'up', 'brand': 'Gram Detect', 'track_v': '3.0',
        'common': INSTA_COMMON, 'pages': INSTA_PAGES, 'links': INSTA_LINKS,
        'head': lambda lang, n: open(os.path.join(HERE, 'partials', f'insta-{lang}', f'up{n}.head.html'),
                                     encoding='utf-8').read(),
    },
}


def build(funnel, lang):
    cfg = FUNNELS[funnel]
    pages = cfg['pages'][lang]
    for n, page in enumerate(pages, start=1):
        data = dict(cfg['common'][lang])
        data.update(page)
        # Sem link do Paggins: os dois botões só avançam pra próxima etapa
        # (não cobram nada) pra esteira ser navegável na revisão.
        nxt = f"../{cfg['step']}{n + 1}/" if n < len(pages) else '../thankyou/'
        links = cfg['links'].get(n, {})
        data.update({
            'lang': lang,
            'check': CHECK,
            'brand': cfg['brand'],
            'track_v': cfg['track_v'],
            'head_extra': cfg['head'](lang, n),
            'accept': links.get('accept', nxt),
            'decline': links.get('decline', nxt),
        })
        out_dir = os.path.join(cfg['dir'](lang), f"{cfg['step']}{n}")
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, 'index.html'), 'w', encoding='utf-8') as fh:
            fh.write(PAGE.substitute(data))
        print(f"{funnel}/{lang}/{cfg['step']}{n}: {page['title']}")


if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in FUNNELS:
        sys.exit('uso: build_upsells.py <credits|insta> <lang>')
    build(sys.argv[1], sys.argv[2])
