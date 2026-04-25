#!/usr/bin/env python3
"""single_plan_v1_final.py — SINGLE_PLAN_V1_FINAL

Limpeza final de todos os residuos do plano Complete:
  - window.fctaLabels (remove key complete)
  - <span id="fctaLabel">Unlock/Desbloquear/etc Complete — $97</span>
  - <div id="floatingCta" data-tier="complete"
  - FAQ "every plan is risk-free 7d Basic / 60d Complete" (apostrofo curly)
  - Comentario "// Honor user's currently selected tier instead of forcing Complete"

Roda APOS single_plan_v1.py + single_plan_v1_cleanup.py.
"""

import re
import sys
from pathlib import Path


FCTA_LABEL_NEW = {
    'en': '<span id="fctaLabel">Unlock Full Access — $37</span>',
    'es': '<span id="fctaLabel">Desbloquear Acceso Total — $37</span>',
}

FAQ_RISK_NEW = {
    'en': "Risk-free: full <strong>60-day money-back guarantee</strong>. If you're not 100% satisfied, full refund — no questions asked.",
    'es': "Libre de riesgo: <strong>garantía de devolución de 60 días</strong>. Si no estás 100% satisfecho, reembolso completo — sin preguntas.",
}


# 1) fctaLabels object: keep only basic, drop complete
FCTA_LABELS_RE = re.compile(
    r"window\.fctaLabels = \{\s*\n\s*basic:\s*'([^']+)',\s*\n\s*complete:\s*'([^']+)'\s*\n\s*\};",
    re.MULTILINE,
)

# 2) span id fctaLabel - any "Complete" text
FCTA_LABEL_SPAN_RE = re.compile(
    r'<span id="fctaLabel">[^<]*Complete[^<]*</span>'
)

# 3) Floating CTA data-tier
FCTA_DATA_TIER_RE = re.compile(r'<div id="floatingCta" data-tier="complete"')

# 4) FAQ risk-free with curly apostrophe variants
FAQ_RISK_RE_EN = re.compile(
    r"Every plan is risk-free: <strong>7 days for Basic</strong>, <strong>60 days for Complete</strong>\. If you[\u2019']?re not 100% satisfied, full refund [\u2014\-]+ no questions asked\."
)
FAQ_RISK_RE_ES = re.compile(
    r"Cada plan es libre de riesgo:.*?Basic.*?Complete.*?\. Si no est[áa]s 100% satisfecho.*?sin preguntas\."
)

# 5) "Honor ... forcing Complete" comment
HONOR_RE = re.compile(r"// Honor user's currently selected tier instead of forcing Complete")
HONOR_ES_RE = re.compile(r"// Honra el plan seleccionado por el usuario en lugar de forzar Completo")


def detect_lang(path: Path) -> str:
    s = str(path)
    if '/espanhol' in s or '/mtz-es' in s:
        return 'es'
    return 'en'


def patch(path: Path) -> str:
    text = path.read_text(encoding='utf-8')

    if 'SINGLE_PLAN_V1_FINAL' in text:
        return "skip (already finalized)"
    if 'SINGLE_PLAN_V1' not in text:
        return "skip (single_plan_v1 not applied)"

    lang = detect_lang(path)
    changes = []

    # 1) fctaLabels - keep only basic
    def labels_repl(m):
        return f"window.fctaLabels = {{ basic: '{m.group(1)}' }};"
    new, n = FCTA_LABELS_RE.subn(labels_repl, text)
    if n:
        text = new
        changes.append(f'fcta_labels*{n}')

    # 2) span id fctaLabel
    new, n = FCTA_LABEL_SPAN_RE.subn(FCTA_LABEL_NEW[lang], text)
    if n:
        text = new
        changes.append(f'fcta_span*{n}')

    # 3) data-tier floating
    new, n = FCTA_DATA_TIER_RE.subn('<div id="floatingCta" data-tier="basic"', text)
    if n:
        text = new
        changes.append(f'fcta_data_tier*{n}')

    # 4) FAQ risk-free
    if lang == 'en':
        new, n = FAQ_RISK_RE_EN.subn(FAQ_RISK_NEW['en'], text)
    else:
        new, n = FAQ_RISK_RE_ES.subn(FAQ_RISK_NEW['es'], text)
    if n:
        text = new
        changes.append(f'faq_risk*{n}')

    # 5) Honor comment
    new, n = HONOR_RE.subn("// Honor user's currently selected tier", text)
    if n:
        text = new
        changes.append(f'honor_en*{n}')
    new, n = HONOR_ES_RE.subn("// Honra el plan seleccionado por el usuario", text)
    if n:
        text = new
        changes.append(f'honor_es*{n}')

    # 6) Marker
    if changes:
        text = text.replace(
            '<!-- SINGLE_PLAN_V1_CLEANUP -->',
            '<!-- SINGLE_PLAN_V1_CLEANUP -->\n<!-- SINGLE_PLAN_V1_FINAL -->',
            1,
        )
        if '<!-- SINGLE_PLAN_V1_FINAL -->' not in text:
            # In case CLEANUP marker isn't there, insert after main marker
            text = text.replace(
                '<!-- SINGLE_PLAN_V1 -->',
                '<!-- SINGLE_PLAN_V1 -->\n<!-- SINGLE_PLAN_V1_FINAL -->',
                1,
            )
        changes.append('marker_added')

    if not changes:
        return "skip (nothing to clean)"

    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


def main(base: Path):
    print(f"\n=== SINGLE_PLAN_V1_FINAL in {base} ===\n")
    targets = [
        'ingles/cta-unified.html',
        'ingles/light/cta-unified.html',
        'mtz-en/cta-unified.html',
        'mtz-en/light/cta-unified.html',
        'espanhol/cta-unified.html',
        'espanhol/light/cta-unified.html',
        'mtz-es/cta-unified.html',
        'mtz-es/light/cta-unified.html',
    ]
    counts = {'patched': 0, 'skip': 0}
    for rel in targets:
        p = base / rel
        if not p.exists():
            print(f"  X {rel}: missing")
            continue
        result = patch(p)
        marker = "OK" if result.startswith("patched") else " ."
        print(f"  [{marker}] {rel}: {result}")
        if result.startswith("patched"):
            counts['patched'] += 1
        else:
            counts['skip'] += 1
    print(f"\nSummary: {counts['patched']} patched / {counts['skip']} skipped\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: single_plan_v1_final.py <perfectpay_base_dir>")
        sys.exit(1)
    main(Path(sys.argv[1]).resolve())
