#!/usr/bin/env python3
"""
OBJECTION_BREAKERS_V1
Insere secao "Why we're different" com 4 icon cards quebrando as objecoes
mais fortes de quem ja foi queimado por concorrentes:
  1) No app to install (vs mSpy/FlexiSpy)
  2) No phone access needed (100% remote)
  3) Invisible (no notification on target's device)
  4) 60-day money back if it doesnt work (vs scammed before)

Posicao: antes do pricing-section (logo apos a div fechada do
testimonials-section / vt-video-testimonials).

Aplicado em EN+ES heavy+light (4 arquivos).
Idempotente via marker OBJECTION_BREAKERS_V1.
"""
import re, sys, os, tempfile
from pathlib import Path

def atomic_write_text(path: Path, data: str):
    """Write to a temp file in same dir, then rename. Avoids truncation on error."""
    encoded = data.encode("utf-8")  # raises BEFORE touching original file
    fd, tmp = tempfile.mkstemp(prefix=".tmp_" + path.name + "_", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
        os.replace(tmp, str(path))
    except Exception:
        try: os.unlink(tmp)
        except OSError: pass
        raise

ROOT = Path(__file__).resolve().parent.parent

LOCALES = {
    "en": {
        "files": ["ingles/cta-unified.html", "ingles/light/cta-unified.html"],
        "title": "Why we're different from everything you've tried",
        "subtitle": "Built for people who've been burned by spy apps that didn't work.",
        "cards": [
            ("\U0001F4F1", "No app to install", "No APK, no jailbreak, no root. Just the phone number."),
            ("\U0001F513", "No phone access needed", "You'll never touch their device. 100% remote."),
            ("\U0001F47B", "Completely invisible", "No notification. No \u201cnew device connected.\u201d They never find out."),
            ("\U0001F4B0", "Burned before? 60-day refund", "If you don't get clear answers, we refund every cent. No questions."),
        ],
    },
    "es": {
        "files": ["espanhol/cta-unified.html", "espanhol/light/cta-unified.html"],
        "title": "Por qu\u00e9 somos diferentes de todo lo que probaste",
        "subtitle": "Hecho para quienes ya fueron estafados por apps espia que no funcionaron.",
        "cards": [
            ("\U0001F4F1", "Sin app que instalar", "Sin APK, sin jailbreak, sin root. Solo el n\u00famero."),
            ("\U0001F513", "Sin tocar su tel\u00e9fono", "No tocas su dispositivo. 100% remoto."),
            ("\U0001F47B", "Totalmente invisible", "Sin notificaci\u00f3n. Sin \u201cnuevo dispositivo conectado.\u201d Nunca lo descubre."),
            ("\U0001F4B0", "\u00bfTe estafaron antes? Reembolso 60 d\u00edas", "Si no obtienes respuestas claras, te devolvemos cada centavo. Sin preguntas."),
        ],
    },
}

CSS_BLOCK = """<style>
/* OBJECTION_BREAKERS_V1 */
.objection-breakers {
    margin: 8px 8px 24px;
    padding: 18px 14px 16px;
    background: linear-gradient(135deg, rgba(34,197,94,0.06), rgba(34,197,94,0.02));
    border: 1px solid rgba(34,197,94,0.18);
    border-radius: 14px;
}
.ob-title {
    text-align: center;
    color: #fff;
    font-size: 16px;
    font-weight: 700;
    margin: 0 0 4px;
    letter-spacing: 0.1px;
    line-height: 1.25;
}
.ob-sub {
    text-align: center;
    color: rgba(255,255,255,0.55);
    font-size: 12.5px;
    margin: 0 0 14px;
    line-height: 1.35;
}
.ob-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
}
.ob-card {
    background: rgba(0,0,0,0.25);
    border: 1px solid rgba(255,255,255,0.06);
    border-radius: 11px;
    padding: 12px 10px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-height: 92px;
}
.ob-icon {
    font-size: 22px;
    line-height: 1;
    margin-bottom: 4px;
}
.ob-headline {
    color: #22c55e;
    font-size: 13px;
    font-weight: 700;
    line-height: 1.2;
    margin: 0;
}
.ob-text {
    color: rgba(255,255,255,0.72);
    font-size: 11.5px;
    line-height: 1.35;
    margin: 0;
}
body.theme-light .objection-breakers {
    background: linear-gradient(135deg, rgba(34,197,94,0.10), rgba(34,197,94,0.03));
    border-color: rgba(34,197,94,0.30);
}
body.theme-light .ob-title { color: #1f2937; }
body.theme-light .ob-sub { color: #6b7280; }
body.theme-light .ob-card {
    background: #ffffff;
    border-color: rgba(0,0,0,0.06);
}
body.theme-light .ob-headline { color: #16a34a; }
body.theme-light .ob-text { color: #4b5563; }
@media (min-width: 600px) {
    .ob-grid { grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .ob-card { min-height: 110px; }
}
</style>"""

def build_html(locale: dict) -> str:
    cards_html = []
    for icon, head, text in locale["cards"]:
        cards_html.append(
            f'                <div class="ob-card">\n'
            f'                    <div class="ob-icon">{icon}</div>\n'
            f'                    <h4 class="ob-headline">{head}</h4>\n'
            f'                    <p class="ob-text">{text}</p>\n'
            f'                </div>'
        )
    return f"""<!-- OBJECTION_BREAKERS_V1 -->
        <div class="objection-breakers">
            <h3 class="ob-title">{locale["title"]}</h3>
            <p class="ob-sub">{locale["subtitle"]}</p>
            <div class="ob-grid">
{chr(10).join(cards_html)}
            </div>
        </div>
        <!-- /OBJECTION_BREAKERS_V1 -->
"""

# Anchor: insert RIGHT BEFORE the pricing section.
# Pricing section opens with: <!-- Pricing --> then <div class="pricing-section" id="pricing">
PRICING_ANCHOR = '<!-- Pricing -->\n        <div class="pricing-section" id="pricing">'

# CSS goes before </head>
CSS_ANCHOR = "</head>"

def patch_file(path: Path, locale: dict) -> str:
    txt = path.read_text(encoding="utf-8")
    if "OBJECTION_BREAKERS_V1" in txt:
        return "skip-already-applied"

    # 1) Inject CSS before </head>
    if CSS_ANCHOR not in txt:
        return "skip-no-head"
    txt = txt.replace(CSS_ANCHOR, CSS_BLOCK + "\n" + CSS_ANCHOR, 1)

    # 2) Inject HTML right before pricing section
    if PRICING_ANCHOR not in txt:
        return "skip-no-pricing-anchor"
    html_block = build_html(locale)
    txt = txt.replace(PRICING_ANCHOR, html_block + "        " + PRICING_ANCHOR, 1)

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
