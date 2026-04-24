#!/usr/bin/env python3
"""MTZ_RECREATE_V1

After mtz-en and mtz-es were freshly copied from ingles/ and espanhol/,
replace all PerfectPay (centerpag) checkout links with Monetizze equivalents.

Mapping for both languages (codes are the SAME between centerpag and monetizze
for product/upsell — only the host changes):

  cta-unified.html (heavy + light):
    https://go.centerpag.com/{CODE}  ->  https://pay.monetizze.com.br/{CODE}

  upsell/up1, up2, up3 (use Monetizze 1-click - DIFFERENT pattern):
    href='https://go.centerpag.com/PPU38CQ7KHR?upsell=true'
    ->  href='#monetizzeCompra?id={MD5_HASH}'
    PLUS: inject loader script <script src="https://app.monetizze.com.br/1buyclick.php?u={MD5}">

  upsell/up4..up7: same code as ingles, just swap host
    https://go.centerpag.com/{CODE}  ->  https://pay.monetizze.com.br/{CODE}?upsell=true
"""
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# Mapping per upsell number per language
UP1_3_HASHES = {
    "mtz-en": {
        "1": "f5c7c53afc26641cbcea4b8749890ef9",
        "2": "658677d1e58282035fcea79acf672821",
        "3": "1ca6483885414ac1f8469563ce8cf1c3",
    },
    "mtz-es": {
        "1": "f1c91923461f5bb4b8dbcb7781349fc2",
        "2": "d45d93b89a46485bbe348fb6363e6aa5",
        "3": "8945a2923409b6b13707d88cc62eaff2",
    },
}

# Codes for cta-unified.html basic/complete (per Monetizze setup)
# We KEEP the same codes that were in the original MTZ files (PPU38CQ7KHI/AMBB).
# espanhol active uses different codes (82HJ/AMBD), but Monetizze ES is configured
# with the same product codes as EN per existing setup.
# (User confirmed: "yes_full" = keep PPU38CQ7KHI/AMBB for ES too)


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


# ---------- 1. cta-unified.html: replace host ----------

def patch_cta_unified(funnel: str) -> dict:
    """Replace go.centerpag.com -> pay.monetizze.com.br in cta-unified.html files.

    For mtz-es, also fix checkoutCodeMap to use EN codes (per current MTZ setup).
    """
    results = {}
    for sub in ("cta-unified.html", "light/cta-unified.html"):
        p = ROOT / funnel / sub
        if not p.exists():
            results[sub] = "MISSING"
            continue
        text = p.read_text(encoding="utf-8")
        before = text

        # Replace host (covers checkoutUrl variable + any other refs)
        text = text.replace("https://go.centerpag.com/", "https://pay.monetizze.com.br/")

        # For mtz-es: rewrite checkoutCodeMap from ES codes to EN codes (Monetizze setup)
        if funnel == "mtz-es":
            # Replace basic and complete codes inline if present
            text = re.sub(
                r"(checkoutCodeMap\s*=\s*\{\s*basic:\s*['\"])PPU38CQ82HJ(['\"]\s*,\s*complete:\s*['\"])PPU38CQAMBD(['\"])",
                r"\1PPU38CQ7KHI\2PPU38CQAMBB\3",
                text,
            )

        if text != before:
            atomic_write(p, text)
            results[sub] = "PATCHED"
        else:
            results[sub] = "NO_CHANGE"
    return results


# ---------- 2. upsell/up1, up2, up3: convert to Monetizze 1-click ----------

UP_1CLICK_BUTTON_RE = re.compile(
    r"href=(['\"])https://go\.centerpag\.com/(PPU38CQ\w+)\?upsell=true\1"
)
LOADER_SCRIPT_TEMPLATE = (
    '\n    <!-- Monetizze 1-click upsell modal loader -->\n'
    '    <script type="text/javascript" '
    'src="https://app.monetizze.com.br/1buyclick.php?u={hash}"></script>\n'
)


def patch_upsell_1to3(funnel: str) -> dict:
    """Convert up1-up3 to Monetizze 1-click pattern."""
    results = {}
    hashes = UP1_3_HASHES[funnel]
    for n in ("1", "2", "3"):
        p = ROOT / funnel / "upsell" / f"up{n}" / "index.html"
        if not p.exists():
            results[f"up{n}"] = "MISSING"
            continue
        text = p.read_text(encoding="utf-8")
        before = text

        h = hashes[n]
        # Replace all href's pointing to centerpag in this upsell page
        text = UP_1CLICK_BUTTON_RE.sub(
            lambda m: f"href={m.group(1)}#monetizzeCompra?id={h}{m.group(1)}",
            text,
        )

        # Inject loader script before </head> if not present
        if "1buyclick.php?u=" not in text:
            text = re.sub(
                r"(\s*</head>)",
                LOADER_SCRIPT_TEMPLATE.format(hash=h) + r"\1",
                text,
                count=1,
            )

        if text != before:
            atomic_write(p, text)
            results[f"up{n}"] = "PATCHED"
        else:
            results[f"up{n}"] = "NO_CHANGE"
    return results


# ---------- 3. upsell/up4..up7: only swap host ----------

def patch_upsell_4to7(funnel: str) -> dict:
    """Swap host to Monetizze in upsells 4-7 (codes stay the same)."""
    results = {}
    for n in ("4", "5", "6", "7"):
        p = ROOT / funnel / "upsell" / f"up{n}" / "index.html"
        if not p.exists():
            results[f"up{n}"] = "MISSING"
            continue
        text = p.read_text(encoding="utf-8")
        before = text
        text = text.replace("https://go.centerpag.com/", "https://pay.monetizze.com.br/")
        if text != before:
            atomic_write(p, text)
            results[f"up{n}"] = "PATCHED"
        else:
            results[f"up{n}"] = "NO_CHANGE"
    return results


# ---------- 4. Generic sweep: any remaining go.centerpag refs anywhere ----------

def sweep_remaining_centerpag(funnel: str) -> list:
    """Find and replace any remaining go.centerpag refs that we missed."""
    patched = []
    for root, _, files in os.walk(ROOT / funnel):
        for fn in files:
            if not fn.endswith((".html", ".js")):
                continue
            p = Path(root) / fn
            text = p.read_text(encoding="utf-8", errors="ignore")
            if "go.centerpag.com" not in text:
                continue
            new = text.replace("https://go.centerpag.com/", "https://pay.monetizze.com.br/")
            new = new.replace("go.centerpag.com", "pay.monetizze.com.br")
            if new != text:
                atomic_write(p, new)
                patched.append(str(p.relative_to(ROOT)))
    return patched


def main() -> None:
    print("== MTZ_RECREATE_V1 ==\n")
    for funnel in ("mtz-en", "mtz-es"):
        print(f"--- {funnel} ---")
        cta = patch_cta_unified(funnel)
        for k, v in cta.items():
            print(f"  cta-unified [{k}]: {v}")
        u13 = patch_upsell_1to3(funnel)
        for k, v in u13.items():
            print(f"  upsell/{k}: {v}")
        u47 = patch_upsell_4to7(funnel)
        for k, v in u47.items():
            print(f"  upsell/{k}: {v}")
        leftover = sweep_remaining_centerpag(funnel)
        if leftover:
            print(f"  SWEEP fixed leftover refs in: {leftover}")
        else:
            print(f"  SWEEP: no leftover centerpag refs")
        print()


if __name__ == "__main__":
    main()
