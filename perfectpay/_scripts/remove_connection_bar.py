#!/usr/bin/env python3
"""GENDER_FIRST_V1 parity: remove the 'Connection Level' bar markup from the
PerfectPay phone.html files (matches the mtz funnel). Anchors on the language-
independent #connectionFill id. Idempotent. After removal, animateConnectionBar()
returns early (fill/pct missing) so the bar never shows.
"""
import os
import re

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FUNNELS = [
    "ingles", "ingles/light",
    "espanhol", "espanhol/light",
    "portugues", "portugues/light",
    "frances", "frances/light",
]

PATTERN = re.compile(
    r'<div id="connectionBar" style="display:none;width:100%;margin-top:12px;">'
    r'.*?<div id="connectionFill"[^>]*></div>\s*</div>\s*</div>',
    re.DOTALL,
)
REPLACEMENT = '<div id="connectionBar" style="display:none;"></div>'


def main():
    for rel in FUNNELS:
        path = os.path.join(BASE, rel, "phone.html")
        s = open(path, encoding="utf-8").read()
        if '<div id="connectionBar" style="display:none;"></div>' in s:
            print("SKIP (already stripped)", rel)
            continue
        n = len(PATTERN.findall(s))
        if n != 1:
            raise SystemExit("FAIL %s: match count=%d" % (rel, n))
        s = PATTERN.sub(REPLACEMENT, s, count=1)
        open(path, "w", encoding="utf-8").write(s)
        print("OK", rel)
    print("DONE")


if __name__ == "__main__":
    main()
