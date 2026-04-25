#!/usr/bin/env python3
"""single_plan_v1_cleanup.py — SINGLE_PLAN_V1_CLEANUP

Limpa residuos do plano Complete que sobraram apos single_plan_v1.py:
  - Remove plan-matrix (tabela "Compare both plans" Basic vs Complete)
  - Atualiza Double Guarantee (so 60 days)
  - Atualiza FAQ "every plan is risk-free"
  - Substitui fallbacks JS 'complete' -> 'basic'
  - Atualiza floating CTA data-tier e label inicial
  - Atualiza tooltip/link references

Roda APOS single_plan_v1.py.
"""

import re
import sys
from pathlib import Path


CLEANUP_BY_LANG = {
    'en': {
        'guarantee_h4': 'Double Guarantee',
        'guarantee_row1': '<strong>1. Result Guarantee — 7 days</strong>If after 7 days you don\'t have a clear answer, we refund 100% AND you keep all bonuses ($394 value).',
        'guarantee_row2': '<strong>2. Satisfaction Guarantee — 60 days</strong>Even after 7 days, change your mind for any reason and we refund 100%.',
        'guarantee_foot_re': re.compile(r"<p class=\"dg-foot\">\* 7 days for Basic, 60 days for Complete\.</p>"),
        'guarantee_foot_new': '<p class="dg-foot">* Up to 60 days money-back guarantee.</p>',
        'faq_risk_re': re.compile(r"Every plan is risk-free: <strong>7 days for Basic</strong>, <strong>60 days for Complete</strong>\. If you're not 100% satisfied, full refund — no questions asked\."),
        'faq_risk_new': "Risk-free: full <strong>60-day money-back guarantee</strong>. If you're not 100% satisfied, full refund — no questions asked.",
        'fcta_label': 'Unlock Full Access — $37',
    },
    'es': {
        'guarantee_h4': 'Doble Garantía',
        'guarantee_row1': '<strong>1. Garantía de Resultado — 7 días</strong>Si después de 7 días no tienes una respuesta clara, te devolvemos el 100% Y conservas todos los bonos ($394 de valor).',
        'guarantee_row2': '<strong>2. Garantía de Satisfacción — 60 días</strong>Incluso después de 7 días, cambia de opinión por cualquier motivo y te devolvemos el 100%.',
        'guarantee_foot_re': re.compile(r"<p class=\"dg-foot\">\* 7 d[ií]as.+?Basic.+?60 d[ií]as.+?Complete\.</p>"),
        'guarantee_foot_new': '<p class="dg-foot">* Hasta 60 días de garantía de devolución.</p>',
        'faq_risk_re': re.compile(r"Cada plan es libre de riesgo:.*?(?:Basic|B[áa]sico).*?(?:Complete|Completo).*?\. Si no est[áa]s 100% satisfecho.*?sin preguntas\."),
        'faq_risk_new': 'Libre de riesgo: <strong>garantía de devolución de 60 días</strong>. Si no estás 100% satisfecho, reembolso completo — sin preguntas.',
        'fcta_label': 'Desbloquear Acceso Total — $37',
    },
}


# 1) Remove plan-matrix block entirely (Compare both plans table)
PLAN_MATRIX_RE = re.compile(
    r'\s*<!-- Side-by-side plan matrix -->\s*\n\s*<div class="plan-matrix"[\s\S]*?</div>\s*\n\s*</div>\s*\n',
    re.MULTILINE,
)

# 2) Replace Double Guarantee block to remove Basic/Complete distinction
GUARANTEE_RE = re.compile(
    r'<div class="closure-guarantee dual">\s*\n\s*<div class="cg-icon">🛡️</div>\s*\n\s*<div>\s*\n\s*<h4>([^<]+)</h4>\s*\n\s*<div class="dg-row"><strong>1\. ([^<]+)</strong>([^<]+)</div>\s*\n\s*<div class="dg-row"><strong>2\. ([^<]+)</strong>([^<]+)</div>\s*\n\s*<p class="dg-foot">[^<]+</p>\s*\n\s*</div>\s*\n\s*</div>',
    re.MULTILINE,
)


# 3) JS fallbacks
FALLBACK_TIER_RE = re.compile(r"window\.selectedTier \|\| 'complete'")
META_FALLBACK_RE = re.compile(
    r"\(window\.tierMeta && window\.tierMeta\[tier\]\) \|\| \{ label: 'Complete', price: 97, warranty: 60 \}"
)
META_FALLBACK_ES_RE = re.compile(
    r"\(window\.tierMeta && window\.tierMeta\[tier\]\) \|\| \{ label: 'Completo', price: 97, warranty: 60 \}"
)


# 4) Floating CTA data-tier
FCTA_DATA_TIER_RE = re.compile(r'<div id="floatingCta" data-tier="complete"')
FCTA_LABEL_RE_EN = re.compile(r'<span id="fctaLabel">Unlock Complete — \$97</span>')
FCTA_LABEL_RE_ES = re.compile(r'<span id="fctaLabel">Desbloquear Completo — \$97</span>')

# 5) Comment about "Honor user's currently selected tier instead of forcing Complete"
HONOR_COMMENT_RE = re.compile(r"// Honor user's currently selected tier instead of forcing Complete")
HONOR_COMMENT_ES_RE = re.compile(r"// Honra el plan seleccionado por el usuario en lugar de forzar Completo")


def detect_lang(path: Path) -> str:
    s = str(path)
    if '/espanhol' in s or '/mtz-es' in s:
        return 'es'
    return 'en'


def patch(path: Path) -> str:
    text = path.read_text(encoding='utf-8')

    if 'SINGLE_PLAN_V1' not in text:
        return "skip (single_plan_v1 not applied)"
    if 'SINGLE_PLAN_V1_CLEANUP' in text:
        return "skip (already cleaned)"

    lang = detect_lang(path)
    cfg = CLEANUP_BY_LANG[lang]
    changes = []

    # 1) Remove plan-matrix
    new, n = PLAN_MATRIX_RE.subn('\n', text, count=1)
    if n:
        text = new
        changes.append(f'plan_matrix_removed*{n}')

    # 2) Replace double guarantee
    def guarantee_repl(m):
        return (
            '<div class="closure-guarantee dual">\n'
            '                <div class="cg-icon">🛡️</div>\n'
            '                <div>\n'
            f'                    <h4>{cfg["guarantee_h4"]}</h4>\n'
            f'                    <div class="dg-row">{cfg["guarantee_row1"]}</div>\n'
            f'                    <div class="dg-row">{cfg["guarantee_row2"]}</div>\n'
            f'                    {cfg["guarantee_foot_new"]}\n'
            '                </div>\n'
            '            </div>'
        )
    new, n = GUARANTEE_RE.subn(guarantee_repl, text, count=1)
    if n:
        text = new
        changes.append(f'guarantee_replaced*{n}')

    # 3) FAQ risk-free
    new, n = cfg['faq_risk_re'].subn(cfg['faq_risk_new'], text)
    if n:
        text = new
        changes.append(f'faq_risk*{n}')

    # 4) JS fallbacks
    new, n = FALLBACK_TIER_RE.subn("window.selectedTier || 'basic'", text)
    if n:
        text = new
        changes.append(f'fallback_tier*{n}')

    new, n = META_FALLBACK_RE.subn(
        "(window.tierMeta && window.tierMeta[tier]) || { label: 'VIP Access', price: 37, warranty: 60 }",
        text,
    )
    if n:
        text = new
        changes.append(f'meta_fallback_en*{n}')

    new, n = META_FALLBACK_ES_RE.subn(
        "(window.tierMeta && window.tierMeta[tier]) || { label: 'VIP Access', price: 37, warranty: 60 }",
        text,
    )
    if n:
        text = new
        changes.append(f'meta_fallback_es*{n}')

    # 5) Floating CTA data-tier
    new, n = FCTA_DATA_TIER_RE.subn('<div id="floatingCta" data-tier="basic"', text)
    if n:
        text = new
        changes.append(f'fcta_tier*{n}')

    # 6) Floating CTA label
    fcta_re = FCTA_LABEL_RE_EN if lang == 'en' else FCTA_LABEL_RE_ES
    new, n = fcta_re.subn(f'<span id="fctaLabel">{cfg["fcta_label"]}</span>', text)
    if n:
        text = new
        changes.append(f'fcta_label*{n}')

    # 7) Comment cleanup (cosmetic, won't break if missing)
    new, n = HONOR_COMMENT_RE.subn("// Honor user's currently selected tier", text)
    if n:
        text = new
        changes.append(f'comment_en*{n}')
    new, n = HONOR_COMMENT_ES_RE.subn("// Honra el plan seleccionado por el usuario", text)
    if n:
        text = new
        changes.append(f'comment_es*{n}')

    # 8) Marker
    text = text.replace('<!-- SINGLE_PLAN_V1 -->', '<!-- SINGLE_PLAN_V1 -->\n<!-- SINGLE_PLAN_V1_CLEANUP -->', 1)
    changes.append('marker_added')

    if not changes:
        return "skip (no patterns matched)"

    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


def main(base: Path):
    print(f"\n=== SINGLE_PLAN_V1_CLEANUP in {base} ===\n")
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
        print("Usage: single_plan_v1_cleanup.py <perfectpay_base_dir>")
        sys.exit(1)
    main(Path(sys.argv[1]).resolve())
