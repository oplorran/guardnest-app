#!/usr/bin/env python3
"""
patch_video_testimonials_v3.py — VIDEO_TESTIMONIALS_V3

Multi-idioma: aplica VSL removal + 6 video testimonials por idioma.

Uso:
  python3 patch_video_testimonials_v3.py <base_dir> <locale>
  locale: en | es

Mesma logica do V2 mas parametrizado por:
- Diretorio do idioma (ingles, espanhol, ...)
- Lista de 6 video IDs vturb
- Textos da section title em cada idioma

IDEMPOTENTE: marker VIDEO_TESTIMONIALS_V3 no <head>.
NOTA: Se ja foi aplicado V2 (so ingles), V3 detecta marker V2 antigo e PULA
(evita duplicacao). Use script V2 para repatch ingles se precisar.
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- VIDEO_TESTIMONIALS_V3 -->"
MARKER_V2 = "<!-- VIDEO_TESTIMONIALS_V2 -->"  # legado: skip

PROJECT_ID = "d331dfa7-f65a-427e-934f-2c0eb96fde35"

# ============= per-locale config =============
LOCALES = {
    "en": {
        "dir": "ingles",
        "video_ids": [
            "69ea899eeae9df9d91a72796",
            "69ea89a69473e88e641905de",
            "69ea89acc0499600c50add8f",
            "69ea89a23ddf72965955f9e8",
            "69ea899ac0499600c50add67",
            "69ea89969c356ea99e8fcff8",
        ],
        "section_title": "Real Customer Reviews",
        "section_subtitle": "See what people are saying about us",
    },
    "es": {
        "dir": "espanhol",
        "video_ids": [
            "69ea9ee8efb9293f974fedb9",
            "69ea9ee5c0499600c50b13b9",
            "69ea9ee19c356ea99e9005c1",
            "69ea9ed68151708c5bc514a6",
            "69ea9ed98151708c5bc514bc",
            "69ea9edd8151708c5bc514ce",
        ],
        "section_title": "Reseñas Reales de Clientes",
        "section_subtitle": "Mira lo que dicen las personas sobre nosotros",
    },
}

# =============================================================
# PARTE A — phone.html patches
# =============================================================

PHONE_PATCHES = [
    (re.compile(r'\s*<script src="(?:\.\./)+shared/js/vsl-resume\.js"></script>\n'), '\n'),
    (re.compile(r'\s*<script src="(?:\.\./)+shared/js/vsl-tracking\.js" defer></script>\n'), '\n'),
    (re.compile(r'\s*<div id="vslContainer"[^>]*></div>\n'), '\n'),
    (re.compile(r'const VSL_DURATION_MS = \d+;[^\n]*'),
     'const VSL_DURATION_MS = 20000; // VIDEO_TESTIMONIALS_V3: 20s loading (VSL removed)'),
    (re.compile(r'const totalKeys = 25;'),
     'const totalKeys = 4; // VIDEO_TESTIMONIALS_V3: reduced from 25 to fit 20s'),
    (re.compile(r'if \(keyIndex === 4\) \{'), 'if (keyIndex === 1) {'),
    (re.compile(r'if \(keyIndex === 8\) \{'), 'if (keyIndex === 2) {'),
    (re.compile(r'if \(keyIndex === 12\) \{'), 'if (keyIndex === 3) {'),
    (re.compile(r'if \(keyIndex === 16\) \{'), 'if (keyIndex === 4) {'),
    (re.compile(r'if \(keyIndex === 20\) \{'),
     'if (false) { // VIDEO_TESTIMONIALS_V3: dropped (was keyIndex===20)'),
]

LOADVSL_NEUTRALIZE = (
    re.compile(r'function loadVSL\(\) \{[\s\S]*?window\._vslLoaded = true;[\s\S]*?document\.head\.appendChild\(s\);\n\s*\}'),
    'function loadVSL() { /* VIDEO_TESTIMONIALS_V3: VSL removed, no-op */ }',
)
DESTROYVSL_NEUTRALIZE = (
    re.compile(r'function destroyVSL\(\) \{[\s\S]*?vc\.style\.display = \'none\';\s*\}\s*\}'),
    "function destroyVSL() { /* VIDEO_TESTIMONIALS_V3: VSL removed, no-op */ }",
)


def patch_phone(path: Path) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched V3)"
    if MARKER_V2 in text:
        return "skip (V2 marker present — already done)"
    if 'VSL_DURATION_MS' not in text:
        return "skip (no VSL traces)"

    changes = 0
    for pat, rep in PHONE_PATCHES:
        new, n = pat.subn(rep, text)
        if n: text = new; changes += n

    new, n = LOADVSL_NEUTRALIZE[0].subn(LOADVSL_NEUTRALIZE[1], text)
    if n: text = new; changes += n
    new, n = DESTROYVSL_NEUTRALIZE[0].subn(DESTROYVSL_NEUTRALIZE[1], text)
    if n: text = new; changes += n

    if changes == 0:
        return "skip (no patterns matched)"

    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return f"patched [{changes} changes]"


# =============================================================
# PARTE B — cta-unified.html patches
# =============================================================

def build_video_testimonials_html(cfg) -> str:
    cards = []
    for vid in cfg["video_ids"]:
        cards.append(
            f'                <div class="vt-video-card">\n'
            f'                    <vturb-smartplayer id="vid-{vid}" data-vt-pid="{vid}" '
            f'style="display:block;margin:0 auto;width:100%;border-radius:10px;overflow:hidden;"></vturb-smartplayer>\n'
            f'                </div>'
        )
    cards_html = '\n'.join(cards)
    return (
        f'<div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">\n'
        f'            <h3 class="section-title" style="text-align:center;margin-bottom:6px;">{cfg["section_title"]}</h3>\n'
        f'            <p style="text-align:center;color:#8696A0;font-size:13px;margin:0 0 14px;">{cfg["section_subtitle"]}</p>\n'
        f'            <div class="vt-video-grid">\n'
        f'{cards_html}\n'
        f'            </div>\n'
        f'        </div>'
    )


VT_VIDEO_CSS = '''
        /* VIDEO_TESTIMONIALS_V3: video grid */
        .vt-video-testimonials { margin: 0 auto 20px; }
        .vt-video-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 10px;
            width: 100%;
        }
        .vt-video-card {
            background: rgba(0,0,0,0.25);
            border-radius: 10px;
            overflow: hidden;
            min-height: 120px;
            position: relative;
        }
        .vt-video-card vturb-smartplayer { width: 100% !important; display: block; }
        @media (max-width: 600px) {
            .vt-video-grid { grid-template-columns: repeat(2, 1fr); gap: 8px; }
        }
'''


def build_lazy_loader_js(cfg) -> str:
    return f'''<script>
/* VIDEO_TESTIMONIALS_V3: lazy load 6 vturb players via IntersectionObserver */
(function() {{
    var loaded = false;
    function loadAll() {{
        if (loaded) return;
        loaded = true;
        var ids = {cfg["video_ids"]!r};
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


def patch_cta(path: Path, cfg) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched V3)"
    if MARKER_V2 in text:
        return "skip (V2 marker present — already done)"
    if 'class="testimonials-section"' not in text:
        return "skip (no testimonials-section)"

    start_re = re.compile(r'<div class="testimonials-section">')
    m = start_re.search(text)
    if not m:
        return "skip (no testimonials-section open tag)"
    start = m.start()
    pos = m.end()
    depth = 1
    while depth > 0 and pos < len(text):
        next_open = text.find('<div', pos)
        next_close = text.find('</div>', pos)
        if next_close == -1:
            return "skip (unbalanced div)"
        if next_open != -1 and next_open < next_close:
            depth += 1; pos = next_open + 4
        else:
            depth -= 1; pos = next_close + 6
    end = pos
    new_block = build_video_testimonials_html(cfg)
    text = text[:start] + new_block + text[end:]

    text = text.replace('</head>', f'<style>{VT_VIDEO_CSS}</style>\n</head>', 1)
    text = text.replace('</body>', f'{build_lazy_loader_js(cfg)}\n</body>', 1)
    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return "patched [removed text testimonials, added 6 video grid + lazy loader]"


# =============================================================
# Main
# =============================================================

def main(base: Path, locale: str):
    if locale not in LOCALES:
        print(f"ERROR: locale '{locale}' not supported. Use: {list(LOCALES.keys())}"); sys.exit(1)
    cfg = LOCALES[locale]
    print(f"\n=== VIDEO_TESTIMONIALS_V3 [{locale}] in {base} ===\n")
    targets = [
        (f'{cfg["dir"]}/phone.html', lambda p: patch_phone(p)),
        (f'{cfg["dir"]}/light/phone.html', lambda p: patch_phone(p)),
        (f'{cfg["dir"]}/cta-unified.html', lambda p: patch_cta(p, cfg)),
        (f'{cfg["dir"]}/light/cta-unified.html', lambda p: patch_cta(p, cfg)),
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
    if len(sys.argv) != 3:
        print("Usage: patch_video_testimonials_v3.py <base_dir> <locale>"); sys.exit(1)
    main(Path(sys.argv[1]).resolve(), sys.argv[2])
