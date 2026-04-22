#!/usr/bin/env python3
"""
HIDDEN_PHOTO_BADGE_V1
When the WhatsApp avatar is hidden (no_url -> blurred placeholder), inject a
red "PROFILE HIDDEN — Higher suspicion" badge into the profile card.
This converts the 64% no-photo cohort into a stronger narrative.

Targets all 12 phone.html variants. Idempotent via marker.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LANGS = ['ingles', 'espanhol', 'portugues', 'frances', 'mtz-en', 'mtz-es']
PAGES = ['phone.html', 'light/phone.html']

MARKER = 'HIDDEN_PHOTO_BADGE_V1'

# Localized strings.
COPY = {
    'ingles':   ('PROFILE HIDDEN', 'Higher suspicion detected'),
    'mtz-en':   ('PROFILE HIDDEN', 'Higher suspicion detected'),
    'espanhol': ('PERFIL OCULTO',  'Mayor sospecha detectada'),
    'mtz-es':   ('PERFIL OCULTO',  'Mayor sospecha detectada'),
    'portugues':('PERFIL OCULTO',  'Suspeita elevada detectada'),
    'frances':  ('PROFIL MASQUE',  'Suspicion plus elevee'),
}

# Anchor: the profileBadge span. We inject our badge right after it.
ANCHOR_PREFIX = '<span id="profileBadge"'
ANCHOR_END = '</span>'

# JS hook: in the no_url branch, after `avatarEl.classList.add("blurred");`,
# show our badge. We anchor on the line that already exists.
# Two variants: root pages use "imagens/...", light/ pages use "../imagens/...".
JS_ANCHORS = [
    (
        '                avatarEl.src = "imagens/default-avatar.png";\n'
        '                avatarEl.classList.add("blurred");\n'
        '                _trackAvatarOutcome("no_url"'
    ),
    (
        '                avatarEl.src = "../imagens/default-avatar.png";\n'
        '                avatarEl.classList.add("blurred");\n'
        '                _trackAvatarOutcome("no_url"'
    ),
]

stats = {'patched': 0, 'already': 0, 'no_anchor': 0, 'missing': 0}

for lang in LANGS:
    title, sub = COPY[lang]
    badge_html = (
        '\n                <!-- ' + MARKER + ' -->\n'
        '                <div id="profileHiddenBadge" style="display:none;margin-top:8px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4);color:#ef4444;font-size:11px;font-weight:700;padding:6px 12px;border-radius:14px;letter-spacing:.4px;">'
        + '<span style="margin-right:6px;">&#128274;</span>' + title + ' <span style="font-weight:500;color:#fca5a5;">&middot; ' + sub + '</span>'
        + '</div>'
    )

    js_show = (
        '                /* ' + MARKER + ' */\n'
        '                try { var __hb = document.getElementById("profileHiddenBadge"); if (__hb) __hb.style.display = "inline-block"; } catch(_){}\n'
    )

    for rel in PAGES:
        p = ROOT / lang / rel
        if not p.exists():
            stats['missing'] += 1
            print(f"  MISSING {lang}/{rel}")
            continue
        src = p.read_text(encoding='utf-8')
        if MARKER in src:
            stats['already'] += 1
            print(f"  SKIP    {lang}/{rel} (already patched)")
            continue

        # 1) Insert HTML badge after profileBadge span.
        idx = src.find(ANCHOR_PREFIX)
        if idx < 0:
            stats['no_anchor'] += 1
            print(f"  NOANCH(html) {lang}/{rel}")
            continue
        end = src.find(ANCHOR_END, idx)
        if end < 0:
            stats['no_anchor'] += 1
            print(f"  NOANCH(end)  {lang}/{rel}")
            continue
        end += len(ANCHOR_END)
        new = src[:end] + badge_html + src[end:]

        # 2) Inject JS show in no_url branch (try both anchors).
        anchored = False
        for anc in JS_ANCHORS:
            if anc in new:
                new = new.replace(anc, js_show + anc, 1)
                anchored = True
                break
        if not anchored:
            print(f"  WARN(js)     {lang}/{rel} JS anchor not found, html ok")

        p.write_text(new, encoding='utf-8')
        stats['patched'] += 1
        print(f"  PATCH   {lang}/{rel}")

print('\nResult:', stats)
