#!/usr/bin/env python3
"""
FUNNEL_EMAIL_CAPTURED_V1
Adds FunnelTracker.track(EMAIL_CAPTURED) call right after the cadastro form
saves user email to localStorage. Targets index.html / login.html (and light/)
across all 6 funnels.

Idempotent: tags inserted block with marker `FUNNEL_EMAIL_CAPTURED_V1`.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LANGS = ['ingles', 'espanhol', 'portugues', 'frances', 'mtz-en', 'mtz-es']
FILES = ['index.html', 'login.html', 'light/index.html', 'light/login.html']

MARKER = 'FUNNEL_EMAIL_CAPTURED_V1'

# Block of localStorage sets we anchor to (always present in cadastro pages).
ANCHOR = (
    "            localStorage.setItem('userName', name);\n"
    "            localStorage.setItem('userEmail', email);\n"
    "            localStorage.setItem('appPassword', password);"
)

INJECTION = (
    "\n            /* " + MARKER + " */\n"
    "            try {\n"
    "                if (typeof FunnelTracker !== 'undefined' && FunnelTracker.events) {\n"
    "                    FunnelTracker.track(FunnelTracker.events.EMAIL_CAPTURED);\n"
    "                }\n"
    "            } catch (e) {}\n"
)

REPLACEMENT = ANCHOR + INJECTION

stats = {'patched': 0, 'already': 0, 'no_anchor': 0, 'missing': 0}
for lang in LANGS:
    for rel in FILES:
        p = ROOT / lang / rel
        if not p.exists():
            stats['missing'] += 1
            print(f"  MISSING {lang}/{rel}")
            continue
        src = p.read_text(encoding='utf-8')
        if MARKER in src:
            stats['already'] += 1
            print(f"  SKIP    {lang}/{rel} (already patched)")
            continue
        if ANCHOR not in src:
            stats['no_anchor'] += 1
            print(f"  NOANCH  {lang}/{rel} (anchor not found)")
            continue
        new = src.replace(ANCHOR, REPLACEMENT, 1)
        p.write_text(new, encoding='utf-8')
        stats['patched'] += 1
        print(f"  PATCH   {lang}/{rel}")

print('\nResult:', stats)
