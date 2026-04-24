#!/usr/bin/env python3
"""
patch_2tier_cleanup.py — Cleanup pra 2 cases que escaparam do patch_2tier_v1.py:

1. <span class="pl-tier-name">XXX</span> com XXX traduzido (Forense, Forensique)
   no plan-locator NAO foi removido em pt/es/fr.

2. window.fctaLabels = { ..., forensic: 'Unlock Forensic — $147' };
   continha forensic mesmo apos o patch.

Aplicavel apos o patch_2tier_v1.py (marker IDEMPOTENT_CLEANUP_V1 evita duplicar).
"""

import re
import sys
from pathlib import Path

CLEANUP_MARKER = "<!-- TIER_MIGRATION_V1_CLEANUP -->"


def cleanup_file(filepath: Path) -> dict:
    text = filepath.read_text(encoding='utf-8')
    if CLEANUP_MARKER in text:
        return {'path': str(filepath), 'status': 'skipped (already cleaned)'}

    changes = []

    # 1. plan-locator: <span class="pl-tier"><span class="pl-tier-name">XXX</span> <span id="plForensic">—</span></span>
    pat1 = re.compile(r'\s*<span class="pl-tier"><span class="pl-tier-name">[^<]+</span> <span id="plForensic">—</span></span>\n')
    new_text, n = pat1.subn('\n', text, count=1)
    if n > 0:
        text = new_text
        changes.append('plan_locator_translated')

    # 2. fctaLabels: remove forensic: '...' do mapa
    new_text = re.sub(
        r",\s*\n\s*forensic:\s*'[^']*'(\s*\n\s*\};)",
        r'\1',
        text
    )
    if new_text != text:
        text = new_text
        changes.append('fctaLabels_forensic')

    # 3. (extra safety) remove qualquer `forensic: '...'` solto que tenha sobrado em qualquer mapa
    #    Padrao: `forensic: '...'` precedido de virgula+espaco/newline OU como ultima entry
    new_text = re.sub(
        r",\s*forensic:\s*'[^']*'",  # virgula antes (entry no meio/fim do objeto)
        '',
        text
    )
    if new_text != text:
        text = new_text
        changes.append('forensic_string_stripped')

    if not changes:
        return {'path': str(filepath), 'status': 'no-op (nothing to clean)'}

    # Adiciona marker ANTES da linha do TIER_MIGRATION_V1
    text = CLEANUP_MARKER + '\n' + text

    filepath.write_text(text, encoding='utf-8')
    return {'path': str(filepath), 'status': 'cleaned', 'changes': changes}


def main():
    if len(sys.argv) < 2:
        print("Usage: patch_2tier_cleanup.py <base_dir>")
        sys.exit(1)

    base = Path(sys.argv[1]).resolve()
    files = sorted(list(base.glob('*/cta-unified.html')) + list(base.glob('*/light/cta-unified.html')))

    print(f"\n=== Cleanup {len(files)} files under {base} ===\n")
    summary = {'cleaned': 0, 'skipped': 0, 'noop': 0, 'errors': 0}
    for f in files:
        try:
            res = cleanup_file(f)
            if res['status'].startswith('skipped'):
                print(f"  ⊘ {f.relative_to(base)}  -> {res['status']}")
                summary['skipped'] += 1
            elif res['status'].startswith('no-op'):
                print(f"  · {f.relative_to(base)}  -> {res['status']}")
                summary['noop'] += 1
            else:
                print(f"  ✅ {f.relative_to(base)}  -> {res['status']}  [{', '.join(res['changes'])}]")
                summary['cleaned'] += 1
        except Exception as e:
            print(f"  ❌ {f.relative_to(base)}  -> ERROR: {e}")
            summary['errors'] += 1

    print(f"\nSummary: {summary['cleaned']} cleaned, {summary['skipped']} skipped, {summary['noop']} noop, {summary['errors']} errors")
    return 0 if summary['errors'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
