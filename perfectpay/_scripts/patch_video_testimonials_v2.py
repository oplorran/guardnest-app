#!/usr/bin/env python3
"""
patch_video_testimonials_v2.py — VIDEO_TESTIMONIALS_V2

Aplica em INGLES (heavy + light) — 4 arquivos:
  perfectpay/ingles/phone.html
  perfectpay/ingles/light/phone.html
  perfectpay/ingles/cta-unified.html
  perfectpay/ingles/light/cta-unified.html

PARTE A — phone.html:
  1. Remove <div id="vslContainer">
  2. Remove scripts vsl-resume.js e vsl-tracking.js
  3. Reduz VSL_DURATION_MS para 20000 (20s)
  4. Reduz totalKeys de 25 para 4 (caber em 20s)
  5. Ajusta intel reveals: keyIndex 4/8/12/16/20 -> 1/2/3/4 (caber em 4 keys)
  6. Reduz timeout de geo/wa-check para 12000 (de 35000)
  7. Remove chamadas loadVSL()/destroyVSL() (vira no-op safe-guard)

PARTE B — cta-unified.html:
  1. Substitui as 3 testimonial-item de TEXTO por 6 vturb video players
  2. Layout: grid 3 col desktop, 2 col mobile
  3. Lazy load: IntersectionObserver carrega scripts converteai so quando
     a section entra no viewport (5% threshold)
  4. Mantem container .testimonials-section (so muda body interno)

IDEMPOTENTE: marker VIDEO_TESTIMONIALS_V2 no <head>.
Se ja foi aplicado, skip total.
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- VIDEO_TESTIMONIALS_V2 -->"

# ============= VIDEO IDS (ordem dep1 -> dep6) =============
VIDEO_IDS = [
    "69ea899eeae9df9d91a72796",  # dep1
    "69ea89a69473e88e641905de",  # dep2
    "69ea89acc0499600c50add8f",  # dep3
    "69ea89a23ddf72965955f9e8",  # dep4
    "69ea899ac0499600c50add67",  # dep5
    "69ea89969c356ea99e8fcff8",  # dep6
]
PROJECT_ID = "d331dfa7-f65a-427e-934f-2c0eb96fde35"

# =============================================================
# PARTE A — phone.html patches
# =============================================================

PHONE_PATCHES = [
    # 1) Remove vsl-resume.js script line (handles both ../ and ../../ paths)
    (
        re.compile(r'\s*<script src="(?:\.\./)+shared/js/vsl-resume\.js"></script>\n'),
        '\n',
    ),
    # 2) Remove vsl-tracking.js script line
    (
        re.compile(r'\s*<script src="(?:\.\./)+shared/js/vsl-tracking\.js" defer></script>\n'),
        '\n',
    ),
    # 3) Remove vslContainer div
    (
        re.compile(r'\s*<div id="vslContainer"[^>]*></div>\n'),
        '\n',
    ),
    # 4) VSL_DURATION_MS -> 20000 (handles both 398000 and 45000)
    (
        re.compile(r'const VSL_DURATION_MS = \d+;[^\n]*'),
        'const VSL_DURATION_MS = 20000; // VIDEO_TESTIMONIALS_V2: 20s loading (VSL removed)',
    ),
    # 5) totalKeys = 25 -> 4
    (
        re.compile(r'const totalKeys = 25;'),
        'const totalKeys = 4; // VIDEO_TESTIMONIALS_V2: reduced from 25 to fit 20s',
    ),
    # 6) Intel reveal: keyIndex === 4 -> 1
    (
        re.compile(r'if \(keyIndex === 4\) \{'),
        'if (keyIndex === 1) {',
    ),
    # 7) Intel reveal: keyIndex === 8 -> 2
    (
        re.compile(r'if \(keyIndex === 8\) \{'),
        'if (keyIndex === 2) {',
    ),
    # 8) Intel reveal: keyIndex === 12 -> 3
    (
        re.compile(r'if \(keyIndex === 12\) \{'),
        'if (keyIndex === 3) {',
    ),
    # 9) Intel reveal: keyIndex === 16 -> 4
    (
        re.compile(r'if \(keyIndex === 16\) \{'),
        'if (keyIndex === 4) {',
    ),
    # 10) Intel reveal keyIndex === 20 -> never (drop, > totalKeys)
    # We replace with a comment so IF body becomes dead code
    (
        re.compile(r'if \(keyIndex === 20\) \{'),
        'if (false) { // VIDEO_TESTIMONIALS_V2: dropped (was keyIndex===20)',
    ),
]

PHONE_LOADVSL_NEUTRALIZE = (
    re.compile(r'function loadVSL\(\) \{[\s\S]*?window\._vslLoaded = true;[\s\S]*?document\.head\.appendChild\(s\);\n\s*\}'),
    'function loadVSL() { /* VIDEO_TESTIMONIALS_V2: VSL removed, no-op */ }',
)

PHONE_DESTROYVSL_NEUTRALIZE = (
    re.compile(r'function destroyVSL\(\) \{[\s\S]*?vc\.style\.display = \'none\';\s*\}\s*\}'),
    "function destroyVSL() { /* VIDEO_TESTIMONIALS_V2: VSL removed, no-op */ }",
)


def patch_phone(path: Path) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched)"
    if 'vslContainer' not in text and 'VSL_DURATION_MS' not in text:
        return "skip (no VSL traces)"

    original = text
    changes = []

    for pat, rep in PHONE_PATCHES:
        new, n = pat.subn(rep, text)
        if n:
            text = new
            changes.append(f"{pat.pattern[:40]}*{n}")

    new, n = PHONE_LOADVSL_NEUTRALIZE[0].subn(PHONE_LOADVSL_NEUTRALIZE[1], text)
    if n: text = new; changes.append("loadVSL_noop")
    new, n = PHONE_DESTROYVSL_NEUTRALIZE[0].subn(PHONE_DESTROYVSL_NEUTRALIZE[1], text)
    if n: text = new; changes.append("destroyVSL_noop")

    if not changes:
        return "skip (no patterns matched)"

    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return f"patched [{len(changes)} changes]"


# =============================================================
# PARTE B — cta-unified.html patches
# =============================================================

def build_video_testimonials_html() -> str:
    """Build the new HTML block: 6 vturb players in grid + lazy loader."""
    cards = []
    for i, vid in enumerate(VIDEO_IDS, start=1):
        cards.append(
            f'                <div class="vt-video-card">\n'
            f'                    <vturb-smartplayer id="vid-{vid}" data-vt-pid="{vid}" '
            f'style="display:block;margin:0 auto;width:100%;border-radius:10px;overflow:hidden;"></vturb-smartplayer>\n'
            f'                </div>'
        )
    cards_html = '\n'.join(cards)

    return f'''<div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">
            <h3 class="section-title" style="text-align:center;margin-bottom:6px;">Real Customer Reviews</h3>
            <p style="text-align:center;color:#8696A0;font-size:13px;margin:0 0 14px;">See what people are saying about us</p>
            <div class="vt-video-grid">
{cards_html}
            </div>
        </div>'''


VT_VIDEO_CSS = '''
        /* VIDEO_TESTIMONIALS_V2: video grid */
        .vt-video-testimonials {{ margin: 0 auto 20px; }}
        .vt-video-grid {{
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 10px;
            width: 100%;
        }}
        .vt-video-card {{
            background: rgba(0,0,0,0.25);
            border-radius: 10px;
            overflow: hidden;
            min-height: 120px;
            position: relative;
        }}
        .vt-video-card vturb-smartplayer {{
            width: 100% !important;
            display: block;
        }}
        @media (max-width: 600px) {{
            .vt-video-grid {{ grid-template-columns: repeat(2, 1fr); gap: 8px; }}
        }}
'''

VT_LAZY_LOADER_JS = f'''
<script>
/* VIDEO_TESTIMONIALS_V2: lazy load 6 vturb players via IntersectionObserver */
(function() {{
    var loaded = false;
    function loadAll() {{
        if (loaded) return;
        loaded = true;
        var ids = {VIDEO_IDS!r};
        ids.forEach(function(vid) {{
            var s = document.createElement('script');
            s.src = 'https://scripts.converteai.net/{PROJECT_ID}/players/' + vid + '/v4/player.js';
            s.async = true;
            document.head.appendChild(s);
        }});
    }}
    function init() {{
        var section = document.getElementById('vtTestimonialsSection');
        if (!section) return;
        if (!('IntersectionObserver' in window)) {{ loadAll(); return; }}
        var obs = new IntersectionObserver(function(entries) {{
            entries.forEach(function(e) {{
                if (e.isIntersecting) {{ loadAll(); obs.disconnect(); }}
            }});
        }}, {{ rootMargin: '200px', threshold: 0.05 }});
        obs.observe(section);
    }}
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
}})();
</script>
'''


def patch_cta(path: Path) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched)"
    if 'class="testimonials-section"' not in text:
        return "skip (no testimonials-section)"

    # Remove the entire <div class="testimonials-section">...</div> block.
    # The block contains 3 testimonial-item children. We match greedily until the
    # closing </div> that matches the opening div.
    # Strategy: find opening, then count divs.
    start_re = re.compile(r'<div class="testimonials-section">')
    m = start_re.search(text)
    if not m:
        return "skip (no testimonials-section open tag)"

    start = m.start()
    # Walk forward counting <div and </div until balance is 0
    pos = m.end()
    depth = 1
    while depth > 0 and pos < len(text):
        next_open = text.find('<div', pos)
        next_close = text.find('</div>', pos)
        if next_close == -1:
            return "skip (unbalanced div)"
        if next_open != -1 and next_open < next_close:
            depth += 1
            pos = next_open + 4
        else:
            depth -= 1
            pos = next_close + 6
    end = pos  # position right after </div>
    # Replace the whole block with new video grid
    new_block = build_video_testimonials_html()
    text = text[:start] + new_block + text[end:]

    # Add CSS just before </style> of the first <style> block
    css_re = re.compile(r'(/\* Testimonials \*/[\s\S]{0,80}?\.testimonials-section)')
    if not re.search(r'VIDEO_TESTIMONIALS_V2: video grid', text):
        # Inject CSS right after first </style>'s sibling? Easiest: prepend before </head>
        text = text.replace('</head>', f'<style>{VT_VIDEO_CSS}</style>\n</head>', 1)

    # Add lazy loader JS before </body>
    text = text.replace('</body>', f'{VT_LAZY_LOADER_JS}\n</body>', 1)

    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return "patched [removed 3 text testimonials, added 6 video grid + lazy loader]"


# =============================================================
# Main
# =============================================================

def main(base: Path):
    print(f"\n=== VIDEO_TESTIMONIALS_V2 in {base} ===\n")
    targets = [
        ('ingles/phone.html', patch_phone),
        ('ingles/light/phone.html', patch_phone),
        ('ingles/cta-unified.html', patch_cta),
        ('ingles/light/cta-unified.html', patch_cta),
    ]
    counts = {'patched': 0, 'skip': 0, 'missing': 0}
    for rel, func in targets:
        p = base / rel
        if not p.exists():
            print(f"  ⚠ {rel}: file missing"); counts['missing'] += 1; continue
        result = func(p)
        marker = "✅" if result.startswith("patched") else "·"
        print(f"  {marker} {rel}: {result}")
        if result.startswith("patched"): counts['patched'] += 1
        else: counts['skip'] += 1
    print(f"\nSummary: {counts['patched']} patched, {counts['skip']} skipped, {counts['missing']} missing")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: patch_video_testimonials_v2.py <base_dir>"); sys.exit(1)
    main(Path(sys.argv[1]).resolve())
