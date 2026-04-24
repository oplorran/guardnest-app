#!/usr/bin/env python3
"""MTZ_RECREATE_V2 - cleanup pass after V1.

Three remaining issues to fix:
1. Replace 'Centerpag' (capitalized payment processor name) with 'Monetizze'
   in cta-unified.html user-facing copy.
2. Fix mtz-es checkoutCode default + fallback (line 105 and ~3475):
   PPU38CQAMBD -> PPU38CQAMBB (consistent with the checkoutCodeMap.complete
   we set in V1).
3. Update upsell-tracking.js href selectors:
   'centerpag.com' -> 'monetizze.com.br' so click tracking still binds to the
   right anchors.

Comment in tracking-utils.js (line 53) is left alone (just dev comment).
"""
import os
import re
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def atomic_write(path: Path, content: str) -> None:
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def fix_cta_user_copy(funnel: str) -> dict:
    """Replace 'Centerpag' processor name with 'Monetizze' in user-facing text."""
    results = {}
    for sub in ("cta-unified.html", "light/cta-unified.html"):
        p = ROOT / funnel / sub
        if not p.exists():
            results[sub] = "MISSING"
            continue
        text = p.read_text(encoding="utf-8")
        before = text

        # User-facing payment processor name (case-sensitive 'Centerpag')
        text = text.replace(
            "Payments processed by Centerpag",
            "Payments processed by Monetizze",
        )
        # ES variant if present
        text = text.replace(
            "Pagos procesados por Centerpag",
            "Pagos procesados por Monetizze",
        )

        if text != before:
            atomic_write(p, text)
            results[sub] = "PATCHED"
        else:
            results[sub] = "NO_CHANGE"
    return results


def fix_mtz_es_default_code() -> dict:
    """In mtz-es/cta-unified.html (heavy + light), change the default
    checkoutCode and the fallback in pickProduct() from PPU38CQAMBD (espanhol's
    complete code) to PPU38CQAMBB (the code we set in checkoutCodeMap.complete
    in V1, matching the EN/Monetizze configuration)."""
    results = {}
    for sub in ("cta-unified.html", "light/cta-unified.html"):
        p = ROOT / "mtz-es" / sub
        if not p.exists():
            results[sub] = "MISSING"
            continue
        text = p.read_text(encoding="utf-8")
        before = text

        # Replace ALL standalone occurrences of 'PPU38CQAMBD' with 'PPU38CQAMBB'.
        # This is safe because the V1 patch already converted checkoutCodeMap to
        # PPU38CQ7KHI/PPU38CQAMBB; any AMBD left is a stale ES default/fallback.
        text = text.replace("PPU38CQAMBD", "PPU38CQAMBB")

        if text != before:
            atomic_write(p, text)
            results[sub] = "PATCHED"
        else:
            results[sub] = "NO_CHANGE"
    return results


def fix_upsell_tracking(funnel: str) -> dict:
    """Update href selectors and string checks in upsell-tracking.js."""
    p = ROOT / funnel / "upsell" / "upsell-tracking.js"
    if not p.exists():
        return {"upsell-tracking.js": "MISSING"}
    text = p.read_text(encoding="utf-8")
    before = text
    # Selectors look like a[href*="centerpag.com"]
    text = text.replace('centerpag.com', 'monetizze.com.br')
    if text != before:
        atomic_write(p, text)
        return {"upsell-tracking.js": "PATCHED"}
    return {"upsell-tracking.js": "NO_CHANGE"}


def main() -> None:
    print("== MTZ_RECREATE_V2 (cleanup) ==\n")
    for funnel in ("mtz-en", "mtz-es"):
        print(f"--- {funnel} ---")
        for k, v in fix_cta_user_copy(funnel).items():
            print(f"  copy [{k}]: {v}")
        for k, v in fix_upsell_tracking(funnel).items():
            print(f"  {k}: {v}")
        if funnel == "mtz-es":
            for k, v in fix_mtz_es_default_code().items():
                print(f"  mtz-es default code [{k}]: {v}")
        print()


if __name__ == "__main__":
    main()
