#!/usr/bin/env python3
"""GENDER_FIRST_V1: reorder the PerfectPay funnels to match the mtz flow.

New order: phone.html (number + gender) -> scan -> account.html (cadastro) -> conversas.html
- index.html becomes a redirect to phone.html (preserving query string + hash)
- phone.html gains the gender selector and now forwards to account.html after the scan
- account.html (cloned from the old index cadastro) forwards to conversas.html

ingles (root) was already done by hand; this script handles the remaining 7 funnels.
"""
import os
import re
import shutil
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (relative dir, lang, phone_theme, account_theme, gender_label_override, gender_error_override)
FUNNELS = [
    ("espanhol/light", "es", "light", "light", None, None),
    ("portugues",      "pt", "light", "light", None, None),
    ("portugues/light","pt", "dark",  "dark",  "Quem você quer espionar?", "Selecione quem você quer espionar"),
    ("frances",        "fr", "dark",  "dark",  None, None),
    ("frances/light",  "fr", "dark",  "dark",  None, None),
]

T = {
    "en": {
        "g_label": "Who do you want to check?",
        "g_man": "👨 A Man",
        "g_woman": "👩 A Woman",
        "g_error": "Please select who you want to check",
        "a_heading": "Your report is ready",
        "a_tagline": "Create your free account to view the recovered conversations from this number.",
        "a_button": "View Recovered Conversations",
        "a_re1": "<strong>Full report sent to your email &amp; WhatsApp</strong> — recovered conversations, deleted messages, photos and media, ready to open anytime.",
        "a_re2": "<strong>FREE bonus — Anti-Spy Protection</strong> activated on your number, blocking anyone from scanning or monitoring your WhatsApp.",
    },
    "es": {
        "g_label": "¿A quién quieres revisar?",
        "g_man": "👨 Un Hombre",
        "g_woman": "👩 Una Mujer",
        "g_error": "Selecciona a quién quieres revisar",
        "a_heading": "Tu informe está listo",
        "a_tagline": "Crea tu cuenta gratuita para ver las conversaciones recuperadas de este número.",
        "a_button": "Ver Conversaciones Recuperadas",
        "a_re1": "<strong>Informe completo enviado a tu email y WhatsApp</strong> — conversaciones recuperadas, mensajes eliminados, fotos y multimedia, listos para abrir cuando quieras.",
        "a_re2": "<strong>Bono GRATIS — Protección Anti-Espía</strong> activada en tu número, impidiendo que cualquiera escanee o monitoree tu WhatsApp.",
    },
    "pt": {
        "g_label": "Quem você quer verificar?",
        "g_man": "👨 Um Homem",
        "g_woman": "👩 Uma Mulher",
        "g_error": "Selecione quem você quer verificar",
        "a_heading": "Seu relatório está pronto",
        "a_tagline": "Crie sua conta gratuita para ver as conversas recuperadas deste número.",
        "a_button": "Ver Conversas Recuperadas",
        "a_re1": "<strong>Relatório completo enviado para seu e-mail e WhatsApp</strong> — conversas recuperadas, mensagens apagadas, fotos e mídias, prontos para abrir quando quiser.",
        "a_re2": "<strong>Bônus GRÁTIS — Proteção Anti-Espião</strong> ativada no seu número, impedindo que qualquer pessoa escaneie ou monitore seu WhatsApp.",
    },
    "fr": {
        "g_label": "Qui voulez-vous vérifier ?",
        "g_man": "👨 Un Homme",
        "g_woman": "👩 Une Femme",
        "g_error": "Veuillez sélectionner qui vérifier",
        "a_heading": "Votre rapport est prêt",
        "a_tagline": "Créez votre compte gratuit pour voir les conversations récupérées de ce numéro.",
        "a_button": "Voir les Conversations Récupérées",
        "a_re1": "<strong>Rapport complet envoyé à votre e-mail et WhatsApp</strong> — conversations récupérées, messages supprimés, photos et médias, prêts à consulter à tout moment.",
        "a_re2": "<strong>Bonus GRATUIT — Protection Anti-Espion</strong> activée sur votre numéro, empêchant quiconque de scanner ou surveiller votre WhatsApp.",
    },
}

CSS_DARK = """/* GENDER_FIRST_V1: target gender selector on the entry screen */
.gender-pick-label{font-size:13px;font-weight:600;color:#9ca3af;text-align:center;margin:0 0 8px;}
.gender-pick{display:flex;gap:10px;margin:0 0 14px;}
.gender-opt{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:14px 10px;border:2px solid rgba(255,255,255,0.14);border-radius:14px;background:rgba(255,255,255,0.04);color:#e5e7eb;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;transition:all .2s ease;}
.gender-opt:hover{border-color:rgba(34,197,94,0.5);}
.gender-opt.selected{border-color:#16a34a;background:rgba(34,197,94,0.12);color:#86efac;box-shadow:0 0 0 3px rgba(34,197,94,0.15);}"""

CSS_LIGHT = """/* GENDER_FIRST_V1: target gender selector on the entry screen */
.gender-pick-label{font-size:13px;font-weight:600;color:#4b5563;text-align:center;margin:0 0 8px;}
.gender-pick{display:flex;gap:10px;margin:0 0 14px;}
.gender-opt{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:14px 10px;border:2px solid rgba(0,0,0,0.12);border-radius:14px;background:#fff;color:#1c1c1e;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;transition:all .2s ease;}
.gender-opt:hover{border-color:rgba(34,197,94,0.5);}
.gender-opt.selected{border-color:#16a34a;background:#ecfdf5;color:#15803d;box-shadow:0 0 0 3px rgba(34,197,94,0.15);}"""

GENDER_JS = """        /* GENDER_FIRST_V1 */
        function selectGender(g, el){
            try { localStorage.setItem('targetGender', g); } catch(_){}
            window._selectedGender = g;
            var btns = document.querySelectorAll('.gender-opt');
            for (var i=0;i<btns.length;i++) btns[i].classList.remove('selected');
            if (el) el.classList.add('selected');
            var ge = document.getElementById('genderError'); if (ge) ge.style.display='none';
        }
        function requireGender(){
            var g = window._selectedGender || localStorage.getItem('targetGender') || '';
            if (g === 'male' || g === 'female') { localStorage.setItem('targetGender', g); return true; }
            var ge = document.getElementById('genderError'); if (ge) ge.style.display = 'block';
            var gp = document.getElementById('genderPick'); if (gp) { gp.style.animation = 'bfShake 0.4s ease'; setTimeout(function(){ gp.style.animation=''; }, 500); }
            return false;
        }
        (function preselectGender(){
            try {
                var g = localStorage.getItem('targetGender');
                if (g === 'male' || g === 'female') {
                    window._selectedGender = g;
                    document.addEventListener('DOMContentLoaded', function(){
                        var btn = document.querySelector('.gender-opt[data-gender="'+g+'"]');
                        if (btn) btn.classList.add('selected');
                    });
                }
            } catch(_){}
        })();

"""

ACCT_HELPER = """        /* GENDER_FIRST_V1: this page now runs AFTER the scan; forward to conversas carrying phone+gender.
           Returns the RAW dest so the existing appendUTMs() wrappers keep working. */
        function _rawDest() {
            var p = new URLSearchParams(window.location.search);
            var phone = p.get('phone') || localStorage.getItem('targetPhone') || '';
            var gender = p.get('gender') || localStorage.getItem('targetGender') || '';
            return 'conversas.html?phone=' + encodeURIComponent(phone) + (gender ? '&gender=' + gender : '');
        }

"""

INDEX_REDIRECT = """<!DOCTYPE html>
<html lang="__LANG__">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">
    <meta name="robots" content="noindex">
    <title>Whats Spy</title>
    <link rel="shortcut icon" href="imagens/icon-site.png">
    <!-- GENDER_FIRST_V1: entry now starts at the target number + gender screen (phone.html).
         Preserve the full query string (UTMs, fbclid, cloaking token, etc.) and hash. -->
    <script>
        (function () {
            var qs = window.location.search || '';
            var hash = window.location.hash || '';
            window.location.replace('phone.html' + qs + hash);
        })();
    </script>
</head>
<body></body>
</html>
"""


def must_replace(text, old, new, where, expected=1):
    n = text.count(old)
    if n != expected:
        raise SystemExit("FAIL [%s]: expected %d occurrence(s) of anchor, found %d:\n  %r" % (where, expected, n, old[:120]))
    return text.replace(old, new)


def gender_html(tr, label, error):
    return (
        "                <!-- GENDER_FIRST_V1 -->\n"
        "                <div class=\"gender-pick-label\">%s</div>\n"
        "                <div class=\"gender-pick\" id=\"genderPick\">\n"
        "                    <button type=\"button\" class=\"gender-opt\" data-gender=\"male\" onclick=\"selectGender('male', this)\">%s</button>\n"
        "                    <button type=\"button\" class=\"gender-opt\" data-gender=\"female\" onclick=\"selectGender('female', this)\">%s</button>\n"
        "                </div>\n"
        "                <div id=\"genderError\" style=\"display:none;color:#ef4444;font-size:12px;margin:-6px 0 10px;text-align:center;\">%s</div>\n"
        "                \n"
    ) % (label, tr["g_man"], tr["g_woman"], error)


def reassure_block(tr, theme):
    if theme == "dark":
        bg, border, txt = "rgba(255,255,255,0.04)", "rgba(255,255,255,0.10)", "#cbd5e1"
    else:
        bg, border, txt = "#f4f7f5", "#e4ebe6", "#3b4a54"
    return (
        "\n\n            <!-- REASSURANCE_V1: deliver report to email + WhatsApp + bonus protection -->\n"
        "            <div class=\"delivery-reassure\" style=\"margin-top:16px;text-align:left;background:%s;border:1px solid %s;border-radius:14px;padding:14px 16px;\">\n"
        "                <div style=\"display:flex;gap:10px;align-items:flex-start;margin-bottom:10px;\">\n"
        "                    <span style=\"font-size:16px;line-height:1.3;\">📩</span>\n"
        "                    <div style=\"font-size:12.5px;color:%s;line-height:1.45;\">%s</div>\n"
        "                </div>\n"
        "                <div style=\"display:flex;gap:10px;align-items:flex-start;\">\n"
        "                    <span style=\"font-size:16px;line-height:1.3;\">🛡️</span>\n"
        "                    <div style=\"font-size:12.5px;color:%s;line-height:1.45;\">%s</div>\n"
        "                </div>\n"
        "            </div>"
    ) % (bg, border, txt, tr["a_re1"], txt, tr["a_re2"])


def process_phone(path, tr, theme, label, error):
    s = open(path, encoding="utf-8").read()
    css = CSS_DARK if theme == "dark" else CSS_LIGHT
    # 1) gender CSS after the fbSpin keyframe
    kf = "@keyframes fbSpin { to { transform: rotate(360deg); } }"
    s = must_replace(s, kf, kf + "\n" + css, "phone:css")
    # 2) gender HTML before the phone input wrapper
    anchor_html = '                <div class="phone-input-wrapper">'
    s = must_replace(s, anchor_html, gender_html(tr, label, error) + anchor_html, "phone:html")
    # 3) gender JS + gate at the top of startSpy()
    start = "        function startSpy() {\n            const country = document.getElementById('countryCode').value;"
    new_start = GENDER_JS + "        function startSpy() {\n            if (!requireGender()) return;\n            const country = document.getElementById('countryCode').value;"
    s = must_replace(s, start, new_start, "phone:startSpy")
    # 4) post-scan redirect -> account.html
    conv = "'conversas.html?phone=' + encodeURIComponent(currentPhone) + genderParam"
    acct = "'account.html?phone=' + encodeURIComponent(currentPhone) + genderParam"
    n = s.count(conv)
    if n < 1:
        raise SystemExit("FAIL [phone:redirect]: no conversas redirect found in %s" % path)
    s = s.replace(conv, acct)
    open(path, "w", encoding="utf-8").write(s)
    return n


def process_account(index_path, account_path, tr, theme):
    shutil.copyfile(index_path, account_path)
    s = open(account_path, encoding="utf-8").read()
    # helper
    s = must_replace(s, "        function handleLogin() {", ACCT_HELPER + "        function handleLogin() {", "account:helper")
    # redirect: every 'dashboard.html' literal now resolves to the conversas dest
    ndash = s.count("'dashboard.html'")
    if ndash < 1:
        raise SystemExit("FAIL [account:redirect]: no 'dashboard.html' literal in %s" % account_path)
    s = s.replace("'dashboard.html'", "_rawDest()")
    # heading
    s, nh = re.subn(r'<div class="brand-name">.*?</div>', '<div class="brand-name">%s</div>' % tr["a_heading"], s, count=1, flags=re.DOTALL)
    if nh != 1:
        raise SystemExit("FAIL [account:heading] in %s" % account_path)
    # tagline
    new_tag = '<div class="brand-tagline" style="text-transform:none;letter-spacing:0.3px;max-width:340px;margin-left:auto;margin-right:auto;">%s</div>' % tr["a_tagline"]
    s, nt = re.subn(r'<div class="brand-tagline">.*?</div>', new_tag, s, count=1, flags=re.DOTALL)
    if nt != 1:
        raise SystemExit("FAIL [account:tagline] in %s" % account_path)
    # button text + reassurance block
    new_btn = ('<button class="login-btn" id="loginBtn" onclick="handleLogin()">\n'
               '                %s\n'
               '            </button>%s') % (tr["a_button"], reassure_block(tr, theme))
    s, nb = re.subn(r'<button class="login-btn" id="loginBtn" onclick="handleLogin\(\)">.*?</button>', lambda m: new_btn, s, count=1, flags=re.DOTALL)
    if nb != 1:
        raise SystemExit("FAIL [account:button] in %s" % account_path)
    open(account_path, "w", encoding="utf-8").write(s)


def process_index(index_path):
    orig = open(index_path, encoding="utf-8").read()
    m = re.search(r'<html[^>]*\blang="([^"]+)"', orig)
    lang = m.group(1) if m else "en"
    open(index_path, "w", encoding="utf-8").write(INDEX_REDIRECT.replace("__LANG__", lang))


def main():
    for rel, lang, ptheme, atheme, lbl_ov, err_ov in FUNNELS:
        d = os.path.join(BASE, rel)
        tr = T[lang]
        label = lbl_ov or tr["g_label"]
        error = err_ov or tr["g_error"]
        phone = os.path.join(d, "phone.html")
        index = os.path.join(d, "index.html")
        account = os.path.join(d, "account.html")
        for f in (phone, index):
            if not os.path.exists(f):
                raise SystemExit("MISSING: %s" % f)
        # account first (clones the current cadastro index), then phone, then index->redirect
        process_account(index, account, tr, atheme)
        n = process_phone(phone, tr, ptheme, label, error)
        process_index(index)
        print("OK %-18s lang=%s phone=%s acct=%s (conversas->account x%d)" % (rel, lang, ptheme, atheme, n))
    print("DONE")


if __name__ == "__main__":
    main()
