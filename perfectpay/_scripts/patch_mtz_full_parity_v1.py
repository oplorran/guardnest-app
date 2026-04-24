#!/usr/bin/env python3
"""
MTZ_FULL_PARITY_V1
Traz os 4 funis Monetizze (mtz-en, mtz-es x heavy+light) ao mesmo nivel
visual dos funis EN/ES ativos.

Aplica em ordem:
  1) Substitui testimonials-section inteira por carousel de videos
     - mtz-en reusa os 6 IDs vturb do EN
     - mtz-es reusa os 6 IDs vturb do ES
  2) Complete buff: anchor $497+$197 -> $97, save $400 80%, badge BEST DEAL
     - floatingCta anchor $197 -> $497
     - margin-top payment-methods 18px -> 42px
  3) Objection breakers (4 cards) antes de pricing
  4) Competitor attack (tabela vs mSpy + quote + microcopy) entre OB e pricing
  5) Contrast fix (CSS sólido high-contrast nos blocos OB e CA)
  6) Insere FAQs novos somente se faqSection existir (nao existe em MTZ - skip)

Atomic write. Idempotente via marker MTZ_FULL_PARITY_V1.
"""
import re, sys, os, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def atomic_write_text(path: Path, data: str):
    encoded = data.encode("utf-8")
    fd, tmp = tempfile.mkstemp(prefix=".tmp_" + path.name + "_", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
        os.replace(tmp, str(path))
    except Exception:
        try: os.unlink(tmp)
        except OSError: pass
        raise

# ============================================================================
# VIDEO IDS (reused from EN/ES)
# ============================================================================
VIDEO_IDS_EN = [
    "69ea899eeae9df9d91a72796",
    "69ea89a69473e88e641905de",
    "69ea89acc0499600c50add8f",
    "69ea89a23ddf72965955f9e8",
    "69ea899ac0499600c50add67",
    "69ea89969c356ea99e8fcff8",
]
VIDEO_IDS_ES = [
    "69ea9ee8efb9293f974fedb9",
    "69ea9ee5c0499600c50b13b9",
    "69ea9ee19c356ea99e9005c1",
    "69ea9ed68151708c5bc514a6",
    "69ea9ed98151708c5bc514bc",
    "69ea9edd8151708c5bc514ce",
]

# ============================================================================
# LOCALES
# ============================================================================
LOCALES = {
    "mtz-en": {
        "files": ["mtz-en/cta-unified.html", "mtz-en/light/cta-unified.html"],
        "video_ids": VIDEO_IDS_EN,
        "testi_title": "Real Customer Reviews",
        "testi_sub": "See what people are saying about us",
        "save_old": "Save $100 · 50% off",
        "save_new": "Save $400 · 80% off",
        "badge_old": "★ MOST CHOSEN • 73%",
        "badge_new": "★ BEST DEAL · $400 OFF",
        "ob_title": "Why we're different from everything you've tried",
        "ob_sub": "Built for people who've been burned by spy apps that didn't work.",
        "ob_cards": [
            ("\U0001F4F1", "No app to install", "No APK, no jailbreak, no root. Just the phone number."),
            ("\U0001F513", "No phone access needed", "You'll never touch their device. 100% remote."),
            ("\U0001F47B", "Completely invisible", "No notification. No \u201cnew device connected.\u201d They never find out."),
            ("\U0001F4B0", "Burned before? 60-day refund", "If you don't get clear answers, we refund every cent. No questions."),
        ],
        "ca_title": "WhatsApp Spy vs other spy apps",
        "ca_sub": "Side-by-side based on each company's public documentation.",
        "ca_col_us": "WhatsApp Spy",
        "ca_col_them": "mSpy / FlexiSpy / Cocospy",
        "ca_rows": [
            ("Need to install an app on target's phone", "No \u2014 just the number", "Yes (APK or iOS profile)"),
            ("Need physical access to target's device", "Never", "Yes (15\u201320 min minimum)"),
            ("Need their iCloud/Google password", "No", "Often required"),
            ("Risk of \"new device connected\" alert", "Zero", "Possible"),
            ("Average setup time", "2 minutes", "30+ minutes (often fails)"),
            ("Money back if it doesn't work", "60 days, no questions", "Limited / pro-rated"),
        ],
        "ca_disclaimer": "* Trademarks belong to their respective owners. Comparison based on publicly available product documentation as of 2025.",
        "ca_quote": "\u201cI tried mSpy first \u2014 wasted 3 hours and never got it working. With this I had clear answers in 5 minutes.\u201d",
        "ca_quote_author": "\u2014 Maria, 34 \u00b7 verified buyer",
        "ca_microcopy": "Used by 12,847 people who tried other apps and got nothing.",
    },
    "mtz-es": {
        "files": ["mtz-es/cta-unified.html", "mtz-es/light/cta-unified.html"],
        "video_ids": VIDEO_IDS_ES,
        "testi_title": "Rese\u00f1as reales de clientes",
        "testi_sub": "Mira lo que dice la gente sobre nosotros",
        "save_old": "Ahorra $100 · 50% off",
        "save_new": "Ahorra $400 · 80% off",
        "badge_old": "★ MÁS ELEGIDO • 73%",
        "badge_new": "★ MEJOR OFERTA · $400 OFF",
        "ob_title": "Por qu\u00e9 somos diferentes de todo lo que probaste",
        "ob_sub": "Hecho para quienes ya fueron estafados por apps espia que no funcionaron.",
        "ob_cards": [
            ("\U0001F4F1", "Sin app que instalar", "Sin APK, sin jailbreak, sin root. Solo el n\u00famero."),
            ("\U0001F513", "Sin tocar su tel\u00e9fono", "No tocas su dispositivo. 100% remoto."),
            ("\U0001F47B", "Totalmente invisible", "Sin notificaci\u00f3n. Sin \u201cnuevo dispositivo conectado.\u201d Nunca lo descubre."),
            ("\U0001F4B0", "\u00bfTe estafaron antes? Reembolso 60 d\u00edas", "Si no obtienes respuestas claras, te devolvemos cada centavo. Sin preguntas."),
        ],
        "ca_title": "WhatsApp Spy vs otras apps esp\u00eda",
        "ca_sub": "Comparaci\u00f3n basada en la documentaci\u00f3n p\u00fablica de cada empresa.",
        "ca_col_us": "WhatsApp Spy",
        "ca_col_them": "mSpy / FlexiSpy / Cocospy",
        "ca_rows": [
            ("Instalar una app en el tel\u00e9fono objetivo", "No \u2014 solo el n\u00famero", "S\u00ed (APK o perfil iOS)"),
            ("Acceso f\u00edsico al dispositivo objetivo", "Nunca", "S\u00ed (15\u201320 min m\u00ednimo)"),
            ("Necesita su contrase\u00f1a de iCloud/Google", "No", "A menudo s\u00ed"),
            ("Riesgo de alerta \u201cnuevo dispositivo conectado\u201d", "Cero", "Posible"),
            ("Tiempo promedio de configuraci\u00f3n", "2 minutos", "30+ minutos (suele fallar)"),
            ("Reembolso si no funciona", "60 d\u00edas, sin preguntas", "Limitado / prorrateado"),
        ],
        "ca_disclaimer": "* Las marcas registradas pertenecen a sus respectivos due\u00f1os. Comparaci\u00f3n basada en documentaci\u00f3n p\u00fablica de los productos a 2025.",
        "ca_quote": "\u201cProb\u00e9 mSpy primero \u2014 perd\u00ed 3 horas y nunca lo hice funcionar. Con esto tuve respuestas claras en 5 minutos.\u201d",
        "ca_quote_author": "\u2014 Mar\u00eda, 34 \u00b7 compra verificada",
        "ca_microcopy": "Usado por 12,847 personas que probaron otras apps y no obtuvieron nada.",
    },
}

# ============================================================================
# CSS BLOCKS (high-contrast, copied from CONTRAST_FIX_V1)
# ============================================================================

CAROUSEL_CSS = """<style>
/* MTZ_FULL_PARITY_V1 - video carousel */
.vt-video-testimonials { margin: 0 auto 20px; position: relative; }
.vt-carousel-wrap { position: relative; max-width: 320px; margin: 0 auto; }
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
    position: absolute; top: 50%; transform: translateY(-50%);
    width: 36px; height: 36px; border-radius: 50%;
    background: rgba(0,0,0,0.55); color: #fff; border: none;
    font-size: 20px; line-height: 1; cursor: pointer; z-index: 5;
    display: flex; align-items: center; justify-content: center;
    user-select: none; -webkit-tap-highlight-color: transparent;
}
.vt-arrow:active { background: rgba(0,0,0,0.75); }
.vt-arrow-prev { left: -8px; }
.vt-arrow-next { right: -8px; }
.vt-dots { display: flex; justify-content: center; gap: 8px; margin-top: 14px; }
.vt-dot {
    width: 8px; height: 8px; border-radius: 50%;
    background: rgba(255,255,255,0.3); border: none; cursor: pointer; padding: 0;
    transition: all 0.25s ease;
}
.vt-dot.active { background: #25D366; width: 24px; border-radius: 4px; }
body.theme-light .vt-arrow { background: rgba(0,0,0,0.45); }
body.theme-light .vt-dot { background: rgba(0,0,0,0.2); }
@media (min-width: 600px) {
    .vt-carousel-wrap { max-width: 360px; }
    .vt-carousel-slide vturb-smartplayer { max-width: 320px !important; }
}
</style>"""

OB_CSS = """<style>
/* MTZ_FULL_PARITY_V1 - objection breakers */
.objection-breakers {
    margin: 12px 8px 24px;
    padding: 20px 14px 18px;
    background: #111827;
    border: 1px solid rgba(34,197,94,0.40);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ob-title { text-align: center; color: #ffffff; font-size: 17px; font-weight: 800; margin: 0 0 6px; line-height: 1.25; }
.ob-sub { text-align: center; color: #cbd5e1; font-size: 13px; margin: 0 0 14px; line-height: 1.4; }
.ob-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
.ob-card {
    background: #1f2937;
    border: 1px solid rgba(34,197,94,0.25);
    border-radius: 11px;
    padding: 12px 10px 14px;
    display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
    min-height: 100px;
}
.ob-icon { font-size: 24px; line-height: 1; margin-bottom: 4px; }
.ob-headline { color: #4ade80; font-size: 13.5px; font-weight: 800; line-height: 1.2; margin: 0; }
.ob-text { color: #e5e7eb; font-size: 12px; line-height: 1.4; margin: 0; }
body.theme-light .objection-breakers { background: #ffffff; border-color: rgba(34,197,94,0.50); box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
body.theme-light .ob-title { color: #111827; }
body.theme-light .ob-sub { color: #4b5563; }
body.theme-light .ob-card { background: #f0fdf4; border-color: rgba(34,197,94,0.30); }
body.theme-light .ob-headline { color: #15803d; }
body.theme-light .ob-text { color: #1f2937; }
@media (min-width: 600px) {
    .ob-grid { grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .ob-card { min-height: 120px; }
}
</style>"""

CA_CSS = """<style>
/* MTZ_FULL_PARITY_V1 - competitor attack */
.comp-attack {
    margin: 0 8px 22px;
    padding: 20px 14px 16px;
    background: #111827;
    border: 1px solid rgba(239,68,68,0.35);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ca-title { text-align: center; color: #ffffff; font-size: 17px; font-weight: 800; margin: 0 0 6px; line-height: 1.25; }
.ca-sub { text-align: center; color: #cbd5e1; font-size: 12.5px; margin: 0 0 14px; line-height: 1.4; }
.ca-table-wrap {
    overflow-x: auto; -webkit-overflow-scrolling: touch;
    border-radius: 10px; border: 1px solid rgba(255,255,255,0.10);
    background: #0b1220;
}
.ca-table { width: 100%; border-collapse: collapse; font-size: 12.5px; color: #e5e7eb; min-width: 480px; }
.ca-table th, .ca-table td {
    padding: 10px 11px; border-top: 1px solid rgba(255,255,255,0.08);
    text-align: left; line-height: 1.35;
}
.ca-table thead th {
    background: #1f2937; border-top: none;
    font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.5px;
    color: #cbd5e1; font-weight: 800;
}
.ca-table thead th.col-us { color: #ffffff; background: #166534; }
.ca-table thead th.col-them { color: #ffffff; background: #991b1b; }
.ca-table td.cell-us { color: #4ade80; background: rgba(34,197,94,0.10); font-weight: 700; text-align: center; }
.ca-table td.cell-them { color: #fca5a5; background: rgba(239,68,68,0.08); text-align: center; font-weight: 600; }
.ca-disclaimer { color: #9ca3af; font-size: 10.5px; margin: 12px 4px 0; line-height: 1.4; text-align: left; }
.ca-quote {
    margin: 18px 8px 18px; padding: 18px 16px 16px;
    background: #111827; border-left: 4px solid #22c55e; border-radius: 10px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.20);
}
.ca-quote-text { color: #ffffff; font-size: 14.5px; font-style: italic; line-height: 1.5; margin: 0 0 10px; font-weight: 500; }
.ca-quote-author { color: #cbd5e1; font-size: 12.5px; margin: 0; font-weight: 600; }
.ca-microcopy { text-align: center; color: #fbbf24; font-size: 13px; margin: 8px 8px 18px; line-height: 1.4; font-weight: 700; }
body.theme-light .comp-attack { background: #ffffff; border-color: rgba(239,68,68,0.40); box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
body.theme-light .ca-title { color: #111827; }
body.theme-light .ca-sub { color: #4b5563; }
body.theme-light .ca-table-wrap { background: #ffffff; border-color: #e5e7eb; }
body.theme-light .ca-table { color: #1f2937; }
body.theme-light .ca-table thead th { color: #4b5563; background: #f3f4f6; }
body.theme-light .ca-table thead th.col-us { color: #ffffff; background: #16a34a; }
body.theme-light .ca-table thead th.col-them { color: #ffffff; background: #dc2626; }
body.theme-light .ca-table td.cell-us { color: #15803d; background: #f0fdf4; }
body.theme-light .ca-table td.cell-them { color: #b91c1c; background: #fef2f2; }
body.theme-light .ca-disclaimer { color: #6b7280; }
body.theme-light .ca-quote { background: #f0fdf4; border-left-color: #16a34a; }
body.theme-light .ca-quote-text { color: #111827; }
body.theme-light .ca-quote-author { color: #4b5563; }
body.theme-light .ca-microcopy { color: #b45309; }
@media (min-width: 600px) { .ca-table { min-width: 0; font-size: 13.5px; } }
</style>"""

# ============================================================================
# HTML BUILDERS
# ============================================================================
def build_carousel(loc):
    slides = []
    for vid in loc["video_ids"]:
        slides.append(
            f'<div class="vt-carousel-slide">'
            f'<vturb-smartplayer id="vid-{vid}" data-vt-pid="{vid}" '
            f'style="display:block;margin:0 auto;width:100%;border-radius:10px;overflow:hidden;">'
            f'</vturb-smartplayer></div>'
        )
    slides_html = "".join(slides)
    return f'''<!-- Testimonials -->
        <div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">
            <h3 class="section-title" style="text-align:center;margin-bottom:6px;">{loc["testi_title"]}</h3>
            <p style="text-align:center;color:#8696A0;font-size:13px;margin:0 0 14px;">{loc["testi_sub"]}</p>
            <div class="vt-carousel-wrap">
                <button class="vt-arrow vt-arrow-prev" aria-label="Previous" type="button">&#10094;</button>
                <div class="vt-carousel-track" id="vtCarouselTrack">{slides_html}</div>
                <button class="vt-arrow vt-arrow-next" aria-label="Next" type="button">&#10095;</button>
            </div>
            <div class="vt-dots" id="vtCarouselDots"></div>
            <script>
            (function(){{
                var track = document.getElementById('vtCarouselTrack');
                var dotsBox = document.getElementById('vtCarouselDots');
                if (!track || !dotsBox) return;
                var slides = track.querySelectorAll('.vt-carousel-slide');
                var n = slides.length;
                if (!n) return;
                for (var i = 0; i < n; i++) {{
                    var d = document.createElement('button');
                    d.className = 'vt-dot' + (i === 0 ? ' active' : '');
                    d.setAttribute('data-idx', i);
                    d.setAttribute('aria-label', 'Go to slide ' + (i+1));
                    d.type = 'button';
                    dotsBox.appendChild(d);
                }}
                var dots = dotsBox.querySelectorAll('.vt-dot');
                function activeIdx(){{
                    var w = track.clientWidth;
                    if (!w) return 0;
                    return Math.round(track.scrollLeft / w);
                }}
                function setActive(i){{
                    for (var k = 0; k < dots.length; k++) dots[k].classList.toggle('active', k === i);
                }}
                function pauseAllVideos(){{
                    var players = track.querySelectorAll('vturb-smartplayer');
                    for (var p = 0; p < players.length; p++) {{
                        try {{
                            var pl = players[p];
                            if (pl.pause) {{ pl.pause(); }}
                            else if (pl.shadowRoot) {{
                                var v = pl.shadowRoot.querySelector('video');
                                if (v && !v.paused) v.pause();
                            }}
                        }} catch(e){{}}
                    }}
                }}
                var swipeIdx = 0;
                track.addEventListener('scroll', function(){{
                    var i = activeIdx();
                    setActive(i);
                    if (i !== swipeIdx) {{ pauseAllVideos(); swipeIdx = i; }}
                }}, {{ passive: true }});
                dotsBox.addEventListener('click', function(e){{
                    var t = e.target;
                    if (!t.classList || !t.classList.contains('vt-dot')) return;
                    var i = parseInt(t.getAttribute('data-idx'), 10) || 0;
                    pauseAllVideos();
                    track.scrollTo({{ left: i * track.clientWidth, behavior: 'smooth' }});
                }});
                var prev = document.querySelector('.vt-arrow-prev');
                var next = document.querySelector('.vt-arrow-next');
                if (prev) prev.addEventListener('click', function(){{
                    var i = Math.max(0, activeIdx() - 1);
                    pauseAllVideos();
                    track.scrollTo({{ left: i * track.clientWidth, behavior: 'smooth' }});
                }});
                if (next) next.addEventListener('click', function(){{
                    var i = Math.min(n - 1, activeIdx() + 1);
                    pauseAllVideos();
                    track.scrollTo({{ left: i * track.clientWidth, behavior: 'smooth' }});
                }});
            }})();
            </script>
        </div>
        <script>
        /* MTZ_FULL_PARITY_V1: lazy load 6 vturb players via IntersectionObserver */
        (function(){{
            function loadAll() {{
                var ids = {loc["video_ids"]};
                ids.forEach(function(id) {{
                    var s = document.createElement('script');
                    s.src = 'https://scripts.converteai.net/d331dfa7-f65a-427e-934f-2c0eb96fde35/players/' + id + '/v4/player.js';
                    s.async = true;
                    document.head.appendChild(s);
                }});
            }}
            var section = document.getElementById('vtTestimonialsSection');
            if (!section) return;
            if (!('IntersectionObserver' in window)) {{ loadAll(); return; }}
            var obs = new IntersectionObserver(function(entries) {{
                entries.forEach(function(e) {{
                    if (e.isIntersecting) {{ loadAll(); obs.disconnect(); }}
                }});
            }}, {{ rootMargin: '300px' }});
            obs.observe(section);
        }})();
        </script>'''

def build_objection_breakers(loc):
    cards_html = []
    for icon, head, text in loc["ob_cards"]:
        cards_html.append(
            f'                <div class="ob-card">\n'
            f'                    <div class="ob-icon">{icon}</div>\n'
            f'                    <h4 class="ob-headline">{head}</h4>\n'
            f'                    <p class="ob-text">{text}</p>\n'
            f'                </div>'
        )
    return f"""<!-- OBJECTION_BREAKERS_V1 -->
        <div class="objection-breakers">
            <h3 class="ob-title">{loc["ob_title"]}</h3>
            <p class="ob-sub">{loc["ob_sub"]}</p>
            <div class="ob-grid">
{chr(10).join(cards_html)}
            </div>
        </div>
        <!-- /OBJECTION_BREAKERS_V1 -->
"""

def build_competitor_attack(loc):
    rows_html = []
    for feature, us, them in loc["ca_rows"]:
        rows_html.append(
            f'                            <tr>\n'
            f'                                <td>{feature}</td>\n'
            f'                                <td class="cell-us">\u2705 {us}</td>\n'
            f'                                <td class="cell-them">\u274c {them}</td>\n'
            f'                            </tr>'
        )
    return (
        f'<!-- COMPETITOR_ATTACK_V1 -->\n'
        f'        <div class="comp-attack">\n'
        f'            <h3 class="ca-title">{loc["ca_title"]}</h3>\n'
        f'            <p class="ca-sub">{loc["ca_sub"]}</p>\n'
        f'            <div class="ca-table-wrap">\n'
        f'                <table class="ca-table">\n'
        f'                    <thead>\n'
        f'                        <tr>\n'
        f'                            <th>Feature</th>\n'
        f'                            <th class="col-us">{loc["ca_col_us"]}</th>\n'
        f'                            <th class="col-them">{loc["ca_col_them"]} *</th>\n'
        f'                        </tr>\n'
        f'                    </thead>\n'
        f'                    <tbody>\n'
        + "\n".join(rows_html) + "\n"
        f'                    </tbody>\n'
        f'                </table>\n'
        f'            </div>\n'
        f'            <p class="ca-disclaimer">{loc["ca_disclaimer"]}</p>\n'
        f'        </div>\n'
        f'        <div class="ca-quote">\n'
        f'            <p class="ca-quote-text">{loc["ca_quote"]}</p>\n'
        f'            <p class="ca-quote-author">{loc["ca_quote_author"]}</p>\n'
        f'        </div>\n'
        f'        <p class="ca-microcopy">\u2728 {loc["ca_microcopy"]}</p>\n'
        f'        <!-- /COMPETITOR_ATTACK_V1 -->\n'
    )

# ============================================================================
# COMPLETE BUFF strings
# ============================================================================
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

FLOAT_OLD = '<span id="fctaAnchor" style="text-decoration:line-through;color:#8e8e93;font-weight:400;">$197</span>'
FLOAT_NEW = '<span id="fctaAnchor" style="text-decoration:line-through;color:#8e8e93;font-weight:400;">$497</span>'

SPACING_OLD = '<div class="payment-methods" aria-label="Accepted payment methods" style="display:flex;justify-content:center;align-items:center;gap:14px;margin-top:18px;flex-wrap:wrap;">'
SPACING_NEW = '<div class="payment-methods" aria-label="Accepted payment methods" style="display:flex;justify-content:center;align-items:center;gap:14px;margin-top:42px;flex-wrap:wrap;">'

PRICING_ANCHOR = '<!-- Pricing -->\n        <div class="pricing-section" id="pricing">'
CSS_ANCHOR = "</head>"
TESTI_RE = re.compile(
    r'<!-- Testimonials -->\s*<div class="testimonials-section">.*?</div>\s*</div>',
    re.DOTALL
)
# Some files might have testimonials-section without the comment header - fallback:
TESTI_FALLBACK_RE = re.compile(
    r'<div class="testimonials-section">.*?</div>\s*(?=<div class="cta-social"|<!-- Pricing|<div class="pricing-section)',
    re.DOTALL
)

def patch_file(path: Path, locale: dict) -> str:
    txt = path.read_text(encoding="utf-8")
    if "MTZ_FULL_PARITY_V1" in txt:
        return "skip-already-applied"

    changes = []

    # 1) CSS injections (3 blocks before </head>)
    if CSS_ANCHOR not in txt:
        return "skip-no-head"
    css_combo = CAROUSEL_CSS + "\n" + OB_CSS + "\n" + CA_CSS + "\n"
    txt = txt.replace(CSS_ANCHOR, css_combo + CSS_ANCHOR, 1)
    changes.append("css")

    # 2) Replace testimonials-section with carousel
    carousel_html = build_carousel(locale)
    m_t = TESTI_RE.search(txt)
    if m_t:
        txt = txt[:m_t.start()] + carousel_html + txt[m_t.end():]
        changes.append("carousel(testi-replaced)")
    else:
        m_t2 = TESTI_FALLBACK_RE.search(txt)
        if m_t2:
            txt = txt[:m_t2.start()] + carousel_html + "\n        " + txt[m_t2.end():]
            changes.append("carousel(fallback)")
        else:
            return f"skip-no-testimonials-section [changes-so-far={changes}]"

    # 3) Insert objection breakers + competitor attack BEFORE pricing
    if PRICING_ANCHOR not in txt:
        return f"skip-no-pricing-anchor [changes={changes}]"
    block = build_objection_breakers(locale) + "        " + build_competitor_attack(locale)
    txt = txt.replace(PRICING_ANCHOR, block + "        " + PRICING_ANCHOR, 1)
    changes.append("ob+ca")

    # 4) Complete buff
    if ANCHOR_OLD in txt:
        txt = txt.replace(ANCHOR_OLD, ANCHOR_NEW, 1)
        changes.append("anchor-double")
    if locale["save_old"] in txt:
        txt = txt.replace(locale["save_old"], locale["save_new"], 1)
        changes.append("save-text")
    if locale["badge_old"] in txt:
        txt = txt.replace(locale["badge_old"], locale["badge_new"], 1)
        changes.append("badge-text")
    if FLOAT_OLD in txt:
        txt = txt.replace(FLOAT_OLD, FLOAT_NEW, 1)
        changes.append("float-anchor")
    if SPACING_OLD in txt:
        txt = txt.replace(SPACING_OLD, SPACING_NEW, 1)
        changes.append("spacing")

    # 5) Marker
    txt = txt.replace(
        "</body>",
        "<!-- MTZ_FULL_PARITY_V1 -->\n</body>",
        1
    )

    atomic_write_text(path, txt)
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
