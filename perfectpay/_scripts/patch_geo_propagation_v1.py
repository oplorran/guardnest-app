#!/usr/bin/env python3
"""
patch_geo_propagation_v1.py — GEO_PROPAGATION_V1

Corrige bug "Unknown" na localizacao do CTA.

PROBLEMA:
  - Phone.html usa 2 fontes de geo:
    1) ipapi.co/json/ no DOMContentLoaded (init de GeoLocation) -> persiste userCity/userState
    2) /api/geo (backend) via _fetchGeo() -> APENAS exibe, nao persiste
  - Quando ipapi.co falha (CORS/rate-limit) ou retorna null, userCity='Unknown' fica salvo
  - O CTA le userCity de localStorage -> mostra "Unknown"
  - Mas o phone screen3 mostra "Miami" porque usa _fetchGeo (backend), que funciona

FIX A — phone.html:
  Patch _fetchGeo: quando /api/geo retornar com sucesso, persistir userCity/userState.
  Mantem fallback para geojs.io. Idempotente via marker.

FIX B — cta-unified.html:
  Quando savedCity esta vazio/null/Unknown, fazer fetch direto ao /api/geo
  e atualizar o profileLocation dinamicamente. Defesa secundaria.

FIX C — phone.html (so quem tem residuo V1):
  Remove a funcao loadVSL (segunda copia) que carregava 2 videos vturb na screen3.
  O VIDEO_TESTIMONIALS_V2/V3 ja moveu testimonials para o CTA;
  ter videos no phone tambem polui a UX e duplica peso.

IDEMPOTENTE: marker GEO_PROPAGATION_V1 no <head>.
Aplica em TODOS os 12 phones e 12 ctas (todos os 6 idiomas heavy+light).
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- GEO_PROPAGATION_V1 -->"

LANG_MAP = {
    "ingles": "en", "ingles/light": "en",
    "espanhol": "es", "espanhol/light": "es",
    "portugues": "pt", "portugues/light": "pt",
    "frances": "fr", "frances/light": "fr",
    "mtz-en": "en", "mtz-en/light": "en",
    "mtz-es": "es", "mtz-es/light": "es",
}

# =========================================================
# FIX A — phone.html: persist /api/geo result to localStorage
# =========================================================

# Original block (with `lang=en`, `lang=es`, etc — we use \w+ to match any):
FETCH_GEO_OLD_RE = re.compile(
    r"async function _fetchGeo\(\) \{\s*\n"
    r"\s*if \(_geoData\) return _geoData;\s*\n"
    r"\s*try \{\s*\n"
    r"\s*const r = await fetch\(ZAPSPY_API \+ '/api/geo\?lang=(\w+)'\);\s*\n"
    r"\s*if \(r\.ok\) \{ const d = await r\.json\(\); if \(d\.success && d\.city\) \{ _geoData = d; return _geoData; \} \}\s*\n"
    r"\s*\} catch\(e\) \{\}"
)

FETCH_GEO_NEW_TPL = """async function _fetchGeo() {{
            if (_geoData) return _geoData;
            try {{
                const r = await fetch(ZAPSPY_API + '/api/geo?lang={lang}');
                if (r.ok) {{ const d = await r.json(); if (d.success && d.city) {{
                    _geoData = d;
                    /* GEO_PROPAGATION_V1: persist backend geo to localStorage so CTA reads it */
                    try {{
                        localStorage.setItem('userCity', d.city);
                        if (d.state) localStorage.setItem('userState', d.state);
                        if (d.country) localStorage.setItem('userCountry', d.country);
                    }} catch(e) {{}}
                    return _geoData;
                }} }}
            }} catch(e) {{}}"""


def patch_phone_geo(text: str) -> tuple:
    """Apply FIX A. Returns (new_text, changed_bool)."""
    new, n = FETCH_GEO_OLD_RE.subn(
        lambda m: FETCH_GEO_NEW_TPL.format(lang=m.group(1)),
        text, count=1,
    )
    return new, n > 0


# =========================================================
# FIX C — phone.html: remove residual V1 loadVSL/destroyVSL
# =========================================================
# Apenas em arquivos que ja foram patched com V2/V3 (EN/ES). Outros idiomas
# nao tem essa funcao.
#
# Bloco a remover (atual em ingles/espanhol):
#   function loadVSL() {
#       if (window._vslLoaded) return;
#       window._vslLoaded = true;
#       var ids = [...];
#       ids.forEach(function(id) { ... });
#   }
#
#   function destroyVSL() {
#       if (!window._vslLoaded) return;
#       var vc = document.getElementById('vslContainer');
#       if (vc) {
#           vc.querySelectorAll('video, audio, iframe').forEach(...);
#       }
#   }

V1_RESIDUE_RE = re.compile(
    r"\s*function loadVSL\(\) \{\s*\n"
    r"\s*if \(window\._vslLoaded\) return;\s*\n"
    r"\s*window\._vslLoaded = true;\s*\n"
    r"\s*var ids = \[[^\]]+\];\s*\n"
    r"\s*ids\.forEach\(function\(id\) \{[\s\S]*?\}\);\s*\n"
    r"\s*\}\s*\n"
    r"\s*\n"
    r"\s*function destroyVSL\(\) \{\s*\n"
    r"\s*if \(!window\._vslLoaded\) return;\s*\n"
    r"\s*var vc = document\.getElementById\('vslContainer'\);\s*\n"
    r"\s*if \(vc\) \{\s*\n"
    r"\s*vc\.querySelectorAll[\s\S]*?\n"
    r"\s*\}\s*\n"
    r"\s*\}"
)

V1_RESIDUE_REPLACEMENT = """
        /* GEO_PROPAGATION_V1: V1 residue removed (loadVSL/destroyVSL with 2 vturb videos in screen3) */
        function loadVSL() { /* no-op */ }
        function destroyVSL() { /* no-op */ }"""


def patch_phone_v1_residue(text: str) -> tuple:
    """Apply FIX C. Returns (new_text, changed_bool)."""
    new, n = V1_RESIDUE_RE.subn(V1_RESIDUE_REPLACEMENT, text, count=1)
    return new, n > 0


# =========================================================
# FIX B — cta-unified.html: fallback fetch /api/geo if userCity empty
# =========================================================
# Existing code (line ~3009-3027 in ingles/cta):
#     var savedCity = localStorage.getItem('userCity');
#     var savedState = localStorage.getItem('userState');
#     ...
#     if (savedCity && locEl && locText) {
#         locText.textContent = savedCity + (savedState ? ', ' + savedState : '');
#         locEl.style.display = 'flex';
#     }
#
# We INJECT a fallback: if savedCity is empty/null/'Unknown', call /api/geo
# and update the DOM + localStorage when it returns.

CTA_GEO_FALLBACK_RE = re.compile(
    r"(if \(savedCity && locEl && locText\) \{\s*\n"
    r"\s*locText\.textContent = savedCity \+ \(savedState \? ', ' \+ savedState : ''\);\s*\n"
    r"\s*locEl\.style\.display = 'flex';\s*\n"
    r"\s*\})"
)

CTA_GEO_FALLBACK_INJECT_TPL = r"""\1

        /* GEO_PROPAGATION_V1: fallback - if userCity empty/Unknown, fetch /api/geo from backend */
        (function() {{
            var needsFetch = !savedCity || savedCity === 'null' || savedCity === 'Unknown' || savedCity === '';
            if (!needsFetch || !locEl || !locText) return;
            var apiBase = (window.ZAPSPY_API_URL || 'https://zapspy-funnel-production.up.railway.app');
            fetch(apiBase + '/api/geo?lang={lang}').then(function(r){{ return r.ok ? r.json() : null; }}).then(function(d) {{
                if (d && d.success && d.city) {{
                    var label = d.city + (d.state ? ', ' + d.state : '');
                    locText.textContent = label;
                    locEl.style.display = 'flex';
                    try {{
                        localStorage.setItem('userCity', d.city);
                        if (d.state) localStorage.setItem('userState', d.state);
                        if (d.country) localStorage.setItem('userCountry', d.country);
                    }} catch(e) {{}}
                    /* Update scarcity city if present */
                    var scCity = document.getElementById('scarcityCity');
                    if (scCity) scCity.textContent = ' in ' + d.city;
                }}
            }}).catch(function(){{}});
        }})();"""


def patch_cta_geo_fallback(text: str, lang: str) -> tuple:
    new, n = CTA_GEO_FALLBACK_RE.subn(
        CTA_GEO_FALLBACK_INJECT_TPL.format(lang=lang),
        text, count=1,
    )
    return new, n > 0


# =========================================================
# File-level patchers
# =========================================================

def patch_phone_file(path: Path) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched)"
    if 'async function _fetchGeo' not in text:
        return "skip (no _fetchGeo)"

    changes = []
    text, ok = patch_phone_geo(text)
    if ok: changes.append("fix_A_geo_persist")

    text, ok = patch_phone_v1_residue(text)
    if ok: changes.append("fix_C_v1_residue_removed")

    if not changes:
        return "skip (no patterns matched)"

    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


def patch_cta_file(path: Path, lang: str) -> str:
    text = path.read_text(encoding='utf-8')
    if MARKER in text:
        return "skip (already patched)"
    if 'savedCity && locEl && locText' not in text:
        return "skip (no expected pattern in CTA)"

    text, ok = patch_cta_geo_fallback(text, lang)
    if not ok:
        return "skip (regex did not match)"

    text = text.replace('<!DOCTYPE html>', f'<!DOCTYPE html>\n{MARKER}', 1)
    path.write_text(text, encoding='utf-8')
    return "patched [fix_B_cta_fallback]"


def main(base: Path):
    print(f"\n=== GEO_PROPAGATION_V1 in {base} ===\n")
    counts = {'patched': 0, 'skip': 0, 'missing': 0}
    for d, lang in LANG_MAP.items():
        for variant in ['phone.html', 'cta-unified.html']:
            rel = f"{d}/{variant}"
            p = base / rel
            if not p.exists():
                print(f"  ⚠ {rel}: missing"); counts['missing'] += 1; continue
            if variant == 'phone.html':
                result = patch_phone_file(p)
            else:
                result = patch_cta_file(p, lang)
            mk = "✅" if result.startswith("patched") else "·"
            print(f"  {mk} {rel} [{lang}]: {result}")
            if result.startswith("patched"): counts['patched'] += 1
            else: counts['skip'] += 1
    print(f"\nSummary: {counts['patched']} patched, {counts['skip']} skipped, {counts['missing']} missing")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: patch_geo_propagation_v1.py <base_dir>"); sys.exit(1)
    main(Path(sys.argv[1]).resolve())
