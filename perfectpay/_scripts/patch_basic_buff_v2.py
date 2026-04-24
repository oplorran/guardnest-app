#!/usr/bin/env python3
"""
patch_basic_buff_v2.py — BASIC_BUFF_V2 (multilingue)

Buffa o tier Basic mantendo Complete claramente superior.
Aplica em 6 idiomas (heavy + light = 12 arquivos), respeitando textos traduzidos
e precos diferentes por mercado ($37 vs $47).

MUDANCAS no Basic (todos idiomas):
  - Anchor: -> $147 (independente do preco final)
  - Save badge: recalcula com base no novo anchor + preco
  - Tag: "30 dias/days/jours" -> "Lifetime / Vitalicio / Vitalicia / A Vie"
  - Per-day: -> "Just $X once - Lifetime access" (traduzido)
  - +2 bonuses: Photo History Backup + Daily Summary Email (traduzidos)

Complete: NAO MEXE NADA.
IDEMPOTENTE: marker BASIC_BUFF_V2.
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- BASIC_BUFF_V2: Lifetime access + 2 extra bonuses + anchor $147 -->"

# ----- per-locale config -----
# Each locale: detected by tier-card data-tier="basic" + a unique tagline string.
# We patch precisely inside the basic card range using anchored regexes.

LOCALES = {
    "en": {
        # English (heavy + light + mtz-en)
        "tagline_marker": r'For peace of mind\.',
        # Multiple historical formats: "Save $60 · 62% off" | "Save 62%" | "Save 50%"
        "save_label_re": re.compile(r'Save (?:\$\d+ · )?\d+%(?: off)?'),
        "tag_old_re": re.compile(r'30-day access · 1 number'),
        "tag_new": "Lifetime · 1 number",
        "perday_old_re": re.compile(r'<p class="tier-perday"[^>]*>≈ <strong[^>]*>\$1\.23/day</strong> for 30 days</p>'),
        "perday_new_tmpl": '<p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Just ${price} once</strong> · Lifetime access</p>',
        "bonus_label": "BONUS:",
        "bonus_value_word": "value",
        "bonus_b1": "Photo History Backup",
        "bonus_b2": "Daily Summary Email",
        "online_monitor_text": "Online Monitor 24/7",
    },
    "es": {
        # Spanish (espanhol + mtz-es)
        "tagline_marker": r'Para tu tranquilidad\.',
        "save_label_re": re.compile(r'Ahorra \d+%'),
        "tag_old_re": re.compile(r'30 días de acceso · 1 número'),
        "tag_new": "Acceso Vitalicio · 1 número",
        "perday_old_re": re.compile(r'<p class="tier-perday"[^>]*>≈ <strong[^>]*>\$\d+,\d+/día</strong> por 30 días</p>'),
        "perday_new_tmpl": '<p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Solo ${price} una vez</strong> · Acceso vitalicio</p>',
        "bonus_label": "BONO:",
        "bonus_value_word": "valor",
        "bonus_b1": "Respaldo del Historial de Fotos",
        "bonus_b2": "Resumen Diario por Email",
        "online_monitor_text": "Monitor Online 24/7",
    },
    "pt": {
        # Portuguese
        "tagline_marker": r'Para sua tranquilidade\.',
        "save_label_re": re.compile(r'Economize \d+%'),
        "tag_old_re": re.compile(r'30 dias de acesso · 1 número'),
        "tag_new": "Acesso Vitalício · 1 número",
        "perday_old_re": re.compile(r'<p class="tier-perday"[^>]*>≈ <strong[^>]*>R\$\d+,\d+/dia</strong> por 30 dias</p>'),
        "perday_new_tmpl": '<p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Apenas ${price} uma vez</strong> · Acesso vitalício</p>',
        "bonus_label": "BÔNUS:",
        "bonus_value_word": "valor",
        "bonus_b1": "Backup de Histórico de Fotos",
        "bonus_b2": "Resumo Diário por Email",
        "online_monitor_text": "Monitor Online 24/7",
    },
    "fr": {
        # French
        "tagline_marker": r'Pour votre tranquillité\.',
        "save_label_re": re.compile(r'-\d+ %'),
        "tag_old_re": re.compile(r'Accès 30 jours · 1 numéro'),
        "tag_new": "Accès à Vie · 1 numéro",
        "perday_old_re": re.compile(r'<p class="tier-perday"[^>]*>≈ <strong[^>]*>\d+,\d+ €/jour</strong> sur 30 jours</p>'),
        "perday_new_tmpl": '<p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Seulement ${price} une fois</strong> · Accès à vie</p>',
        "bonus_label": "BONUS:",
        "bonus_value_word": "valeur",
        "bonus_b1": "Sauvegarde de l'historique des photos",
        "bonus_b2": "Résumé Quotidien par Email",
        "online_monitor_text": "Moniteur en ligne 24/7",
    },
}

# Map filename -> locale key
LOCALE_OF = {
    "ingles": "en", "mtz-en": "en",
    "espanhol": "es", "mtz-es": "es",
    "portugues": "pt",
    "frances": "fr",
}


def extract_basic_card(text: str) -> tuple:
    """Returns (start_idx, end_idx, card_html) of the Basic tier card."""
    m = re.search(r'<div class="tier-card" data-tier="basic"', text)
    if not m: return None
    start = m.start()
    # Find matching end: next <div class="tier-card" or end of tier-grid
    nxt = re.search(r'<div class="tier-card[^"]*"\s+data-tier="(?!basic)', text[start + 50:])
    if not nxt:
        end = text.find("</div>", start) + 6
    else:
        end = start + 50 + nxt.start()
    return (start, end, text[start:end])


def get_basic_price(card_html: str) -> str:
    """Reads <div class="tier-price"><span class="tier-currency">$</span>37</div> -> '37'"""
    m = re.search(r'<div class="tier-price"><span class="tier-currency">\$</span>(\d+)</div>', card_html)
    return m.group(1) if m else "37"


def patch_file(path: Path, locale_key: str) -> str:
    cfg = LOCALES[locale_key]
    text = path.read_text(encoding="utf-8")
    if MARKER in text:
        return "skip (already patched)"
    bounds = extract_basic_card(text)
    if not bounds:
        return "skip (no basic card)"
    start, end, card = bounds

    price = get_basic_price(card)
    new_card = card
    changes = []

    # 1) Anchor -> $147
    new_card2, n = re.subn(
        r'<span class="tier-anchor">\$\d+</span>',
        '<span class="tier-anchor">$147</span>',
        new_card, count=1
    )
    if n: changes.append("anchor"); new_card = new_card2

    # 2) Save badge: recalc
    save_amount = 147 - int(price)
    save_pct = round((save_amount / 147) * 100)
    save_text = {
        "en": f"Save ${save_amount} · {save_pct}% off",
        "es": f"Ahorra {save_pct}%",
        "pt": f"Economize {save_pct}%",
        "fr": f"-{save_pct} %",
    }[locale_key]
    new_card2, n = cfg["save_label_re"].subn(save_text, new_card, count=1)
    if n: changes.append("save"); new_card = new_card2

    # 3) Tag
    new_card2, n = cfg["tag_old_re"].subn(cfg["tag_new"], new_card, count=1)
    if n: changes.append("tag"); new_card = new_card2

    # 4) Per-day
    perday_new = cfg["perday_new_tmpl"].replace("${price}", "$" + price if locale_key != "pt" else f"R${price}")
    new_card2, n = cfg["perday_old_re"].subn(perday_new, new_card, count=1)
    if n: changes.append("perday"); new_card = new_card2

    # 5) Insert 2 new bonuses BEFORE Online Monitor 24/7 line
    bonus_anchor_str = (
        '<li class="bonus"><span class="ico">⏱</span><span><strong>'
        + cfg["bonus_label"]
        + '</strong> '
        + cfg["online_monitor_text"]
    )
    bonus_re = re.compile('(' + re.escape(bonus_anchor_str) + ')')
    new_bonuses_html = (
        f'<li class="bonus"><span class="ico">📸</span><span><strong>{cfg["bonus_label"]}</strong> '
        f'{cfg["bonus_b1"]} '
        f'<span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($19 {cfg["bonus_value_word"]})</span></span></li>\n'
        '                        '
        f'<li class="bonus"><span class="ico">📧</span><span><strong>{cfg["bonus_label"]}</strong> '
        f'{cfg["bonus_b2"]} '
        f'<span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($15 {cfg["bonus_value_word"]})</span></span></li>\n'
        '                        '
    )
    new_card2, n = bonus_re.subn(new_bonuses_html + r'\1', new_card, count=1)
    if n: changes.append("bonuses"); new_card = new_card2

    if not changes:
        return "skip (no patterns matched)"

    new_text = text[:start] + new_card + text[end:]
    new_text = new_text.replace("<!DOCTYPE html>", f"<!DOCTYPE html>\n{MARKER}", 1)
    path.write_text(new_text, encoding="utf-8")
    return f"patched [{', '.join(changes)}] price=${price} save={save_text}"


def main(base: Path):
    targets = [
        ("ingles/cta-unified.html", "en"), ("ingles/light/cta-unified.html", "en"),
        ("espanhol/cta-unified.html", "es"), ("espanhol/light/cta-unified.html", "es"),
        ("frances/cta-unified.html", "fr"), ("frances/light/cta-unified.html", "fr"),
        ("portugues/cta-unified.html", "pt"), ("portugues/light/cta-unified.html", "pt"),
        ("mtz-en/cta-unified.html", "en"), ("mtz-en/light/cta-unified.html", "en"),
        ("mtz-es/cta-unified.html", "es"), ("mtz-es/light/cta-unified.html", "es"),
    ]
    print(f"\n=== BASIC_BUFF_V2 in {base} ===\n")
    counts = {"patched": 0, "skip": 0, "missing": 0}
    for rel, loc in targets:
        p = base / rel
        if not p.exists():
            print(f"  ⚠ {rel}: file missing"); counts["missing"] += 1; continue
        result = patch_file(p, loc)
        marker = "✅" if result.startswith("patched") else "·"
        print(f"  {marker} {rel} [{loc}]: {result}")
        if result.startswith("patched"): counts["patched"] += 1
        else: counts["skip"] += 1
    print(f"\nSummary: {counts['patched']} patched, {counts['skip']} skipped, {counts['missing']} missing")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: patch_basic_buff_v2.py <base_dir>"); sys.exit(1)
    main(Path(sys.argv[1]).resolve())
