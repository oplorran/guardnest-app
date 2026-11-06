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
         'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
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
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
    :root{--bg:#fff;--ink:#0e1116;--muted:#6b7280;--faint:#f3f4f6;--line:#e5e7eb;--accent:#6d28d9;--accent-2:#7c3aed;--accent-weak:#f4f0fd;}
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
    .wrap{max-width:440px;margin:0 auto;padding:30px 22px 46px;}
    .center{text-align:center;}
    .badge{display:inline-flex;align-items:center;gap:6px;margin:0 0 14px;font-size:11px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:var(--accent);background:var(--accent-weak);padding:5px 11px;border-radius:99px;}
    .headline{font-size:27px;line-height:1.2;font-weight:800;letter-spacing:-.6px;text-align:center;margin:0 0 12px;}
    .headline .hl{color:var(--accent);}
    .subhead{font-size:15px;color:var(--muted);text-align:center;margin:0 0 26px;}
    .value{list-style:none;padding:0;margin:0 0 24px;border-top:1px solid var(--line);}
    .value li{display:flex;align-items:center;gap:12px;font-size:14.5px;padding:13px 2px;border-bottom:1px solid var(--line);}
    .value li svg{flex-shrink:0;}
    #qbx{display:none;text-align:center;margin:0 0 18px;}
    #qbx .amt{display:block;font-size:34px;font-weight:800;letter-spacing:-1px;}
    #qbx .fine{display:block;font-size:12px;color:var(--muted);margin-top:4px;}
    .btn-mega{display:block;width:100%;text-decoration:none;text-align:center;cursor:pointer;background:linear-gradient(135deg,var(--accent),var(--accent-2));color:#fff;font-size:16.5px;font-weight:800;padding:18px;border-radius:13px;border:0;box-shadow:0 10px 26px rgba(109,40,217,.28);animation:pulse 2.2s ease-in-out infinite;}
    .btn-mega:active{transform:scale(.99);}
    @keyframes pulse{0%,100%{box-shadow:0 10px 26px rgba(109,40,217,.28)}50%{box-shadow:0 10px 34px rgba(109,40,217,.46)}}
    .secure{text-align:center;font-size:12px;color:var(--muted);margin:10px 0 0;}
    .decline-link{display:block;text-align:center;margin:18px auto 0;font-size:13px;color:#9ca3af;text-decoration:underline;text-underline-offset:3px;cursor:pointer;}
    .decline-link:hover{color:var(--muted);}
    .social{text-align:center;margin:24px 0 0;font-size:12.5px;color:var(--muted);}
    .social b{color:var(--ink);font-weight:700;}
    .footer{text-align:center;margin-top:30px;}
    .smallprint{font-size:11px;color:#b8bcc4;}
    @media (max-width:480px){.headline{font-size:24px;}.wrap{padding-top:24px;}}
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
            <div class="center"><span class="badge">$icon $eyebrow</span></div>
            <h1 class="headline">$headline</h1>
            <p class="subhead">$subhead</p>
            <ul class="value">
                <li>$check $b1</li>
                <li>$check $b2</li>
                <li>$check $b3</li>
            </ul>
            <div id="qbx"><span class="amt">$price</span><span class="fine">$price_fine</span></div>
            <a href="$accept" class="btn-mega" role="button">$cta</a>
            <p class="secure">$secure</p>
            <a href="$decline" class="decline-link">$decline_text</a>
            <p class="social"><b class="scount" data-base="$social_n">$social_n</b> $social_text</p>
            <footer class="footer"><div class="smallprint">&copy; <span id="year"></span> XAI Monitor &middot; $footer_note</div></footer>
        </div>
    </div>

    <script src="../polyfills.js?v=8.0"></script>
    <script>document.getElementById('year').textContent = new Date().getFullYear();</script>
    <script src="../upsell-tracking.js?v=3.2"></script>
    <script>
    (function () {
        // Contagem regressiva por sessão (urgência; reinicia ao expirar).
        var key = 'cs_cd_' + location.pathname, end = Number(sessionStorage.getItem(key) || 0);
        if (!end || end < Date.now()) { end = Date.now() + 10 * 60 * 1000; sessionStorage.setItem(key, String(end)); }
        var cd = document.getElementById('cdown');
        (function tick() {
            var s = Math.max(0, Math.round((end - Date.now()) / 1000)), m = Math.floor(s / 60), r = s % 60;
            if (cd) cd.textContent = (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
            if (s > 0) setTimeout(tick, 1000);
        })();

        // Prova social viva: sobe 1 de vez em quando.
        var sc = document.querySelector('.scount');
        if (sc) setInterval(function () { sc.textContent = (Number(sc.textContent.replace(/\D/g, '')) || 0) + 1; }, 27000);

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

# ---------------------------------------------------------------------------
# Copy por idioma. Campos comuns ficam em COMMON[lang]; o resto, por página.
# ---------------------------------------------------------------------------
COMMON = {
    'en': {
        'timer_label': '\U0001F525 This offer expires in',
        'secure': '\U0001F512 One tap &middot; same card &middot; no forms',
        'price_fine': 'One-time &middot; added to your console',
        'footer_note': 'one-click checkout',
        'step1': 'Payment confirmed',
        'step2': 'Securing one-tap access',
    },
}

PAGES = {
    'en': [
        {  # cu1
            'icon': '\u26A1', 'eyebrow': 'Priority Processing', 'title': 'Instant Fast-Track',
            'metadesc': 'Skip the queue and get every result instantly.',
            'loading_title': 'Reserving your priority slot',
            'step3': 'Locating the fastest server', 'step4': 'Moving you to the front', 'step5': 'Ready',
            'headline': 'Get your full report <span class="hl">right now</span> &mdash; skip the queue.',
            'subhead': 'Your investigation is waiting behind thousands of others. Jump to the front and see every result instantly &mdash; the card you just used is still authorized.',
            'b1': 'Results in seconds, not hours', 'b2': 'Priority on every analysis you run', 'b3': 'Works for Instagram and WhatsApp targets',
            'price': '$49', 'cta': 'Yes &mdash; give me my results now', 'decline_text': "No thanks, I'll wait in line",
            'social_n': '1,284', 'social_text': 'people skipped the line today',
        },
        {  # cu2
            'icon': '\U0001F575\uFE0F', 'eyebrow': 'Hidden Profile Scan', 'title': 'Hidden Profiles & Dating Apps',
            'metadesc': 'Expose secret accounts and dating profiles.',
            'loading_title': 'Preparing the hidden-profile scan',
            'step3': 'Indexing dating apps', 'step4': 'Matching face and username', 'step5': 'Ready',
            'headline': 'Do they have a <span class="hl">secret account</span> you don&rsquo;t know about?',
            'subhead': 'We cross-check their face and username across social networks, dating apps and hidden accounts to expose the profiles they don&rsquo;t want you to find.',
            'b1': 'Scans dating apps and secret accounts', 'b2': 'Reverse photo search finds hidden profiles', 'b3': '100% anonymous &mdash; they&rsquo;re never notified',
            'price': '$65', 'cta': 'Yes &mdash; reveal their hidden profiles', 'decline_text': "No thanks, I don't want to know",
            'social_n': '847', 'social_text': 'hidden profiles exposed today',
        },
        {  # cu3
            'icon': '\U0001F5D1\uFE0F', 'eyebrow': 'Deleted Data Recovery', 'title': 'Deleted Chats & Media',
            'metadesc': 'Recover deleted chats, photos and voice notes.',
            'loading_title': 'Preparing deleted-data recovery',
            'step3': 'Scanning message traces', 'step4': 'Rebuilding deleted media', 'step5': 'Ready',
            'headline': 'See the messages they <span class="hl">deleted</span> &mdash; before it&rsquo;s too late.',
            'subhead': 'Deleted chats, photos and voice notes leave traces. Recover what they erased and read exactly what they were hiding.',
            'b1': 'Recovers deleted chats and vanish-mode messages', 'b2': 'Restores deleted photos and voice notes', 'b3': 'Retrieved privately &mdash; nothing is notified',
            'price': '$79', 'cta': 'Yes &mdash; recover what they deleted', 'decline_text': 'No thanks, leave it deleted',
            'social_n': '2,031', 'social_text': 'deleted chats recovered today',
        },
        {  # cu4
            'icon': '\U0001F4CD', 'eyebrow': 'Location Intelligence', 'title': 'Location & Routes',
            'metadesc': 'Find out where they really go.',
            'loading_title': 'Preparing location intelligence',
            'step3': 'Collecting recent check-ins', 'step4': 'Mapping recurring routes', 'step5': 'Ready',
            'headline': 'Find out <span class="hl">where they really go</span>.',
            'subhead': 'Map their recent locations and recurring routes &mdash; the places they visit when they say they&rsquo;re somewhere else.',
            'b1': 'Recent locations on a live map', 'b2': 'Recurring places and routes revealed', 'b3': 'Silent &mdash; no app on their phone, no alert',
            'price': '$97', 'cta': 'Yes &mdash; show me where they go', 'decline_text': "No thanks, I don't need their location",
            'social_n': '1,560', 'social_text': 'locations mapped today',
        },
        {  # cu5
            'icon': '\U0001F514', 'eyebrow': 'Live Monitoring &middot; 30 days', 'title': '24/7 Live Monitoring',
            'metadesc': 'Get alerted the moment something changes.',
            'loading_title': 'Setting up live monitoring',
            'step3': 'Connecting activity feed', 'step4': 'Arming real-time alerts', 'step5': 'Ready',
            'headline': 'Get <span class="hl">alerted the moment</span> something changes.',
            'subhead': 'We keep watching for 30 days. The second they come online, change their profile or add someone new &mdash; you know first.',
            'b1': 'Real-time alerts on new activity', 'b2': 'Watches 24/7 for 30 days', 'b3': 'Turn it off anytime',
            'price': '$109', 'cta': 'Yes &mdash; turn on live monitoring', 'decline_text': "No thanks, I'll check manually",
            'social_n': '938', 'social_text': 'people turned on alerts today',
        },
        {  # cu6
            'icon': '\U0001F9E0', 'eyebrow': 'AI Investigator', 'title': 'AI Private Investigator',
            'metadesc': 'Understand what it all means and what to do next.',
            'loading_title': 'Briefing your AI investigator',
            'step3': 'Reading every finding', 'step4': 'Flagging behavior patterns', 'step5': 'Ready',
            'headline': 'Know <span class="hl">what it all means</span> &mdash; and what to do next.',
            'subhead': 'Our AI reads every finding, spots the red flags and tells you exactly how to handle it &mdash; like having a private investigator on call.',
            'b1': 'Unlimited questions to your AI investigator', 'b2': 'Psychological red-flag analysis', 'b3': 'Step-by-step guidance on how to confront',
            'price': '$127', 'cta': 'Yes &mdash; get my AI investigator', 'decline_text': "No thanks, I'll figure it out alone",
            'social_n': '1,102', 'social_text': 'people consulted the AI today',
        },
        {  # cu7
            'icon': '\U0001F4C4', 'eyebrow': 'Evidence Report', 'title': 'Court-Ready Evidence Report',
            'metadesc': 'A timestamped evidence report you can keep.',
            'loading_title': 'Preparing your evidence report',
            'step3': 'Organizing every finding', 'step4': 'Timestamping the evidence', 'step5': 'Ready',
            'headline': 'Have the <span class="hl">proof in your hands</span>.',
            'subhead': 'A complete, timestamped evidence report compiled from your investigation &mdash; ready to show a lawyer or use when you confront them.',
            'b1': 'Every finding organized and timestamped', 'b2': 'Downloadable PDF you keep forever', 'b3': 'Ready for a lawyer or a confrontation',
            'price': '$147', 'cta': 'Yes &mdash; build my evidence report', 'decline_text': "No thanks, I don't need proof",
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
