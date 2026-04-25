#!/usr/bin/env python3
"""
VSL_RETENTION_V1
Adds retention elements around the VSL on phone.html screen 3:
- Urgent headline above the VSL (creates context)
- "Live viewers + testimonials" badge below VSL
- "What you'll discover in this video" 3-bullet teaser BELOW the VSL
- Anti-exit nudge: subtle pulsating indicator after 60s

Targets: ingles, espanhol, mtz-en, mtz-es (heavy + light) = 8 phone.html files
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Localized text per language
TEXTS = {
    'en': {
        'urgent_pre': '⚠️ Your access expires soon',
        'urgent_main': 'Watch this 2-min message before your slot is released',
        'live_label': 'Live now:',
        'viewers_text': 'people watching this exact video',
        'testimonials_label': '6 real cases inside the video',
        'teaser_title': 'What you\'ll learn in this short message:',
        'teaser1': '✅ How the encryption was bypassed (in 2 minutes)',
        'teaser2': '✅ Real cases of people who almost lost everything',
        'teaser3': '✅ How to use this without being detected',
        'sticky_msg': '⏱️ Almost there — keep watching to unlock the data',
    },
    'es': {
        'urgent_pre': '⚠️ Tu acceso expira pronto',
        'urgent_main': 'Mira este mensaje de 2 min antes de que liberen tu plaza',
        'live_label': 'En vivo ahora:',
        'viewers_text': 'personas viendo este mismo video',
        'testimonials_label': '6 casos reales dentro del video',
        'teaser_title': 'Lo que aprenderás en este corto mensaje:',
        'teaser1': '✅ Cómo se rompió el cifrado (en 2 minutos)',
        'teaser2': '✅ Casos reales de personas que casi pierden todo',
        'teaser3': '✅ Cómo usarlo sin que te detecten',
        'sticky_msg': '⏱️ Casi listo — sigue viendo para desbloquear los datos',
    },
}

CSS_BLOCK = '''
/* VSL_RETENTION_V1 */
.vsl-urgent-head {
    background: linear-gradient(135deg, rgba(239,68,68,0.12), rgba(239,68,68,0.04));
    border: 1px solid rgba(239,68,68,0.35);
    border-radius: 10px;
    padding: 10px 14px;
    margin: 0 0 12px;
    text-align: center;
    animation: vslHeadPulse 2.4s ease-in-out infinite;
}
.vsl-urgent-pre {
    display: block;
    font-size: 11px;
    color: #ef4444;
    font-weight: 700;
    letter-spacing: 0.5px;
    text-transform: uppercase;
    margin-bottom: 3px;
}
.vsl-urgent-main {
    display: block;
    font-size: 13px;
    color: #1f2937;
    font-weight: 600;
    line-height: 1.35;
}
@keyframes vslHeadPulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(239,68,68,0.0); }
    50% { box-shadow: 0 0 0 4px rgba(239,68,68,0.18); }
}
.vsl-social-strip {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
    flex-wrap: wrap;
    margin: 12px 0 6px;
    padding: 8px 12px;
    background: rgba(34,197,94,0.06);
    border: 1px solid rgba(34,197,94,0.25);
    border-radius: 10px;
    font-size: 11px;
    color: #166534;
}
.vsl-live-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    background: #ef4444;
    border-radius: 50%;
    animation: vslLiveBlink 1.4s infinite;
    margin-right: 5px;
    vertical-align: middle;
}
@keyframes vslLiveBlink {
    0%, 100% { opacity: 1; box-shadow: 0 0 0 0 rgba(239,68,68,0.5); }
    50% { opacity: .35; box-shadow: 0 0 0 5px rgba(239,68,68,0); }
}
.vsl-live-count { font-weight: 800; color: #ef4444; }
.vsl-test-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: rgba(255,255,255,0.7);
    padding: 3px 8px;
    border-radius: 12px;
    border: 1px solid rgba(34,197,94,0.3);
    font-weight: 600;
}
.vsl-teaser {
    margin: 14px 0 0;
    padding: 14px 16px;
    background: linear-gradient(180deg, rgba(15,23,42,0.04), rgba(15,23,42,0.02));
    border: 1px solid rgba(15,23,42,0.08);
    border-radius: 12px;
}
.vsl-teaser-title {
    font-size: 12px;
    font-weight: 700;
    color: #1f2937;
    margin-bottom: 8px;
    letter-spacing: 0.2px;
}
.vsl-teaser-list {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 12.5px;
    color: #374151;
    line-height: 1.45;
}
.vsl-teaser-list li {
    padding: 4px 0;
}
.vsl-sticky-nudge {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: 20px;
    background: linear-gradient(135deg, #1f2937, #111827);
    color: #fff;
    padding: 10px 16px;
    border-radius: 28px;
    font-size: 12.5px;
    font-weight: 600;
    box-shadow: 0 12px 40px rgba(0,0,0,0.35);
    z-index: 9999;
    opacity: 0;
    pointer-events: none;
    transition: opacity .4s ease, transform .4s ease;
}
.vsl-sticky-nudge.show {
    opacity: 1;
    transform: translateX(-50%) translateY(-4px);
}
'''

# HTML to insert BEFORE the #vslContainer div
HTML_BEFORE_VSL_TEMPLATE = '''                    <!-- VSL_RETENTION_V1 -->
                    <div class="vsl-urgent-head">
                        <span class="vsl-urgent-pre">{urgent_pre}</span>
                        <span class="vsl-urgent-main">{urgent_main}</span>
                    </div>
'''

# HTML to insert AFTER the #vslContainer div (right after closing </div> of vslContainer)
HTML_AFTER_VSL_TEMPLATE = '''                    <div class="vsl-social-strip">
                        <span><span class="vsl-live-dot"></span><strong>{live_label}</strong> <span class="vsl-live-count" id="vslLiveViewers">347</span> {viewers_text}</span>
                        <span class="vsl-test-pill">⭐ {testimonials_label}</span>
                    </div>
                    <div class="vsl-teaser">
                        <div class="vsl-teaser-title">{teaser_title}</div>
                        <ul class="vsl-teaser-list">
                            <li>{teaser1}</li>
                            <li>{teaser2}</li>
                            <li>{teaser3}</li>
                        </ul>
                    </div>
'''

# Sticky nudge at end of body
HTML_STICKY_NUDGE_TEMPLATE = '''    <!-- VSL_RETENTION_V1: anti-exit nudge -->
    <div class="vsl-sticky-nudge" id="vslStickyNudge">{sticky_msg}</div>
    <script>
    (function() {{
        var nudge = document.getElementById('vslStickyNudge');
        if (!nudge) return;
        var liveEl = document.getElementById('vslLiveViewers');
        // Live counter fluctuation
        function tickLive() {{
            if (!liveEl) return;
            var base = parseInt(liveEl.textContent, 10) || 347;
            var delta = Math.floor(Math.random() * 7) - 3;
            var next = Math.max(180, Math.min(820, base + delta));
            liveEl.textContent = next;
        }}
        setInterval(tickLive, 4000);
        // Show sticky nudge after 60s only if VSL screen is active
        setTimeout(function() {{
            var screen = document.getElementById('screen3');
            if (screen && screen.classList.contains('active')) {{
                nudge.classList.add('show');
                setTimeout(function() {{ nudge.classList.remove('show'); }}, 8000);
            }}
        }}, 60000);
        // On exit-intent (mouse leaves top), show again
        document.addEventListener('mouseout', function(e) {{
            if (e.clientY <= 0 && !nudge.classList.contains('show')) {{
                var screen = document.getElementById('screen3');
                if (screen && screen.classList.contains('active')) {{
                    nudge.classList.add('show');
                    setTimeout(function() {{ nudge.classList.remove('show'); }}, 6000);
                }}
            }}
        }});
    }})();
    </script>
'''


def detect_lang(path):
    """Returns 'es' or 'en' based on the path."""
    if '/mtz-es/' in path or '/espanhol/' in path:
        return 'es'
    return 'en'


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip missing] {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'VSL_RETENTION_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    lang = detect_lang(path)
    t = TEXTS[lang]
    
    # 1) Insert CSS before </style> (last occurrence to be safe)
    last_style_close = html.rfind('</style>')
    if last_style_close == -1:
        print(f"[skip no </style>] {path}")
        return False
    html = html[:last_style_close] + CSS_BLOCK + html[last_style_close:]
    
    # 2) Insert HTML before <div id="vslContainer">
    vsl_marker = '<div id="vslContainer"'
    idx = html.find(vsl_marker)
    if idx == -1:
        print(f"[skip no vslContainer] {path}")
        return False
    
    before_html = HTML_BEFORE_VSL_TEMPLATE.format(
        urgent_pre=t['urgent_pre'],
        urgent_main=t['urgent_main']
    )
    
    # Walk back to start of line to preserve indentation
    line_start = html.rfind('\n', 0, idx) + 1
    html = html[:line_start] + before_html + html[line_start:]
    
    # 3) Insert HTML after the </div> that closes vslContainer
    # vslContainer is self-closing with text content (empty div)... it's `<div id="vslContainer" ...></div>`
    new_idx = html.find(vsl_marker)
    end_div = html.find('</div>', new_idx) + len('</div>')
    after_html = '\n' + HTML_AFTER_VSL_TEMPLATE.format(
        live_label=t['live_label'],
        viewers_text=t['viewers_text'],
        testimonials_label=t['testimonials_label'],
        teaser_title=t['teaser_title'],
        teaser1=t['teaser1'],
        teaser2=t['teaser2'],
        teaser3=t['teaser3'],
    )
    html = html[:end_div] + after_html + html[end_div:]
    
    # 4) Insert sticky nudge before </body>
    body_close = html.rfind('</body>')
    if body_close == -1:
        body_close = len(html)
    sticky_html = HTML_STICKY_NUDGE_TEMPLATE.format(sticky_msg=t['sticky_msg'])
    html = html[:body_close] + sticky_html + html[body_close:]
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[patched VSL retention {lang}] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'phone.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'phone.html'))
    
    patched = 0
    for t in targets:
        if patch_file(t):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
