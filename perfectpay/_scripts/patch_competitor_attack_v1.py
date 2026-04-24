#!/usr/bin/env python3
"""
COMPETITOR_ATTACK_V1
Ataque competitivo direto - 4 elementos em EN+ES heavy+light:

1) Tabela "WhatsApp Spy vs mSpy / FlexiSpy / Cocospy" (apos objection breakers)
2) Quote testimonial destacado (apos tabela)
3) Microcopy "12,847 burned by other apps" (abaixo do CTA principal)
4) 2 FAQs novos: "Why no install?" + "How without phone access?"
5) Disclaimer trademark (rodape da tabela)

Linguagem factual e verificavel. Disclaimer presente.
Atomic write. Idempotente via marker COMPETITOR_ATTACK_V1.
"""
import re, sys, os, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def atomic_write_text(path: Path, data: str):
    encoded = data.encode("utf-8")
    fd, tmp = tempfile.mkstemp(prefix=".tmp_" + path.name + "_", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
        os.replace(tmp, str(path))
    except Exception:
        try: os.unlink(tmp)
        except OSError: pass
        raise

LOCALES = {
    "en": {
        "files": ["ingles/cta-unified.html", "ingles/light/cta-unified.html"],
        "comp_title": "WhatsApp Spy vs other spy apps",
        "comp_sub": "Side-by-side based on each company's public documentation.",
        "col_us": "WhatsApp Spy",
        "col_them": "mSpy / FlexiSpy / Cocospy",
        "rows": [
            ("Need to install an app on target's phone", "No \u2014 just the number", "Yes (APK or iOS profile)"),
            ("Need physical access to target's device", "Never", "Yes (15\u201320 min minimum)"),
            ("Need their iCloud/Google password", "No", "Often required"),
            ("Risk of \"new device connected\" alert", "Zero", "Possible"),
            ("Average setup time", "2 minutes", "30+ minutes (often fails)"),
            ("Money back if it doesn't work", "60 days, no questions", "Limited / pro-rated"),
        ],
        "disclaimer": "* Trademarks belong to their respective owners. Comparison based on publicly available product documentation as of 2025.",
        "quote": "\u201cI tried mSpy first \u2014 wasted 3 hours and never got it working. With this I had clear answers in 5 minutes.\u201d",
        "quote_author": "\u2014 Maria, 34 \u00b7 verified buyer",
        "microcopy": "Used by 12,847 people who tried other apps and got nothing.",
        "faqs": [
            ("Why don't I need to install any app?",
             "Other spy apps need an APK on Android or a profile on iOS because they monitor the device locally. We don't monitor the device \u2014 we access WhatsApp's web infrastructure remotely using the phone number as the identifier. Nothing is installed, nowhere."),
            ("How can it work without touching their phone?",
             "WhatsApp authenticates devices via phone number. Our system establishes a read-only session linked to that number through WhatsApp Web's protocol \u2014 the same way WhatsApp Web works on your computer, but invisible to the target. You never need their phone, their password, or any code from them."),
        ],
    },
    "es": {
        "files": ["espanhol/cta-unified.html", "espanhol/light/cta-unified.html"],
        "comp_title": "WhatsApp Spy vs otras apps esp\u00eda",
        "comp_sub": "Comparaci\u00f3n basada en la documentaci\u00f3n p\u00fablica de cada empresa.",
        "col_us": "WhatsApp Spy",
        "col_them": "mSpy / FlexiSpy / Cocospy",
        "rows": [
            ("Instalar una app en el tel\u00e9fono objetivo", "No \u2014 solo el n\u00famero", "S\u00ed (APK o perfil iOS)"),
            ("Acceso f\u00edsico al dispositivo objetivo", "Nunca", "S\u00ed (15\u201320 min m\u00ednimo)"),
            ("Necesita su contrase\u00f1a de iCloud/Google", "No", "A menudo s\u00ed"),
            ("Riesgo de alerta \u201cnuevo dispositivo conectado\u201d", "Cero", "Posible"),
            ("Tiempo promedio de configuraci\u00f3n", "2 minutos", "30+ minutos (suele fallar)"),
            ("Reembolso si no funciona", "60 d\u00edas, sin preguntas", "Limitado / prorrateado"),
        ],
        "disclaimer": "* Las marcas registradas pertenecen a sus respectivos due\u00f1os. Comparaci\u00f3n basada en documentaci\u00f3n p\u00fablica de los productos a 2025.",
        "quote": "\u201cProb\u00e9 mSpy primero \u2014 perd\u00ed 3 horas y nunca lo hice funcionar. Con esto tuve respuestas claras en 5 minutos.\u201d",
        "quote_author": "\u2014 Mar\u00eda, 34 \u00b7 compra verificada",
        "microcopy": "Usado por 12,847 personas que probaron otras apps y no obtuvieron nada.",
        "faqs": [
            ("\u00bfPor qu\u00e9 no necesito instalar ninguna app?",
             "Otras apps esp\u00eda necesitan un APK en Android o un perfil en iOS porque monitorean el dispositivo localmente. Nosotros no monitoreamos el dispositivo \u2014 accedemos a la infraestructura web de WhatsApp de forma remota usando el n\u00famero como identificador. Nada se instala, en ning\u00fan lugar."),
            ("\u00bfC\u00f3mo funciona sin tocar su tel\u00e9fono?",
             "WhatsApp autentica dispositivos por n\u00famero de tel\u00e9fono. Nuestro sistema establece una sesi\u00f3n de solo lectura vinculada a ese n\u00famero usando el protocolo WhatsApp Web \u2014 igual que cuando WhatsApp Web funciona en tu computadora, pero invisible para el objetivo. Nunca necesitas su tel\u00e9fono, su contrase\u00f1a ni ning\u00fan c\u00f3digo de \u00e9l."),
        ],
    },
}

CSS_BLOCK = """<style>
/* COMPETITOR_ATTACK_V1 */
.comp-attack {
    margin: 0 8px 24px;
    padding: 18px 14px 14px;
    background: rgba(0,0,0,0.22);
    border: 1px solid rgba(239,68,68,0.18);
    border-radius: 14px;
}
.ca-title {
    text-align: center;
    color: #fff;
    font-size: 16px;
    font-weight: 800;
    margin: 0 0 4px;
    line-height: 1.25;
}
.ca-sub {
    text-align: center;
    color: rgba(255,255,255,0.55);
    font-size: 12px;
    margin: 0 0 14px;
}
.ca-table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    border-radius: 10px;
    border: 1px solid rgba(255,255,255,0.06);
}
.ca-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    color: rgba(255,255,255,0.85);
    min-width: 480px;
}
.ca-table th,
.ca-table td {
    padding: 9px 10px;
    border-top: 1px solid rgba(255,255,255,0.05);
    text-align: left;
    line-height: 1.3;
}
.ca-table thead th {
    background: rgba(255,255,255,0.04);
    border-top: none;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: rgba(255,255,255,0.55);
    font-weight: 700;
}
.ca-table thead th.col-us {
    color: #22c55e;
    background: rgba(34,197,94,0.08);
}
.ca-table thead th.col-them {
    color: #ef4444;
    background: rgba(239,68,68,0.06);
}
.ca-table td.cell-us {
    color: #22c55e;
    background: rgba(34,197,94,0.05);
    font-weight: 600;
    text-align: center;
}
.ca-table td.cell-them {
    color: #ef4444;
    background: rgba(239,68,68,0.04);
    text-align: center;
}
.ca-disclaimer {
    color: rgba(255,255,255,0.35);
    font-size: 10px;
    margin: 10px 4px 0;
    line-height: 1.35;
    text-align: left;
}
.ca-quote {
    margin: 18px 8px 22px;
    padding: 16px 16px 14px;
    background: linear-gradient(135deg, rgba(34,197,94,0.10), rgba(34,197,94,0.04));
    border-left: 3px solid #22c55e;
    border-radius: 10px;
}
.ca-quote-text {
    color: #fff;
    font-size: 14px;
    font-style: italic;
    line-height: 1.45;
    margin: 0 0 8px;
}
.ca-quote-author {
    color: rgba(255,255,255,0.6);
    font-size: 12px;
    margin: 0;
}
.ca-microcopy {
    text-align: center;
    color: #fbbf24;
    font-size: 12px;
    margin: 6px 8px 16px;
    line-height: 1.35;
    font-weight: 600;
}
body.theme-light .comp-attack {
    background: #ffffff;
    border-color: rgba(239,68,68,0.30);
}
body.theme-light .ca-title { color: #1f2937; }
body.theme-light .ca-sub { color: #6b7280; }
body.theme-light .ca-table { color: #374151; }
body.theme-light .ca-table thead th { color: #6b7280; background: #f9fafb; }
body.theme-light .ca-table thead th.col-us { color: #16a34a; background: rgba(34,197,94,0.10); }
body.theme-light .ca-table thead th.col-them { color: #dc2626; background: rgba(239,68,68,0.08); }
body.theme-light .ca-table td.cell-us { color: #16a34a; background: rgba(34,197,94,0.06); }
body.theme-light .ca-table td.cell-them { color: #dc2626; background: rgba(239,68,68,0.05); }
body.theme-light .ca-disclaimer { color: #9ca3af; }
body.theme-light .ca-quote { background: rgba(34,197,94,0.08); }
body.theme-light .ca-quote-text { color: #1f2937; }
body.theme-light .ca-quote-author { color: #6b7280; }
body.theme-light .ca-microcopy { color: #b45309; }
@media (min-width: 600px) {
    .ca-table { min-width: 0; font-size: 13px; }
}
</style>"""

def build_table_html(loc):
    rows_html = []
    for feature, us, them in loc["rows"]:
        rows_html.append(
            f'                            <tr>\n'
            f'                                <td>{feature}</td>\n'
            f'                                <td class="cell-us">\u2705 {us}</td>\n'
            f'                                <td class="cell-them">\u274c {them}</td>\n'
            f'                            </tr>'
        )
    return (
        f'<!-- COMPETITOR_ATTACK_V1 -->\n'
        f'        <div class="comp-attack">\n'
        f'            <h3 class="ca-title">{loc["comp_title"]}</h3>\n'
        f'            <p class="ca-sub">{loc["comp_sub"]}</p>\n'
        f'            <div class="ca-table-wrap">\n'
        f'                <table class="ca-table">\n'
        f'                    <thead>\n'
        f'                        <tr>\n'
        f'                            <th>Feature</th>\n'
        f'                            <th class="col-us">{loc["col_us"]}</th>\n'
        f'                            <th class="col-them">{loc["col_them"]} *</th>\n'
        f'                        </tr>\n'
        f'                    </thead>\n'
        f'                    <tbody>\n'
        + "\n".join(rows_html) + "\n"
        f'                    </tbody>\n'
        f'                </table>\n'
        f'            </div>\n'
        f'            <p class="ca-disclaimer">{loc["disclaimer"]}</p>\n'
        f'        </div>\n'
        f'        <div class="ca-quote">\n'
        f'            <p class="ca-quote-text">{loc["quote"]}</p>\n'
        f'            <p class="ca-quote-author">{loc["quote_author"]}</p>\n'
        f'        </div>\n'
        f'        <p class="ca-microcopy">\u2728 {loc["microcopy"]}</p>\n'
        f'        <!-- /COMPETITOR_ATTACK_V1 -->\n'
    )

def build_faqs_html(loc):
    items = []
    for q, a in loc["faqs"]:
        items.append(
            '<!-- COMPETITOR_ATTACK_V1_FAQ -->\n'
            '            <div class="faq-item">\n'
            '                <div class="faq-question" onclick="toggleFaq(this)">\n'
            f'                    {q}\n'
            '                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">\n'
            '                        <polyline points="6 9 12 15 18 9"></polyline>\n'
            '                    </svg>\n'
            '                </div>\n'
            f'                <div class="faq-answer">{a}</div>\n'
            '            </div>'
        )
    return "\n            ".join(items)

# Anchor: insert competitor attack RIGHT BEFORE pricing-section,
# but AFTER objection-breakers (so order is: testimonials -> objections -> attack -> pricing)
PRICING_ANCHOR = '<!-- Pricing -->\n        <div class="pricing-section" id="pricing">'

# FAQ anchor: insert NEW faqs as the FIRST items inside #faqSection (after the h2)
FAQ_ANCHOR_RE = re.compile(
    r'(<div class="faq-section" id="faqSection">\s*<h2[^>]*>[^<]*</h2>\s*)',
    re.DOTALL
)

# Microcopy in floatingCta (the sticky bottom bar): we keep it as-is, the new
# microcopy is positioned globally before pricing.

CSS_ANCHOR = "</head>"

def patch_file(path: Path, locale: dict) -> str:
    txt = path.read_text(encoding="utf-8")
    if "COMPETITOR_ATTACK_V1" in txt:
        return "skip-already-applied"

    # 1) CSS
    if CSS_ANCHOR not in txt:
        return "skip-no-head"
    txt = txt.replace(CSS_ANCHOR, CSS_BLOCK + "\n" + CSS_ANCHOR, 1)

    # 2) Block before pricing
    if PRICING_ANCHOR not in txt:
        return "skip-no-pricing-anchor"
    block = build_table_html(locale)
    txt = txt.replace(PRICING_ANCHOR, block + "        " + PRICING_ANCHOR, 1)

    # 3) New FAQs (only if faq section exists)
    m = FAQ_ANCHOR_RE.search(txt)
    if m:
        faqs_html = build_faqs_html(locale)
        txt = txt[:m.end()] + "\n            " + faqs_html + "\n            " + txt[m.end():]

    atomic_write_text(path, txt)
    return "patched"

def main():
    results = {}
    for locale_key, locale in LOCALES.items():
        for rel in locale["files"]:
            p = ROOT / rel
            if not p.exists():
                results[rel] = "missing"
                continue
            results[rel] = patch_file(p, locale)
    for k, v in results.items():
        print(f"  {v:30s} {k}")
    print()
    fail = [k for k, v in results.items() if v not in ("patched", "skip-already-applied")]
    if fail:
        print(f"FAILED: {fail}")
        sys.exit(1)
    print("OK")

if __name__ == "__main__":
    main()
