#!/usr/bin/env python3
"""
patch_phone_no_vsl_v1.py — PHONE_NO_VSL_V1

Remove VSL da phone.html mas MANTEM toda animacao brute-force.
Reduz tempo de loading de 398s -> 20s (escala automatica).

MUDANCAS:
  - VSL_DURATION_MS: 398000 -> 20000 (animacao acelera 20x automaticamente)
  - loadVSL(): vira NO-OP (nao carrega vturb-smartplayer)
  - destroyVSL(): mantida (ainda esconde container - cosmetico)
  - vslContainer div: mantido mas vai ficar vazio (zero altura)

POR QUE NAO REMOVER vslContainer? Porque CSS regras com '#vslContainer + ...'
controlam padding do conteudo abaixo. Remover poderia quebrar layout.
Solucao: container vazio + style display:none aplicado via JS no init.

IDEMPOTENTE: marker PHONE_NO_VSL_V1.
Aplica em: ingles, ingles/light, espanhol, espanhol/light (4 arquivos).
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- PHONE_NO_VSL_V1: VSL removida, brute-force acelerada para 20s -->"

# Replacement 1: VSL duration constant
DURATION_OLD = "const VSL_DURATION_MS = 398000;"
DURATION_NEW = "const VSL_DURATION_MS = 20000; /* PHONE_NO_VSL_V1: was 398000 (6m38s) */"

# Replacement 2: loadVSL function body - turn into no-op
LOAD_VSL_OLD_RE = re.compile(
    r'function loadVSL\(\) \{\s*'
    r'if \(window\._vslLoaded\) return;\s*'
    r'window\._vslLoaded = true;\s*'
    r'var vc = document\.getElementById\(\'vslContainer\'\);\s*'
    r'if \(!vc\) return;\s*'
    r"var player = document\.createElement\('vturb-smartplayer'\);[\s\S]*?"
    r'document\.head\.appendChild\(s\);\s*'
    r'\}'
)
LOAD_VSL_NEW = (
    'function loadVSL() {\n'
    '            /* PHONE_NO_VSL_V1: VSL desabilitada. Funcao mantida como no-op para compatibilidade com showScreen(). */\n'
    "            var vc = document.getElementById('vslContainer');\n"
    "            if (vc) vc.style.display = 'none';\n"
    '        }'
)


def patch_file(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    if MARKER in text:
        return "skip (already patched)"
    if DURATION_OLD not in text and "VSL_DURATION_MS" not in text:
        return "skip (no VSL_DURATION_MS found)"

    changes = []

    # 1) Duration constant
    if DURATION_OLD in text:
        text = text.replace(DURATION_OLD, DURATION_NEW, 1)
        changes.append("duration")

    # 2) loadVSL no-op
    new_text, n = LOAD_VSL_OLD_RE.subn(LOAD_VSL_NEW, text, count=1)
    if n:
        text = new_text
        changes.append("loadVSL_noop")

    if not changes:
        return "skip (no patterns matched)"

    text = text.replace("<!DOCTYPE html>", f"<!DOCTYPE html>\n{MARKER}", 1)
    path.write_text(text, encoding="utf-8")
    return f"patched [{', '.join(changes)}]"


def main(base: Path):
    targets = [
        "ingles/phone.html", "ingles/light/phone.html",
        "espanhol/phone.html", "espanhol/light/phone.html",
    ]
    print(f"\n=== PHONE_NO_VSL_V1 in {base} ===\n")
    counts = {"patched": 0, "skip": 0, "missing": 0}
    for rel in targets:
        p = base / rel
        if not p.exists():
            print(f"  ⚠ {rel}: file missing"); counts["missing"] += 1; continue
        result = patch_file(p)
        marker = "✅" if result.startswith("patched") else "·"
        print(f"  {marker} {rel}: {result}")
        if result.startswith("patched"): counts["patched"] += 1
        else: counts["skip"] += 1
    print(f"\nSummary: {counts['patched']} patched, {counts['skip']} skipped, {counts['missing']} missing")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: patch_phone_no_vsl_v1.py <base_dir>"); sys.exit(1)
    main(Path(sys.argv[1]).resolve())
