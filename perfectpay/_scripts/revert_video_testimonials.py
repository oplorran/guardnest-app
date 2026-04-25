#!/usr/bin/env python3
"""revert_video_testimonials.py — REVERT_VSL_V1

Desfaz VIDEO_TESTIMONIALS_V2 (EN) e V3 (ES) e restaura a VSL completa em phone.html
+ remove os videos depoimento dos cta-unified.html (sem repor nada).

ESCOPO:
  phone.html (8 arquivos) — restaura VSL com botao manual no final:
    perfectpay/ingles/phone.html        | EN  | player 69d4f6d649922114cb89b55b | 398000ms (6:38)
    perfectpay/ingles/light/phone.html  | EN  | idem
    perfectpay/mtz-en/phone.html        | EN  | idem
    perfectpay/mtz-en/light/phone.html  | EN  | idem
    perfectpay/espanhol/phone.html      | ES  | player 69d4f79f0651771d3da7013e | 442000ms (7:22)
    perfectpay/espanhol/light/phone.html| ES  | idem
    perfectpay/mtz-es/phone.html        | ES  | idem
    perfectpay/mtz-es/light/phone.html  | ES  | idem

  cta-unified.html (8 arquivos) — REMOVE bloco vt-video-testimonials sem repor:
    EN: ingles/, ingles/light/, mtz-en/, mtz-en/light/
    ES: espanhol/, espanhol/light/, mtz-es/, mtz-es/light/

PARTE A — phone.html:
  1. Restaura <div id="vslContainer"> dentro de #screen3 (antes de bf-target-profile)
  2. Restaura scripts vsl-resume.js + vsl-tracking.js no <head>
  3. Restaura loadVSL() / destroyVSL() funcionais
  4. VSL_DURATION_MS: 20000 -> 398000 (EN) ou 442000 (ES)
  5. totalKeys: 4 -> 25
  6. Intel reveals: 1/2/3/4 -> 4/8/12/16; reativa keyIndex===20
  7. Remove auto-redirect no final do hacking; injeta BOTAO MANUAL "Continue"
  8. Remove marker VIDEO_TESTIMONIALS_V2/V3

PARTE B — cta-unified.html:
  1. Remove <div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">...</div>
  2. Remove bloco <style>...VIDEO_TESTIMONIALS...</style>
  3. Remove <script>...lazy load 6 vturb players...</script>
  4. NAO injeta nada no lugar (deixa o cta sem secao de depoimento)
  5. Remove marker

IDEMPOTENTE: se o phone nao tem o marker mas tambem nao tem mais o pattern do V2, skip.
"""

import re
import sys
from pathlib import Path

# Configuracao por idioma
LANG_CONFIG = {
    'en': {
        'player_id': '69d4f6d649922114cb89b55b',
        'project_id': 'd331dfa7-f65a-427e-934f-2c0eb96fde35',
        'vsl_duration': 398000,  # 6:38 minutos
        'continue_label': 'Continue',
        'continue_hint': "Click below to access your target's full data",
    },
    'es': {
        'player_id': '69d4f79f0651771d3da7013e',
        'project_id': 'd331dfa7-f65a-427e-934f-2c0eb96fde35',
        'vsl_duration': 442000,  # 7:22 minutos
        'continue_label': 'Continuar',
        'continue_hint': 'Haz clic abajo para acceder a los datos completos del objetivo',
    },
}


# =============================================================
# PARTE A - phone.html
# =============================================================

VSL_RESUME_TAG = '    <script src="../shared/js/vsl-resume.js"></script>\n'
VSL_TRACKING_TAG = '    <script src="../shared/js/vsl-tracking.js" defer></script>\n'
VSL_RESUME_TAG_LIGHT = '    <script src="../../shared/js/vsl-resume.js"></script>\n'
VSL_TRACKING_TAG_LIGHT = '    <script src="../../shared/js/vsl-tracking.js" defer></script>\n'

VSL_CONTAINER_DIV = '                    <div id="vslContainer" style="width:100%;margin-bottom:16px;border-radius:12px;overflow:hidden;"></div>\n'


def build_loadvsl(player_id: str, project_id: str) -> str:
    return f"""        function loadVSL() {{
            if (window._vslLoaded) return;
            window._vslLoaded = true;
            var vc = document.getElementById('vslContainer');
            if (!vc) return;
            var player = document.createElement('vturb-smartplayer');
            player.id = 'vid-{player_id}';
            player.style.cssText = 'display:block;margin:0 auto;width:100%;';
            vc.appendChild(player);
            var s = document.createElement('script');
            s.src = 'https://scripts.converteai.net/{project_id}/players/{player_id}/v4/player.js';
            s.async = true;
            document.head.appendChild(s);
        }}"""


DESTROYVSL = """        function destroyVSL() {
            if (!window._vslLoaded) return;
            var vc = document.getElementById('vslContainer');
            if (vc) {
                vc.querySelectorAll('video, audio, iframe').forEach(function(el) {
                    if (el.pause) el.pause();
                    if (el.src) el.src = '';
                });
                vc.style.display = 'none';
            }
        }"""


# =============================================================
# Manual Continue button (REPLACES auto-redirect at end of hacking)
# =============================================================
# Old code:
#   setTimeout(() => {
#       destroyVSL();
#       const urlParams = new URLSearchParams(window.location.search);
#       const gender = urlParams.get('gender') || localStorage.getItem('targetGender') || '';
#       const genderParam = gender ? '&gender=' + gender : '';
#       window.location.href = (typeof TrackingUtils!=='undefined') ? TrackingUtils.appendUTMs('conversas.html?phone=' + encodeURIComponent(currentPhone) + genderParam) : 'conversas.html?phone=' + encodeURIComponent(currentPhone) + genderParam;
#   }, 1500);
#   return;
# New code: shows a Continue button (no auto-redirect)


def build_manual_continue_block(label: str, hint: str) -> str:
    """Replaces the auto-redirect block. The button only navigates when clicked."""
    # IMPORTANT: keep currentPhone in the closure (var declared at top of <script>)
    return f"""                    setTimeout(() => {{
                        var terminal = document.getElementById('terminal');
                        if (terminal && !document.getElementById('manualContinueBtn')) {{
                            var wrap = document.createElement('div');
                            wrap.id = 'manualContinueBtnWrap';
                            wrap.style.cssText = 'margin:24px auto 12px;text-align:center;animation:fadeIn 0.6s ease-out;';
                            wrap.innerHTML = '<p style="color:#8696A0;font-size:13px;margin:0 0 12px;">{hint}</p>' +
                                '<button id="manualContinueBtn" type="button" style="background:linear-gradient(135deg,#25D366,#128C7E);color:#fff;border:none;padding:16px 36px;border-radius:30px;font-size:16px;font-weight:700;cursor:pointer;box-shadow:0 6px 20px rgba(37,211,102,.35);min-width:220px;letter-spacing:.3px;">{label} \u2192</button>';
                            terminal.parentNode.insertBefore(wrap, terminal.nextSibling);
                            document.getElementById('manualContinueBtn').addEventListener('click', function() {{
                                this.disabled = true;
                                this.textContent = 'Loading...';
                                destroyVSL();
                                var urlParams = new URLSearchParams(window.location.search);
                                var gender = urlParams.get('gender') || localStorage.getItem('targetGender') || '';
                                var genderParam = gender ? '&gender=' + gender : '';
                                window.location.href = (typeof TrackingUtils!=='undefined') ? TrackingUtils.appendUTMs('conversas.html?phone=' + encodeURIComponent(currentPhone) + genderParam) : 'conversas.html?phone=' + encodeURIComponent(currentPhone) + genderParam;
                            }});
                        }}
                    }}, 1500);
                    return;"""


# Regex to match the auto-redirect setTimeout block (covers both EN inline form and ES navUrl form)
AUTO_REDIRECT_RE = re.compile(
    r"setTimeout\(\(\) => \{\s*\n\s*destroyVSL\(\);\s*\n\s*const urlParams = new URLSearchParams\(window\.location\.search\);\s*\n\s*const gender = urlParams\.get\('gender'\) \|\| localStorage\.getItem\('targetGender'\) \|\| '';\s*\n\s*const genderParam = gender \? '&gender=' \+ gender : '';\s*\n\s*(?:var navUrl = 'conversas\.html\?phone=' \+ encodeURIComponent\(currentPhone\) \+ genderParam;\s*\n\s*window\.location\.href = \(typeof TrackingUtils!=='undefined'\) \? TrackingUtils\.appendUTMs\(navUrl\) : navUrl;|window\.location\.href = \(typeof TrackingUtils!=='undefined'\) \? TrackingUtils\.appendUTMs\('conversas\.html\?phone=' \+ encodeURIComponent\(currentPhone\) \+ genderParam\) : 'conversas\.html\?phone=' \+ encodeURIComponent\(currentPhone\) \+ genderParam;)\s*\n\s*\}, 1500\);\s*\n\s*return;"
)

# Regex to match the loadVSL no-op
LOADVSL_NOOP_RE = re.compile(
    r"function loadVSL\(\) \{ /\* VIDEO_TESTIMONIALS_V[23]: VSL removed, no-op \*/ \}"
)
DESTROYVSL_NOOP_RE = re.compile(
    r"function destroyVSL\(\) \{ /\* VIDEO_TESTIMONIALS_V[23]: VSL removed, no-op \*/ \}"
)


def patch_phone(path: Path, lang: str, is_light: bool) -> str:
    text = path.read_text(encoding='utf-8')

    # Sanity checks
    has_marker = 'VIDEO_TESTIMONIALS_V' in text
    has_old_duration = 'VSL_DURATION_MS = 20000' in text
    has_auto_redirect = AUTO_REDIRECT_RE.search(text) is not None
    if not (has_marker or has_old_duration or has_auto_redirect):
        return "skip (already reverted or never patched)"
    if 'VSL_DURATION_MS' not in text:
        return "skip (no VSL_DURATION_MS — odd state)"

    cfg = LANG_CONFIG[lang]
    changes = []

    # 1) Remove markers
    new = text.replace('<!-- VIDEO_TESTIMONIALS_V2 -->\n', '')
    new = new.replace('<!-- VIDEO_TESTIMONIALS_V3 -->\n', '')
    new = new.replace('<!-- VIDEO_TESTIMONIALS_V2 -->', '')
    new = new.replace('<!-- VIDEO_TESTIMONIALS_V3 -->', '')
    if new != text:
        text = new
        changes.append('marker_removed')

    # 2) Restore vsl-resume / vsl-tracking script tags (in <head>, after first <link rel="stylesheet">)
    if 'vsl-resume.js' not in text:
        resume = VSL_RESUME_TAG_LIGHT if is_light else VSL_RESUME_TAG
        tracking = VSL_TRACKING_TAG_LIGHT if is_light else VSL_TRACKING_TAG
        # Insert right before </head>
        text = text.replace('</head>', f'{resume}{tracking}</head>', 1)
        changes.append('vsl_scripts_restored')

    # 3) Restore <div id="vslContainer"> inside #screen3
    if 'id="vslContainer"' not in text:
        # Insert right before <div class="bf-target-profile" id="bfTargetProfile" ...
        marker_re = re.compile(r'(\n\s*)(<div class="bf-target-profile" id="bfTargetProfile")')
        m = marker_re.search(text)
        if m:
            text = text[:m.start()] + '\n' + VSL_CONTAINER_DIV + m.group(0).lstrip('\n') + text[m.end():]
            changes.append('vsl_container_restored')

    # 4) Restore loadVSL/destroyVSL functions
    new, n = LOADVSL_NOOP_RE.subn(build_loadvsl(cfg['player_id'], cfg['project_id']), text)
    if n:
        text = new
        changes.append(f'loadVSL_restored*{n}')
    new, n = DESTROYVSL_NOOP_RE.subn(DESTROYVSL, text)
    if n:
        text = new
        changes.append(f'destroyVSL_restored*{n}')

    # 5) VSL_DURATION_MS: 20000 -> 398000 (EN) or 442000 (ES)
    new, n = re.subn(
        r"const VSL_DURATION_MS = 20000;[^\n]*",
        f"const VSL_DURATION_MS = {cfg['vsl_duration']};",
        text,
    )
    if n:
        text = new
        changes.append(f"vsl_duration_{cfg['vsl_duration']}*{n}")

    # 6) totalKeys: 4 -> 25
    new, n = re.subn(
        r"const totalKeys = 4;[^\n]*",
        "const totalKeys = 25;",
        text,
    )
    if n:
        text = new
        changes.append(f'totalKeys_25*{n}')

    # 7) Intel reveals: 1/2/3/4 -> 4/8/12/16
    intel_map = [
        (r'if \(keyIndex === 1\) \{', 'if (keyIndex === 4) {'),
        (r'if \(keyIndex === 2\) \{', 'if (keyIndex === 8) {'),
        (r'if \(keyIndex === 3\) \{', 'if (keyIndex === 12) {'),
        (r'if \(keyIndex === 4\) \{', 'if (keyIndex === 16) {'),
    ]
    # IMPORTANT: process in reverse to avoid cascading rewrites
    # (e.g. if we rewrite "===1" to "===4" first, the next regex would match it again)
    for old, new_repl in reversed(intel_map):
        new, n = re.subn(old, new_repl, text, count=1)
        if n:
            text = new
            changes.append(f'intel_{old[15:18]}*{n}')

    # 8) Reactivate keyIndex===20 (was: if (false) { // VIDEO_TESTIMONIALS...dropped (was keyIndex===20))
    new, n = re.subn(
        r"if \(false\) \{ // VIDEO_TESTIMONIALS_V[23]: dropped \(was keyIndex===20\)",
        "if (keyIndex === 20) {",
        text,
    )
    if n:
        text = new
        changes.append(f'intel_20*{n}')

    # 9) Replace auto-redirect with manual Continue button
    new, n = AUTO_REDIRECT_RE.subn(
        build_manual_continue_block(cfg['continue_label'], cfg['continue_hint']),
        text,
    )
    if n:
        text = new
        changes.append(f'manual_continue_btn*{n}')

    if not changes:
        return "skip (no patterns matched)"

    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


# =============================================================
# PARTE B - cta-unified.html
# =============================================================

# The video testimonials block is wrapped in a single root div with class
# "testimonials-section vt-video-testimonials" id="vtTestimonialsSection"
# We strip that whole div + its contents.

VT_VIDEO_BLOCK_RE = re.compile(
    r'<div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">[\s\S]*?</div>\s*</div>',
    re.MULTILINE,
)

# Lazy loader script (inside <script>...</script>) — match by VIDEO_TESTIMONIALS comment marker
VT_LAZY_SCRIPT_RE = re.compile(
    r'\s*<script>\s*\n?/\* VIDEO_TESTIMONIALS_V[23]: lazy load 6 vturb players via IntersectionObserver \*/[\s\S]*?</script>',
    re.MULTILINE,
)

# CSS injected as an extra <style>VT_VIDEO_CSS</style> just before </head>
# Matches both V2/V3 (`video grid`) and CAROUSEL_V1 (`mobile-first carousel`)
VT_CSS_RE = re.compile(
    r'\s*<style>\s*\n?\s*/\* VIDEO_TESTIMONIALS_(V[23]: video grid|CAROUSEL_V1: mobile-first carousel) \*/[\s\S]*?</style>',
    re.MULTILINE,
)


def patch_cta(path: Path) -> str:
    text = path.read_text(encoding='utf-8')

    if 'vt-video-testimonials' not in text and 'VIDEO_TESTIMONIALS_V' not in text:
        return "skip (no video testimonials block)"

    original = text
    changes = []

    # 1) Remove the video grid block (more aggressive: balanced div walker)
    if 'vt-video-testimonials' in text:
        start_re = re.compile(r'<div class="testimonials-section vt-video-testimonials" id="vtTestimonialsSection">')
        m = start_re.search(text)
        if m:
            start = m.start()
            # Find the matching closing </div> by counting depth
            pos = m.end()
            depth = 1
            while depth > 0 and pos < len(text):
                next_open = text.find('<div', pos)
                next_close = text.find('</div>', pos)
                if next_close == -1:
                    break
                if next_open != -1 and next_open < next_close:
                    depth += 1
                    pos = next_open + 4
                else:
                    depth -= 1
                    pos = next_close + 6
            end = pos
            # Strip leading whitespace before the block, including a possible newline
            # so we don't leave an orphan blank line
            line_start = text.rfind('\n', 0, start) + 1
            text = text[:line_start] + text[end:].lstrip('\n')
            changes.append('video_grid_removed')

    # 2) Remove lazy loader script
    new, n = VT_LAZY_SCRIPT_RE.subn('', text)
    if n:
        text = new
        changes.append(f'lazy_loader_removed*{n}')

    # 3) Remove injected CSS
    new, n = VT_CSS_RE.subn('', text)
    if n:
        text = new
        changes.append(f'video_css_removed*{n}')

    # 4) Remove markers
    new = text.replace('<!-- VIDEO_TESTIMONIALS_V2 -->\n', '').replace('<!-- VIDEO_TESTIMONIALS_V3 -->\n', '')
    new = new.replace('<!-- VIDEO_TESTIMONIALS_V2 -->', '').replace('<!-- VIDEO_TESTIMONIALS_V3 -->', '')
    if new != text:
        text = new
        changes.append('marker_removed')

    if text == original:
        return "skip (no changes)"

    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


# =============================================================
# Main
# =============================================================

def main(base: Path):
    print(f"\n=== REVERT_VSL_V1 in {base} ===\n")

    phone_targets = [
        ('ingles/phone.html', 'en', False),
        ('ingles/light/phone.html', 'en', True),
        ('mtz-en/phone.html', 'en', False),
        ('mtz-en/light/phone.html', 'en', True),
        ('espanhol/phone.html', 'es', False),
        ('espanhol/light/phone.html', 'es', True),
        ('mtz-es/phone.html', 'es', False),
        ('mtz-es/light/phone.html', 'es', True),
    ]

    cta_targets = [
        'ingles/cta-unified.html',
        'ingles/light/cta-unified.html',
        'mtz-en/cta-unified.html',
        'mtz-en/light/cta-unified.html',
        'espanhol/cta-unified.html',
        'espanhol/light/cta-unified.html',
        'mtz-es/cta-unified.html',
        'mtz-es/light/cta-unified.html',
    ]

    print("--- PHONE.HTML (restore VSL + manual continue button) ---")
    counts = {'patched': 0, 'skip': 0, 'missing': 0}
    for rel, lang, is_light in phone_targets:
        p = base / rel
        if not p.exists():
            print(f"  X {rel}: file missing")
            counts['missing'] += 1
            continue
        result = patch_phone(p, lang, is_light)
        marker = "OK" if result.startswith("patched") else " ."
        print(f"  [{marker}] {rel} ({lang}): {result}")
        if result.startswith("patched"):
            counts['patched'] += 1
        else:
            counts['skip'] += 1
    print(f"  Phone summary: {counts['patched']} patched / {counts['skip']} skipped / {counts['missing']} missing\n")

    print("--- CTA-UNIFIED.HTML (remove video testimonials, add nothing) ---")
    counts2 = {'patched': 0, 'skip': 0, 'missing': 0}
    for rel in cta_targets:
        p = base / rel
        if not p.exists():
            print(f"  X {rel}: file missing")
            counts2['missing'] += 1
            continue
        result = patch_cta(p)
        marker = "OK" if result.startswith("patched") else " ."
        print(f"  [{marker}] {rel}: {result}")
        if result.startswith("patched"):
            counts2['patched'] += 1
        else:
            counts2['skip'] += 1
    print(f"  CTA summary: {counts2['patched']} patched / {counts2['skip']} skipped / {counts2['missing']} missing\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: revert_video_testimonials.py <perfectpay_base_dir>")
        sys.exit(1)
    main(Path(sys.argv[1]).resolve())
