#!/usr/bin/env python3
"""GENDER_FIRST_V1: add the hook headline (hero) on the phone.html entry screen,
matching the mtz funnel. Theme-aware colors, per-language copy, inline styles
(template-agnostic). Idempotent: skips files that already have the headline.
"""
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (relative dir, lang, theme)
FUNNELS = [
    ("ingles",         "en", "dark"),
    ("ingles/light",   "en", "light"),
    ("espanhol",       "es", "dark"),
    ("espanhol/light", "es", "light"),
    ("portugues",      "pt", "light"),
    ("portugues/light","pt", "dark"),
    ("frances",        "fr", "dark"),
    ("frances/light",  "fr", "dark"),
]

COPY = {
    "en": ("Discover the truth hidden in their WhatsApp",
           "Recover deleted messages, hidden chats and secret contacts — in under a minute, 100% anonymous."),
    "es": ("Descubre la verdad oculta en su WhatsApp",
           "Recupera mensajes eliminados, chats ocultos y contactos secretos — en menos de un minuto, 100% anónimo."),
    "pt": ("Descubra a verdade escondida no WhatsApp dele(a)",
           "Recupere mensagens apagadas, conversas ocultas e contatos secretos — em menos de um minuto, 100% anônimo."),
    "fr": ("Découvrez la vérité cachée dans son WhatsApp",
           "Récupérez les messages supprimés, les conversations cachées et les contacts secrets — en moins d'une minute, 100% anonyme."),
}

ANCHOR = '            <div class="phone-section">'


def hero(lang, theme):
    head, sub = COPY[lang]
    head_color = "#ffffff" if theme == "dark" else "#111827"
    sub_color = "#9ca3af" if theme == "dark" else "#6b7280"
    return (
        "            <!-- GENDER_FIRST_V1: hook headline (matches mtz) -->\n"
        "            <div class=\"hero-head\" style=\"text-align:center;margin:4px 0 18px;\">\n"
        "                <h1 style=\"font-size:clamp(22px,6vw,26px);line-height:1.2;font-weight:800;letter-spacing:-0.5px;color:%s;margin:0 0 8px;\">%s</h1>\n"
        "                <p style=\"font-size:14px;line-height:1.45;color:%s;margin:0 auto;max-width:340px;\">%s</p>\n"
        "            </div>\n"
    ) % (head_color, head, sub_color, sub)


def main():
    for rel, lang, theme in FUNNELS:
        path = os.path.join(BASE, rel, "phone.html")
        s = open(path, encoding="utf-8").read()
        if "GENDER_FIRST_V1: hook headline" in s:
            print("SKIP (already has headline)", rel)
            continue
        n = s.count(ANCHOR)
        if n != 1:
            raise SystemExit("FAIL %s: anchor count=%d" % (rel, n))
        s = s.replace(ANCHOR, hero(lang, theme) + ANCHOR, 1)
        open(path, "w", encoding="utf-8").write(s)
        print("OK %-18s lang=%s theme=%s" % (rel, lang, theme))
    print("DONE")


if __name__ == "__main__":
    main()
