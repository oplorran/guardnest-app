#!/usr/bin/env python3
"""
patch_avatar_proxy_v35.py — AVATAR_PROXY_RESOLVE_V35 (frontend side)

PROBLEMA:
  phone.html salvava `localStorage.setItem('targetAvatar', profilePictureUrl)` com
  a URL CDN bruta do WhatsApp (ex: pps.whatsapp.net/...?oe=TIMESTAMP). Esse token
  expira em ~5min. Como o user passa por phone -> conversas -> cta_unified, quando
  chega no CTA o token ja expirou e a foto quebra (cai em default-avatar blurred).

FIX:
  Sempre salvar a URL do proxy backend (`${ZAPSPY_API}/api/avatar/${fullPhone}`)
  no localStorage. O proxy tem cache controlado e nunca expira pra cliente.

IDEMPOTENTE: marker `AVATAR_PROXY_RESOLVE_V35` no topo previne reaplicacao.

Aplica em 12 arquivos: 6 idiomas x heavy/light de phone.html.
"""

import re
import sys
from pathlib import Path

MARKER = "/* AVATAR_PROXY_RESOLVE_V35: localStorage.targetAvatar always uses proxy URL (CDN URLs expire ~5min and break later funnel steps) */"

# Match any line that does: localStorage.setItem('targetAvatar', profilePictureUrl);
# Tolerates indentation variations and the surrounding context (heavy vs light variants).
PATTERN = re.compile(
    r"(?P<indent>[ \t]*)localStorage\.setItem\((['\"])targetAvatar\2,\s*profilePictureUrl\s*\)\s*;"
)

REPLACE_TEMPLATE = (
    "{indent}" + MARKER + "\n"
    + "{indent}var __targetAvatarProxy = ZAPSPY_API + '/api/avatar/' + encodeURIComponent(fullPhone);\n"
    + "{indent}localStorage.setItem({q}targetAvatar{q}, __targetAvatarProxy);"
)


def patch_file(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    if MARKER in text:
        return "skip (already patched)"
    matches = list(PATTERN.finditer(text))
    if not matches:
        return "skip (pattern not found — manual review)"
    if len(matches) > 1:
        return f"skip ({len(matches)} matches — ambiguous, manual review)"
    m = matches[0]
    replacement = REPLACE_TEMPLATE.format(indent=m.group("indent"), q=m.group(2))
    new_text = text[:m.start()] + replacement + text[m.end():]
    path.write_text(new_text, encoding="utf-8")
    return "patched"


def main(base: Path):
    targets = [
        "ingles/phone.html",
        "ingles/light/phone.html",
        "espanhol/phone.html",
        "espanhol/light/phone.html",
        "frances/phone.html",
        "frances/light/phone.html",
        "portugues/phone.html",
        "portugues/light/phone.html",
        "mtz-en/phone.html",
        "mtz-en/light/phone.html",
        "mtz-es/phone.html",
        "mtz-es/light/phone.html",
    ]
    print(f"\n=== AVATAR_PROXY_RESOLVE_V35 in {base} ===\n")
    counts = {"patched": 0, "skip": 0, "missing": 0}
    for rel in targets:
        p = base / rel
        if not p.exists():
            print(f"  ⚠ {rel}: file missing")
            counts["missing"] += 1
            continue
        result = patch_file(p)
        marker = "✅" if result == "patched" else "·"
        print(f"  {marker} {rel}: {result}")
        if result == "patched":
            counts["patched"] += 1
        else:
            counts["skip"] += 1
    print(f"\nSummary: {counts['patched']} patched, {counts['skip']} skipped, {counts['missing']} missing")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: patch_avatar_proxy_v35.py <base_dir>")
        sys.exit(1)
    main(Path(sys.argv[1]).resolve())
