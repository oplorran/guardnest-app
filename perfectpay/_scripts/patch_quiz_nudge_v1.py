#!/usr/bin/env python3
"""
QUIZ_NUDGE_V1
Adds a subtle pulse + scroll-into-view nudge on the quiz start button (`#btnStart`)
after 5s of inactivity. Recovers users that hesitated on the start scene.

Idempotent. Runs across all 12 quiz/script.js files.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LANGS = ['ingles', 'espanhol', 'portugues', 'frances', 'mtz-en', 'mtz-es']
SUFFIXES = ['', 'light']

MARKER = 'QUIZ_NUDGE_V1'

ANCHOR = "    document.addEventListener('DOMContentLoaded', function() {\n        personalizeGreeting();\n        typewriteHook();\n        bindAll();\n    });"

INJECTION = (
    "    document.addEventListener('DOMContentLoaded', function() {\n"
    "        personalizeGreeting();\n"
    "        typewriteHook();\n"
    "        bindAll();\n"
    "        /* " + MARKER + " — recover idle users on start scene */\n"
    "        try {\n"
    "            var __nudgeBtn = document.getElementById('btnStart');\n"
    "            if (!__nudgeBtn) return;\n"
    "            var __nudgeFired = false;\n"
    "            var __nudgeCancel = function() { __nudgeFired = true; };\n"
    "            __nudgeBtn.addEventListener('click', __nudgeCancel, { once: true });\n"
    "            setTimeout(function() {\n"
    "                if (__nudgeFired) return;\n"
    "                try {\n"
    "                    __nudgeBtn.style.transition = 'transform 0.35s cubic-bezier(.34,1.56,.64,1), box-shadow 0.35s ease';\n"
    "                    __nudgeBtn.style.boxShadow = '0 0 0 0 rgba(34,197,94,0.6)';\n"
    "                    __nudgeBtn.style.transform = 'scale(1.05)';\n"
    "                    setTimeout(function() {\n"
    "                        __nudgeBtn.style.transform = 'scale(1)';\n"
    "                        __nudgeBtn.style.boxShadow = '0 0 0 18px rgba(34,197,94,0)';\n"
    "                    }, 350);\n"
    "                    __nudgeBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });\n"
    "                } catch(_) {}\n"
    "                /* repeat pulse every 4s up to 3 times */\n"
    "                var __pulses = 0;\n"
    "                var __iv = setInterval(function() {\n"
    "                    if (__nudgeFired || __pulses >= 3) { clearInterval(__iv); return; }\n"
    "                    try {\n"
    "                        __nudgeBtn.style.transform = 'scale(1.05)';\n"
    "                        setTimeout(function() { __nudgeBtn.style.transform = 'scale(1)'; }, 300);\n"
    "                    } catch(_) {}\n"
    "                    __pulses++;\n"
    "                }, 4000);\n"
    "            }, 5000);\n"
    "        } catch(_) {}\n"
    "    });"
)

stats = {'patched': 0, 'already': 0, 'no_anchor': 0, 'missing': 0}
for lang in LANGS:
    for suf in SUFFIXES:
        rel = (suf + '/' if suf else '') + 'quiz/script.js'
        p = ROOT / lang / rel
        if not p.exists():
            stats['missing'] += 1
            print(f"  MISSING {lang}/{rel}")
            continue
        src = p.read_text(encoding='utf-8')
        if MARKER in src:
            stats['already'] += 1
            print(f"  SKIP    {lang}/{rel}")
            continue
        if ANCHOR not in src:
            stats['no_anchor'] += 1
            print(f"  NOANCH  {lang}/{rel}")
            continue
        new = src.replace(ANCHOR, INJECTION, 1)
        p.write_text(new, encoding='utf-8')
        stats['patched'] += 1
        print(f"  PATCH   {lang}/{rel}")

print('\nResult:', stats)
