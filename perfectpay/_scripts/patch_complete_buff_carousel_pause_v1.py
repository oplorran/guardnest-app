#!/usr/bin/env python3
"""
COMPLETE_BUFF_CAROUSEL_PAUSE_V1
3 fixes em 1 patch para EN+ES (heavy+light) - 4 arquivos:

1) Carousel pause: pausa todos vturb players ao trocar slide
2) Complete buff:
   - Dupla ancora ($497 grande riscado + $197 menor riscado) -> $97
   - Save $100 50% -> Save $400 80%
   - Badge MOST CHOSEN 73% -> BEST DEAL $400 OFF
   - floatingCta anchor $197 -> $497
3) Spacing: 24px entre tier-grid e payment-methods

Idempotente via marker COMPLETE_BUFF_CAROUSEL_PAUSE_V1.
"""
import re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LOCALES = {
    "en": {
        "files": ["ingles/cta-unified.html", "ingles/light/cta-unified.html"],
        "save_old": "Save $100 · 50% off",
        "save_new": "Save $400 · 80% off",
        "badge_old": "★ MOST CHOSEN • 73%",
        "badge_new": "★ BEST DEAL · $400 OFF",
    },
    "es": {
        "files": ["espanhol/cta-unified.html", "espanhol/light/cta-unified.html"],
        "save_old": "Ahorra $100 · 50% off",
        "save_new": "Ahorra $400 · 80% off",
        "badge_old": "★ MÁS ELEGIDO • 73%",
        "badge_new": "★ MEJOR OFERTA · $400 OFF",
    },
}

# === FIX 1: carousel pause snippet ===
# Inject inside the dotsBox.click handler and arrows handler
# We add a helper pauseAll() and call it before scrollTo
PAUSE_INJECT_OLD = """                track.addEventListener('scroll', function(){
                    setActive(activeIdx());
                }, { passive: true });"""

PAUSE_INJECT_NEW = """                function pauseAllVideos(){
                    var players = track.querySelectorAll('vturb-smartplayer');
                    for (var p = 0; p < players.length; p++) {
                        try {
                            var pl = players[p];
                            if (pl.pause) { pl.pause(); }
                            else if (pl.shadowRoot) {
                                var v = pl.shadowRoot.querySelector('video');
                                if (v && !v.paused) v.pause();
                            }
                        } catch(e){}
                    }
                }
                track.addEventListener('scroll', function(){
                    setActive(activeIdx());
                }, { passive: true });"""

# Inject pauseAllVideos() before each scrollTo in dots/arrows handlers
SCROLL_OLD_DOTS = """dotsBox.addEventListener('click', function(e){
                    var t = e.target;
                    if (!t.classList || !t.classList.contains('vt-dot')) return;
                    var i = parseInt(t.getAttribute('data-idx'), 10) || 0;
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

SCROLL_NEW_DOTS = """dotsBox.addEventListener('click', function(e){
                    var t = e.target;
                    if (!t.classList || !t.classList.contains('vt-dot')) return;
                    var i = parseInt(t.getAttribute('data-idx'), 10) || 0;
                    pauseAllVideos();
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

SCROLL_OLD_PREV = """if (prev) prev.addEventListener('click', function(){
                    var i = Math.max(0, activeIdx() - 1);
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

SCROLL_NEW_PREV = """if (prev) prev.addEventListener('click', function(){
                    var i = Math.max(0, activeIdx() - 1);
                    pauseAllVideos();
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

SCROLL_OLD_NEXT = """if (next) next.addEventListener('click', function(){
                    var i = Math.min(n - 1, activeIdx() + 1);
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

SCROLL_NEW_NEXT = """if (next) next.addEventListener('click', function(){
                    var i = Math.min(n - 1, activeIdx() + 1);
                    pauseAllVideos();
                    track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
                });"""

# Also pause when scroll-snap finishes via swipe (debounced)
SWIPE_PAUSE_OLD = """                track.addEventListener('scroll', function(){
                    setActive(activeIdx());
                }, { passive: true });"""
# We'll add a scrollend-like detection:
SWIPE_PAUSE_NEW = """                var swipeIdx = 0;
                track.addEventListener('scroll', function(){
                    var i = activeIdx();
                    setActive(i);
                    if (i !== swipeIdx) { pauseAllVideos(); swipeIdx = i; }
                }, { passive: true });"""

# === FIX 2: Complete card price block (anchor) ===
# Old:
#   <div class="tier-anchor-wrap">
#       <span class="tier-anchor">$197</span>
#       <div class="tier-price"><span class="tier-currency">$</span>97</div>
#   </div>
# New:
#   <div class="tier-anchor-wrap">
#       <div class="tier-anchor-stack">
#           <span class="tier-anchor-big">$497</span>
#           <span class="tier-anchor">$197</span>
#       </div>
#       <div class="tier-price"><span class="tier-currency">$</span>97</div>
#   </div>
ANCHOR_OLD = """<div class="tier-anchor-wrap">
                        <span class="tier-anchor">$197</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>"""

ANCHOR_NEW = """<div class="tier-anchor-wrap">
                        <div class="tier-anchor-stack" style="display:flex;flex-direction:column;align-items:center;gap:2px;margin-bottom:6px;">
                            <span class="tier-anchor-big" style="text-decoration:line-through;color:#9ca3af;font-size:18px;font-weight:700;opacity:0.85;">$497</span>
                            <span class="tier-anchor" style="font-size:14px;">$197</span>
                        </div>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>"""

# === FIX 2b: floatingCta anchor ===
FLOAT_OLD = '<span id="fctaAnchor" style="text-decoration:line-through;color:#8e8e93;font-weight:400;">$197</span>'
FLOAT_NEW = '<span id="fctaAnchor" style="text-decoration:line-through;color:#8e8e93;font-weight:400;">$497</span>'

# === FIX 3: spacing - add margin-bottom to Complete card ===
# Easier: add margin-top to .payment-methods (currently 18px -> 42px = +24)
SPACING_OLD = '<div class="payment-methods" aria-label="Accepted payment methods" style="display:flex;justify-content:center;align-items:center;gap:14px;margin-top:18px;flex-wrap:wrap;">'
SPACING_NEW = '<div class="payment-methods" aria-label="Accepted payment methods" style="display:flex;justify-content:center;align-items:center;gap:14px;margin-top:42px;flex-wrap:wrap;">'


def patch_file(path: Path, locale: dict) -> str:
    txt = path.read_text(encoding="utf-8")
    if "COMPLETE_BUFF_CAROUSEL_PAUSE_V1" in txt:
        return "skip-already-applied"

    changes = []

    # --- Carousel pause: inject pauseAllVideos() helper + hooks ---
    if SWIPE_PAUSE_OLD in txt:
        # Replace scroll listener with version that detects index change + pauses
        txt = txt.replace(SWIPE_PAUSE_OLD, PAUSE_INJECT_NEW.replace(
            """track.addEventListener('scroll', function(){
                    setActive(activeIdx());
                }, { passive: true });""",
            """var swipeIdx = 0;
                track.addEventListener('scroll', function(){
                    var i = activeIdx();
                    setActive(i);
                    if (i !== swipeIdx) { pauseAllVideos(); swipeIdx = i; }
                }, { passive: true });"""
        ), 1)
        changes.append("pause-helper")
    else:
        return "skip-no-carousel-found"

    if SCROLL_OLD_DOTS in txt:
        txt = txt.replace(SCROLL_OLD_DOTS, SCROLL_NEW_DOTS, 1)
        changes.append("dots-pause")
    if SCROLL_OLD_PREV in txt:
        txt = txt.replace(SCROLL_OLD_PREV, SCROLL_NEW_PREV, 1)
        changes.append("prev-pause")
    if SCROLL_OLD_NEXT in txt:
        txt = txt.replace(SCROLL_OLD_NEXT, SCROLL_NEW_NEXT, 1)
        changes.append("next-pause")

    # --- Anchor double ---
    if ANCHOR_OLD in txt:
        txt = txt.replace(ANCHOR_OLD, ANCHOR_NEW, 1)
        changes.append("anchor-double")
    else:
        return "skip-anchor-mismatch"

    # --- Save badge text ---
    if locale["save_old"] in txt:
        txt = txt.replace(locale["save_old"], locale["save_new"], 1)
        changes.append("save-text")

    # --- Badge text ---
    if locale["badge_old"] in txt:
        txt = txt.replace(locale["badge_old"], locale["badge_new"], 1)
        changes.append("badge-text")

    # --- floatingCta anchor ---
    if FLOAT_OLD in txt:
        txt = txt.replace(FLOAT_OLD, FLOAT_NEW, 1)
        changes.append("float-anchor")

    # --- Spacing ---
    if SPACING_OLD in txt:
        txt = txt.replace(SPACING_OLD, SPACING_NEW, 1)
        changes.append("spacing")

    # Marker
    txt = txt.replace(
        "<!-- 3-TIER-PRICING-V1 -->",
        "<!-- 3-TIER-PRICING-V1 -->\n        <!-- COMPLETE_BUFF_CAROUSEL_PAUSE_V1 -->",
        1
    )

    path.write_text(txt, encoding="utf-8")
    return "patched [" + ",".join(changes) + "]"

def main():
    results = {}
    for locale_key, locale in LOCALES.items():
        for rel in locale["files"]:
            p = ROOT / rel
            if not p.exists():
                results[rel] = "missing"
                continue
            results[rel] = patch_file(p, locale)
    for k, v in results.items():
        print(f"  {v}")
        print(f"    -> {k}")
    print()
    fail = [k for k, v in results.items() if not v.startswith("patched") and not v.startswith("skip-already")]
    if fail:
        print(f"FAILED: {fail}")
        sys.exit(1)
    print("OK")

if __name__ == "__main__":
    main()
