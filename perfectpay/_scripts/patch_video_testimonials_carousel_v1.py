#!/usr/bin/env python3
"""
VIDEO_TESTIMONIALS_CAROUSEL_V1
Converts video testimonials grid -> mobile-first carousel (1 video per view).

- 1 video visible at a time (vertical 9:16 native, max-width 280px)
- Native scroll-snap horizontal (touch swipe)
- Prev/next arrows + dots indicator
- Lazy load preserved (existing IntersectionObserver still works - same IDs)
- Idempotent via marker VIDEO_TESTIMONIALS_CAROUSEL_V1
- Replaces both broken CSS and grid HTML in 4 files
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
/* VIDEO_TESTIMONIALS_CAROUSEL_V1: mobile-first carousel */
.vt-video-testimonials { margin: 0 auto 20px; position: relative; }
.vt-carousel-wrap {
    position: relative;
    max-width: 320px;
    margin: 0 auto;
}
.vt-carousel-track {
    display: flex;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scroll-behavior: smooth;
    -webkit-overflow-scrolling: touch;
    gap: 0;
    scrollbar-width: none;
    -ms-overflow-style: none;
    padding: 4px 0;
}
.vt-carousel-track::-webkit-scrollbar { display: none; }
.vt-carousel-slide {
    flex: 0 0 100%;
    scroll-snap-align: center;
    scroll-snap-stop: always;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 4px;
    box-sizing: border-box;
}
.vt-carousel-slide vturb-smartplayer {
    width: 100% !important;
    max-width: 280px !important;
    display: block;
    border-radius: 12px;
    overflow: hidden;
}
.vt-arrow {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: rgba(0,0,0,0.55);
    color: #fff;
    border: none;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
}
.vt-arrow:active { background: rgba(0,0,0,0.75); }
.vt-arrow-prev { left: -8px; }
.vt-arrow-next { right: -8px; }
.vt-dots {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin-top: 14px;
}
.vt-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: rgba(255,255,255,0.3);
    border: none;
    cursor: pointer;
    padding: 0;
    transition: all 0.25s ease;
}
.vt-dot.active {
    background: #25D366;
    width: 24px;
    border-radius: 4px;
}
body.theme-light .vt-arrow { background: rgba(0,0,0,0.45); }
body.theme-light .vt-dot { background: rgba(0,0,0,0.2); }
body.theme-light .vt-dot.active { background: #25D366; }
@media (min-width: 600px) {
    .vt-carousel-wrap { max-width: 360px; }
    .vt-carousel-slide vturb-smartplayer { max-width: 320px !important; }
}
</style>"""

# Match either the FIX_V1 clean block OR the older V2/V3 broken block
OLD_CSS_RE = re.compile(
    r"<style>\s*\n\s*/\* VIDEO_TESTIMONIALS_(?:CSS_FIX_V1|V[23])\b.*?</style>",
    re.DOTALL
)

# Match the .vt-video-grid HTML - inner contains 6 vt-video-card divs followed
# by EXACTLY the grid closer. Use a tempered greedy token: any chars NOT
# starting a new vt-video-grid, followed by 6 cards, then the closing </div>.
# Simpler approach: find the opening, then walk to find the matching </div>
# by counting nested <div ...> ... </div>. We do this in code, not regex.

CAROUSEL_HTML = '''<div class="vt-carousel-wrap">
                <button class="vt-arrow vt-arrow-prev" aria-label="Previous" type="button">&#10094;</button>
                <div class="vt-carousel-track" id="vtCarouselTrack">__SLIDES__</div>
                <button class="vt-arrow vt-arrow-next" aria-label="Next" type="button">&#10095;</button>
            </div>
            <div class="vt-dots" id="vtCarouselDots"></div>
            <script>
            (function(){
                var track = document.getElementById('vtCarouselTrack');
                var dotsBox = document.getElementById('vtCarouselDots');
                if (!track || !dotsBox) return;
                var slides = track.querySelectorAll('.vt-carousel-slide');
                var n = slides.length;
                if (!n) return;
                for (var i = 0; i < n; i++) {
                    var d = document.createElement('button');
                    d.className = 'vt-dot' + (i === 0 ? ' active' : '');
                    d.setAttribute('data-idx', i);
                    d.setAttribute('aria-label', 'Go to slide ' + (i+1));
                    d.type = 'button';
                    dotsBox.appendChild(d);
                }
                var dots = dotsBox.querySelectorAll('.vt-dot');
                function activeIdx(){
                    var w = track.clientWidth;
                    if (!w) return 0;
                    return Math.round(track.scrollLeft / w);
                }
                function setActive(i){
                    for (var k = 0; k < dots.length; k++) dots[k].classList.toggle('active', k === i);
                }
                track.addEventListener('scroll', function(){
                    setActive(activeIdx());
                }, { passive: true });
                dotsBox.addEventListener('click', function(e){
                    var t = e.target;
                    if (!t.classList || !t.classList.contains('vt-dot')) return;
                    var i = parseInt(t.getAttribute('data-idx'), 10) || 0;
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });
                var prev = document.querySelector('.vt-arrow-prev');
                var next = document.querySelector('.vt-arrow-next');
                if (prev) prev.addEventListener('click', function(){
                    var i = Math.max(0, activeIdx() - 1);
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });
                if (next) next.addEventListener('click', function(){
                    var i = Math.min(n - 1, activeIdx() + 1);
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });
            })();
            </script>'''

ROOT = Path(__file__).resolve().parent.parent

def transform_grid(grid_inner: str) -> str:
    """Convert <div class='vt-video-card'>...</div> blocks to slides."""
    cards = re.findall(r'<div class="vt-video-card">\s*(.*?)\s*</div>', grid_inner, re.DOTALL)
    if not cards:
        return None
    slides = []
    for c in cards:
        slides.append(f'<div class="vt-carousel-slide">{c.strip()}</div>')
    return "".join(slides)

def patch(path: Path) -> str:
    txt = path.read_text(encoding="utf-8")
    if "VIDEO_TESTIMONIALS_CAROUSEL_V1" in txt:
        return "skip-already-applied"

    # 1) Replace CSS block
    m_css = OLD_CSS_RE.search(txt)
    if not m_css:
        return "skip-no-css-match"
    txt = txt[:m_css.start()] + NEW_CSS + txt[m_css.end():]

    # 2) Find <div class="vt-video-grid"> ... </div> with balanced div counting
    open_tag = '<div class="vt-video-grid">'
    start = txt.find(open_tag)
    if start < 0:
        return "skip-no-grid-match"
    inner_start = start + len(open_tag)
    depth = 1
    i = inner_start
    div_open_re = re.compile(r'<div\b', re.IGNORECASE)
    div_close_re = re.compile(r'</div\s*>', re.IGNORECASE)
    end = -1
    while i < len(txt):
        m_open = div_open_re.search(txt, i)
        m_close = div_close_re.search(txt, i)
        if not m_close:
            return "skip-grid-unbalanced"
        if m_open and m_open.start() < m_close.start():
            depth += 1
            i = m_open.end()
        else:
            depth -= 1
            i = m_close.end()
            if depth == 0:
                end = m_close.start()  # position of the </div> that closes vt-video-grid
                close_end = m_close.end()
                break
    if end < 0:
        return "skip-grid-unbalanced"
    grid_inner = txt[inner_start:end]
    slides_html = transform_grid(grid_inner)
    if not slides_html:
        return "skip-no-cards"
    new_block = CAROUSEL_HTML.replace("__SLIDES__", slides_html)
    txt = txt[:start] + new_block + txt[close_end:]

    path.write_text(txt, encoding="utf-8")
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
