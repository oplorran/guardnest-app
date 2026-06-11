#!/usr/bin/env python3
"""GENDER_FIRST_V1 reorder for the OLD-template light funnels (portugues/light, frances/light).

These use a different/older phone.html that forwards to cta-unified.html (no separate
conversas step) and has no fbSpin keyframe. We inject the gender selector via an inline
<style> block (template-agnostic) and keep each funnel's original post-scan destination.
"""
import os
import re
import shutil

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (relative dir, lang, theme, gender_label, gender_error)
FUNNELS = [
    ("frances", "fr", "dark", "Qui voulez-vous vérifier ?", "Veuillez sélectionner qui vérifier"),
]

T = {
    "pt": {
        "g_man": "👨 Um Homem", "g_woman": "👩 Uma Mulher",
        "a_heading": "Seu relatório está pronto",
        "a_tagline": "Crie sua conta gratuita para ver as conversas recuperadas deste número.",
        "a_button": "Ver Conversas Recuperadas",
        "a_re1": "<strong>Relatório completo enviado para seu e-mail e WhatsApp</strong> — conversas recuperadas, mensagens apagadas, fotos e mídias, prontos para abrir quando quiser.",
        "a_re2": "<strong>Bônus GRÁTIS — Proteção Anti-Espião</strong> ativada no seu número, impedindo que qualquer pessoa escaneie ou monitore seu WhatsApp.",
    },
    "fr": {
        "g_man": "👨 Un Homme", "g_woman": "👩 Une Femme",
        "a_heading": "Votre rapport est prêt",
        "a_tagline": "Créez votre compte gratuit pour voir les conversations récupérées de ce numéro.",
        "a_button": "Voir les Conversations Récupérées",
        "a_re1": "<strong>Rapport complet envoyé à votre e-mail et WhatsApp</strong> — conversations récupérées, messages supprimés, photos et médias, prêts à consulter à tout moment.",
        "a_re2": "<strong>Bonus GRATUIT — Protection Anti-Espion</strong> activée sur votre numéro, empêchant quiconque de scanner ou surveiller votre WhatsApp.",
    },
}

CSS_DARK = """.gender-pick-label{font-size:13px;font-weight:600;color:#9ca3af;text-align:center;margin:0 0 8px;}
.gender-pick{display:flex;gap:10px;margin:0 0 14px;}
.gender-opt{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:14px 10px;border:2px solid rgba(255,255,255,0.14);border-radius:14px;background:rgba(255,255,255,0.04);color:#e5e7eb;font-size:15px;font-weight:700;font-family:inherit;cursor:pointer;transition:all .2s ease;}
.gender-opt:hover{border-color:rgba(34,197,94,0.5);}
.gender-opt.selected{border-color:#16a34a;background:rgba(34,197,94,0.12);color:#86efac;box-shadow:0 0 0 3px rgba(34,197,94,0.15);}"""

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
        raise SystemExit("FAIL [%s]: expected %d, found %d: %r" % (where, expected, n, old[:120]))
    return text.replace(old, new)


def gender_html(tr, label, error):
    return (
        "                <!-- GENDER_FIRST_V1 -->\n"
        "                <style>\n" + CSS_DARK + "\n                </style>\n"
        "                <div class=\"gender-pick-label\">%s</div>\n"
        "                <div class=\"gender-pick\" id=\"genderPick\">\n"
        "                    <button type=\"button\" class=\"gender-opt\" data-gender=\"male\" onclick=\"selectGender('male', this)\">%s</button>\n"
        "                    <button type=\"button\" class=\"gender-opt\" data-gender=\"female\" onclick=\"selectGender('female', this)\">%s</button>\n"
        "                </div>\n"
        "                <div id=\"genderError\" style=\"display:none;color:#ef4444;font-size:12px;margin:-6px 0 10px;text-align:center;\">%s</div>\n"
        "                \n"
    ) % (label, tr["g_man"], tr["g_woman"], error)


def reassure_block(tr):
    bg, border, txt = "rgba(255,255,255,0.04)", "rgba(255,255,255,0.10)", "#cbd5e1"
    return (
        "\n\n            <!-- REASSURANCE_V1 -->\n"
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


def detect_target(phone_src):
    for t in ("conversas.html", "cta-unified.html"):
        if ("'" + t + "?phone=' + encodeURIComponent(currentPhone) + genderParam") in phone_src:
            return t
    raise SystemExit("FAIL: could not detect post-scan target")


def process_phone(path, tr, label, error):
    s = open(path, encoding="utf-8").read()
    target = detect_target(s)
    anchor_html = '                <div class="phone-input-wrapper">'
    s = must_replace(s, anchor_html, gender_html(tr, label, error) + anchor_html, "phone:html")
    start = "        function startSpy() {\n            const country = document.getElementById('countryCode').value;"
    new_start = GENDER_JS + "        function startSpy() {\n            if (!requireGender()) return;\n            const country = document.getElementById('countryCode').value;"
    s = must_replace(s, start, new_start, "phone:startSpy")
    conv = "'%s?phone=' + encodeURIComponent(currentPhone) + genderParam" % target
    acct = "'account.html?phone=' + encodeURIComponent(currentPhone) + genderParam"
    n = s.count(conv)
    s = s.replace(conv, acct)
    open(path, "w", encoding="utf-8").write(s)
    return target, n


def process_account(index_path, account_path, tr, target):
    shutil.copyfile(index_path, account_path)
    s = open(account_path, encoding="utf-8").read()
    helper = (
        "        /* GENDER_FIRST_V1: runs AFTER the scan; forward to the original next step carrying phone+gender */\n"
        "        function _rawDest() {\n"
        "            var p = new URLSearchParams(window.location.search);\n"
        "            var phone = p.get('phone') || localStorage.getItem('targetPhone') || '';\n"
        "            var gender = p.get('gender') || localStorage.getItem('targetGender') || '';\n"
        "            return '%s?phone=' + encodeURIComponent(phone) + (gender ? '&gender=' + gender : '');\n"
        "        }\n\n"
    ) % target
    s = must_replace(s, "        function handleLogin() {", helper + "        function handleLogin() {", "account:helper")
    if s.count("'dashboard.html'") < 1:
        raise SystemExit("FAIL [account:redirect] no dashboard literal in %s" % account_path)
    s = s.replace("'dashboard.html'", "_rawDest()")
    s, nh = re.subn(r'<div class="brand-name">.*?</div>', '<div class="brand-name">%s</div>' % tr["a_heading"], s, count=1, flags=re.DOTALL)
    s, nt = re.subn(r'<div class="brand-tagline">.*?</div>',
                    '<div class="brand-tagline" style="text-transform:none;letter-spacing:0.3px;max-width:340px;margin-left:auto;margin-right:auto;">%s</div>' % tr["a_tagline"],
                    s, count=1, flags=re.DOTALL)
    new_btn = ('<button class="login-btn" id="loginBtn" onclick="handleLogin()">\n'
               '                %s\n'
               '            </button>%s') % (tr["a_button"], reassure_block(tr))
    s, nb = re.subn(r'<button class="login-btn" id="loginBtn" onclick="handleLogin\(\)">.*?</button>', lambda m: new_btn, s, count=1, flags=re.DOTALL)
    if not (nh == nt == nb == 1):
        raise SystemExit("FAIL [account:copy] heading=%d tagline=%d button=%d in %s" % (nh, nt, nb, account_path))
    open(account_path, "w", encoding="utf-8").write(s)


def process_index(index_path):
    orig = open(index_path, encoding="utf-8").read()
    m = re.search(r'<html[^>]*\blang="([^"]+)"', orig)
    lang = m.group(1) if m else "en"
    open(index_path, "w", encoding="utf-8").write(INDEX_REDIRECT.replace("__LANG__", lang))


def main():
    for rel, lang, theme, label, error in FUNNELS:
        d = os.path.join(BASE, rel)
        tr = T[lang]
        phone = os.path.join(d, "phone.html")
        index = os.path.join(d, "index.html")
        account = os.path.join(d, "account.html")
        target, n = process_phone(phone, tr, label, error)
        process_account(index, account, tr, target)
        process_index(index)
        print("OK %-16s lang=%s target=%s (x%d)" % (rel, lang, target, n))
    print("DONE")


if __name__ == "__main__":
    main()
