#!/usr/bin/env python3
"""ATK_TOKEN_V1: capture a dedicated ad token from the `atk` URL param into
localStorage, expose getAdToken(), and propagate it across funnel pages via
appendUTMs. Kept OUTSIDE the utm_* fields so UTMify attribution is untouched.
Applied to all per-funnel tracking-utils.js. Idempotent.
"""
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FUNNELS = ["ingles", "espanhol", "portugues", "frances", "mtz-en", "mtz-es"]

ANCHOR_CAPTURE = (
    "        const gclid = urlParams.get('gclid');\n"
    "        if (gclid) {\n"
    "            localStorage.setItem('gclid', gclid);\n"
    "            console.log('[TrackingUtils] Captured gclid:', gclid);\n"
    "        }\n"
)
ADD_CAPTURE = (
    "\n"
    "        // ATK_TOKEN_V1: dedicated ad token — kept OUT of utm_* so UTMify is untouched\n"
    "        const atk = urlParams.get('atk');\n"
    "        if (atk) {\n"
    "            localStorage.setItem('adToken', atk);\n"
    "            console.log('[TrackingUtils] Captured ad token:', atk);\n"
    "        }\n"
)

ANCHOR_GETTER = (
    "    getGclid: function() {\n"
    "        return localStorage.getItem('gclid') || null;\n"
    "    },\n"
)
ADD_GETTER = (
    "\n"
    "    getAdToken: function() {\n"
    "        return localStorage.getItem('adToken') || null;\n"
    "    },\n"
)

ANCHOR_APPEND = (
    "            var fbclid = localStorage.getItem('fbclid_raw');\n"
    "            if (fbclid && !params.has('fbclid')) params.set('fbclid', fbclid);\n"
)
ADD_APPEND = (
    "            var atk = localStorage.getItem('adToken');\n"
    "            if (atk && !params.has('atk')) params.set('atk', atk);\n"
)


def main():
    for rel in FUNNELS:
        path = os.path.join(BASE, rel, "js", "tracking-utils.js")
        s = open(path, encoding="utf-8").read()
        if "ATK_TOKEN_V1" in s or "getAdToken" in s:
            print("SKIP (already patched)", rel)
            continue
        for label, anchor in [("capture", ANCHOR_CAPTURE), ("getter", ANCHOR_GETTER), ("append", ANCHOR_APPEND)]:
            if s.count(anchor) != 1:
                raise SystemExit("FAIL %s: anchor '%s' count=%d" % (rel, label, s.count(anchor)))
        s = s.replace(ANCHOR_CAPTURE, ANCHOR_CAPTURE + ADD_CAPTURE, 1)
        s = s.replace(ANCHOR_GETTER, ANCHOR_GETTER + ADD_GETTER, 1)
        s = s.replace(ANCHOR_APPEND, ANCHOR_APPEND + ADD_APPEND, 1)
        open(path, "w", encoding="utf-8").write(s)
        print("OK", rel)
    print("DONE")


if __name__ == "__main__":
    main()
