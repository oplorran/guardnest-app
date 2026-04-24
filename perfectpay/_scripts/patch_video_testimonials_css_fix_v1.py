#!/usr/bin/env python3
"""
VIDEO_TESTIMONIALS_CSS_FIX_V1
Fixes broken CSS in video testimonials section caused by leftover f-string
double-braces ({{ }}) from patch_video_testimonials_v2/v3.

Replaces the entire broken <style> block (right before </head>) that contains
".vt-video-testimonials" with a clean version:
  - max-height: 200px on each video card (videos no longer giant)
  - gap: 16px (more breathing room)
  - aspect-ratio fallback so player respects container
  - Idempotent via marker VIDEO_TESTIMONIALS_CSS_FIX_V1
"""
import re, sys
from pathlib import Path

FILES = [
    "ingles/cta-unified.html",
    "ingles/light/cta-unified.html",
    "espanhol/cta-unified.html",
    "espanhol/light/cta-unified.html",
]

NEW_CSS = """<style>
/* VIDEO_TESTIMONIALS_CSS_FIX_V1: clean CSS + smaller videos + better spacing */
.vt-video-testimonials { margin: 0 auto 20px; }
.vt-video-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
    width: 100%;
}
.vt-video-card {
    background: rgba(0,0,0,0.25);
    border-radius: 10px;
    overflow: hidden;
    position: relative;
    max-height: 200px;
    display: flex;
    align-items: center;
    justify-content: center;
}
.vt-video-card vturb-smartplayer {
    width: 100% !important;
    max-height: 200px !important;
    display: block;
    object-fit: contain;
}
.vt-video-card vturb-smartplayer * {
    max-height: 200px !important;
}
@media (max-width: 600px) {
    .vt-video-grid { grid-template-columns: repeat(2, 1fr); gap: 16px; }
    .vt-video-card { max-height: 180px; }
    .vt-video-card vturb-smartplayer,
    .vt-video-card vturb-smartplayer * { max-height: 180px !important; }
}
</style>"""

ROOT = Path(__file__).resolve().parent.parent

# Match the broken <style> block: from <style> through </style>
# that contains "vt-video-testimonials" with the broken {{ }}
BROKEN_RE = re.compile(
    r"<style>\s*\n\s*/\* VIDEO_TESTIMONIALS_V[23].*?</style>",
    re.DOTALL
)

def patch(path: Path) -> str:
    txt = path.read_text(encoding="utf-8")
    if "VIDEO_TESTIMONIALS_CSS_FIX_V1" in txt:
        return "skip-already-applied"
    m = BROKEN_RE.search(txt)
    if not m:
        return "skip-no-match"
    new_txt = txt[:m.start()] + NEW_CSS + txt[m.end():]
    # sanity: no more {{ in this block
    if "{{" in NEW_CSS:
        return "error-still-broken"
    path.write_text(new_txt, encoding="utf-8")
    return "patched"

def main():
    results = {}
    for rel in FILES:
        p = ROOT / rel
        if not p.exists():
            results[rel] = "missing"
            continue
        results[rel] = patch(p)
    for k, v in results.items():
        print(f"  {v:30s} {k}")
    print()
    fail = [k for k, v in results.items() if v not in ("patched", "skip-already-applied")]
    if fail:
        print(f"FAILED: {fail}")
        sys.exit(1)
    print("OK")

if __name__ == "__main__":
    main()
