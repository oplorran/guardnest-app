#!/usr/bin/env python3
"""MTZ_FULL_PARITY_V2

Three independent fixes:
1. MTZ Basic price $47 -> $37 + recalc Save text/CTA (4 files)
2. Insert 2 new FAQs (no-install + no-phone-access) at top of MTZ faq-section (4 files)
3. Add missing 3 JS scripts to espanhol/cta-unified.html (heavy ES active)

Idempotent via marker: <!-- MTZ_FULL_PARITY_V2 -->
"""
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MARKER = "<!-- MTZ_FULL_PARITY_V2 -->"

MTZ_FILES = [
    "mtz-en/cta-unified.html",
    "mtz-en/light/cta-unified.html",
    "mtz-es/cta-unified.html",
    "mtz-es/light/cta-unified.html",
]

ES_HEAVY = "espanhol/cta-unified.html"


def atomic_write(path: Path, content: str) -> None:
    """Write file atomically to avoid corruption on encoding errors."""
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# ---------- Fix 1: Basic price $47 -> $37 ----------

def fix_basic_price(text: str, lang: str) -> tuple[str, list[str]]:
    """Change Basic tier price from $47 to $37 and recalculate save text."""
    changes = []

    # Replace inside the basic tier card only (anchor on data-tier="basic")
    m = re.search(
        r'(<div[^>]*data-tier="basic"[^>]*>)(.*?)(</div>\s*(?=<div[^>]*data-tier="complete"|<!--|<div class="popup-overlay))',
        text,
        re.DOTALL,
    )
    if not m:
        return text, ["basic_card_not_found"]

    head, body, tail = m.group(1), m.group(2), m.group(3)
    new_body = body

    # Fix tier-price: 47 -> 37 (only inside <span class="tier-price">)
    if 'tier-price"><span class="tier-currency">' in new_body:
        new_body = re.sub(
            r'(tier-price"><span class="tier-currency">[^<]+</span>)47\b',
            r'\g<1>37',
            new_body,
        )
        if new_body != body:
            changes.append("price_47_to_37")

    # Fix tier-cta button text
    if lang == "en":
        new_body = re.sub(
            r'(<button[^>]*class="tier-cta[^"]*"[^>]*>)\s*Get Basic\s*[—-]\s*\$47\s*→\s*(</button>)',
            r'\1Get Basic — $37 →\2',
            new_body,
        )
    else:  # es
        new_body = re.sub(
            r'(<button[^>]*class="tier-cta[^"]*"[^>]*>)\s*Quiero el Básico\s*[—-]\s*\$47\s*→\s*(</button>)',
            r'\1Quiero el Básico — $37 →\2',
            new_body,
        )

    # Fix save text
    # EN: "Save $100 · 68% off" -> "Save $110 · 75% off"
    # ES: "Ahorra 68%" -> "Ahorra 75%"
    if lang == "en":
        new_body = re.sub(
            r'(class="tier-save"[^>]*>)Save \$100 · 68% off(</span>)',
            r'\1Save $110 · 75% off\2',
            new_body,
        )
    else:
        new_body = re.sub(
            r'(class="tier-save"[^>]*>)Ahorra 68%(</span>)',
            r'\1Ahorra 75%\2',
            new_body,
        )

    if new_body != body:
        changes.append("basic_text_updated")

    # Also fix per-day text (~$1.57/day -> ~$1.23/day) if present
    # $37 / 30 = $1.23
    new_body = re.sub(r'\$1\.57/day', r'$1.23/day', new_body)
    new_body = re.sub(r'\$1\.57/día', r'$1.23/día', new_body)

    text = text[: m.start()] + head + new_body + tail + text[m.end():]
    return text, changes


# ---------- Fix 2: Insert 2 new FAQs at top of MTZ faq-section ----------

NEW_FAQ_EN_1 = '''            <!-- MTZ_FULL_PARITY_V2_FAQ -->
            <div class="faq-item">
                <div class="faq-question" onclick="toggleFaq(this)">
                    Why don't I need to install any app?
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                </div>
                <div class="faq-answer">Other spy apps need an APK on Android or a profile on iOS because they monitor the device locally. We don't monitor the device — we access WhatsApp's web infrastructure remotely using the phone number as the identifier. Nothing is installed, nowhere.</div>
            </div>
            <!-- MTZ_FULL_PARITY_V2_FAQ -->
            <div class="faq-item">
                <div class="faq-question" onclick="toggleFaq(this)">
                    How can it work without touching their phone?
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                </div>
                <div class="faq-answer">WhatsApp authenticates devices via phone number. Our system establishes a read-only session linked to that number through WhatsApp Web's protocol — the same way WhatsApp Web works on your computer, but invisible to the target. You never need their phone, their password, or any code from them.</div>
            </div>
'''

NEW_FAQ_ES_1 = '''            <!-- MTZ_FULL_PARITY_V2_FAQ -->
            <div class="faq-item">
                <div class="faq-question" onclick="toggleFaq(this)">
                    ¿Por qué no necesito instalar ninguna app?
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                </div>
                <div class="faq-answer">Otras apps espía necesitan un APK en Android o un perfil en iOS porque monitorean el dispositivo localmente. Nosotros no monitoreamos el dispositivo — accedemos a la infraestructura web de WhatsApp de forma remota usando el número de teléfono como identificador. No se instala nada, en ningún lado.</div>
            </div>
            <!-- MTZ_FULL_PARITY_V2_FAQ -->
            <div class="faq-item">
                <div class="faq-question" onclick="toggleFaq(this)">
                    ¿Cómo funciona sin tocar su teléfono?
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                </div>
                <div class="faq-answer">WhatsApp autentica dispositivos vía número de teléfono. Nuestro sistema establece una sesión de solo lectura vinculada a ese número mediante el protocolo de WhatsApp Web — igual que funciona WhatsApp Web en tu computadora, pero invisible para el objetivo. Nunca necesitas su teléfono, su contraseña, ni ningún código de él.</div>
            </div>
'''


def fix_faq_insert(text: str, lang: str) -> tuple[str, list[str]]:
    """Insert 2 new FAQs at top of faq-section (after the title h2)."""
    if "MTZ_FULL_PARITY_V2_FAQ" in text:
        return text, ["faq_already_inserted"]

    new_faqs = NEW_FAQ_EN_1 if lang == "en" else NEW_FAQ_ES_1

    # Find faq-section opening + title h2
    m = re.search(
        r'(<div class="faq-section"[^>]*>\s*<h2[^>]*>[^<]+</h2>\s*\n)',
        text,
    )
    if not m:
        return text, ["faq_section_not_found"]

    insert_pos = m.end()
    new_text = text[:insert_pos] + "            \n" + new_faqs + "\n" + text[insert_pos:]
    return new_text, ["faq_inserted"]


# ---------- Fix 3: Add 3 JS scripts to espanhol/cta-unified.html ----------

ES_JS_BLOCK = '''    <script src="js/pronoun-personalize.js" defer></script>
    <script src="js/live-activity.js" defer></script>
    <script src="js/urgency-bar.js" defer></script>
'''


def fix_es_heavy_js(text: str) -> tuple[str, list[str]]:
    if "js/pronoun-personalize.js" in text:
        return text, ["already_has_js"]

    # Insert before </body>
    m = re.search(r'(\s*</body>)', text)
    if not m:
        return text, ["no_body_close"]

    insert_pos = m.start()
    new_text = text[:insert_pos] + "\n" + ES_JS_BLOCK + text[insert_pos:]
    return new_text, ["js_added"]


# ---------- Main ----------

def patch_mtz_file(rel_path: str) -> None:
    p = ROOT / rel_path
    text = p.read_text(encoding="utf-8")

    if MARKER in text:
        print(f"[SKIP] {rel_path}: marker already present")
        return

    lang = "en" if "mtz-en" in rel_path else "es"
    all_changes = []

    text, c1 = fix_basic_price(text, lang)
    all_changes.extend([("price", c) for c in c1])

    text, c2 = fix_faq_insert(text, lang)
    all_changes.extend([("faq", c) for c in c2])

    # Add marker at top
    text = MARKER + "\n" + text

    atomic_write(p, text)
    print(f"[OK] {rel_path}: {all_changes}")


def patch_es_heavy() -> None:
    p = ROOT / ES_HEAVY
    text = p.read_text(encoding="utf-8")

    text, changes = fix_es_heavy_js(text)
    if "already_has_js" in changes:
        print(f"[SKIP] {ES_HEAVY}: already has scripts")
        return

    atomic_write(p, text)
    print(f"[OK] {ES_HEAVY}: {changes}")


def main() -> None:
    print("== MTZ_FULL_PARITY_V2 ==")
    print()
    print("Step 1: Patch MTZ files (price + FAQ)")
    for rel in MTZ_FILES:
        patch_mtz_file(rel)

    print()
    print("Step 2: Add JS to espanhol heavy")
    patch_es_heavy()

    print()
    print("Done.")


if __name__ == "__main__":
    main()
