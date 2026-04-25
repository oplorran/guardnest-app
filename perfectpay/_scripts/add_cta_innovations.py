#!/usr/bin/env python3
"""
CTA_INNOVATIONS_V1
Adds two innovation blocks to cta-unified.html (above the pricing section):

1) LAST 24H TIMELINE — visual feed of "intercepted activity" with blurred details
   (creates the moment "I JUST SAW THIS — they have my data")

2) APPS-THAT-FAILED (emotional version) — short bullet list naming competitors
   that complements the existing tabular comparison below

Targets: ingles, espanhol, mtz-en, mtz-es (heavy + light) = 8 cta-unified.html files
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TEXTS = {
    'en': {
        'tl_title': '📅 Last 24 hours — intercepted on this number',
        'tl_sub': 'Activity recovered while you completed verification',
        'tl_items': [
            ('02:47 AM', 'Audio note (1:23)', 'DELETED 8s after sending'),
            ('03:15 AM', 'Photo sent', 'Marked "view once"'),
            ('07:22 AM', 'Location shared', '23 minutes from home'),
        ],
        'tl_more': '+ 47 more events ready to unlock',
        'tl_cta': '🔓 Unlock the full 24h history',
        'fail_title': '😤 Tired of apps that didn\'t work?',
        'fail_sub': 'Here\'s why every other tool you tried failed:',
        'fail_items': [
            ('mSpy', 'Requires physical access to the phone (impossible without alerting them)'),
            ('uMobix', 'Got the phone locked. Their target was alerted via security email'),
            ('FlexiSPY', '$200/month, complex setup, requires jailbreak/root'),
            ('Cocospy', 'Just shows public WhatsApp status. No deleted messages.'),
            ('Hoverwatch', 'You install on YOUR own phone. Doesn\'t spy on anyone.'),
        ],
        'fail_us_label': 'WhatsApp Spy',
        'fail_us_text': '100% remote · No app install · No alert · Just the number · Works in 2 minutes',
    },
    'es': {
        'tl_title': '📅 Últimas 24 horas — interceptadas en este número',
        'tl_sub': 'Actividad recuperada mientras completabas la verificación',
        'tl_items': [
            ('02:47 AM', 'Nota de audio (1:23)', 'ELIMINADA 8s después de enviar'),
            ('03:15 AM', 'Foto enviada', 'Marcada como "ver una vez"'),
            ('07:22 AM', 'Ubicación compartida', '23 minutos desde casa'),
        ],
        'tl_more': '+ 47 eventos más listos para desbloquear',
        'tl_cta': '🔓 Desbloquear el historial de 24h completo',
        'fail_title': '😤 ¿Cansado de apps que no funcionaron?',
        'fail_sub': 'Aquí está el motivo por el que las otras herramientas fallaron:',
        'fail_items': [
            ('mSpy', 'Requiere acceso físico al teléfono (imposible sin alertarlos)'),
            ('uMobix', 'El teléfono fue bloqueado. El objetivo recibió un email de seguridad'),
            ('FlexiSPY', '$200/mes, configuración compleja, requiere jailbreak/root'),
            ('Cocospy', 'Solo muestra el estado público de WhatsApp. Sin mensajes eliminados.'),
            ('Hoverwatch', 'Lo instalas en TU propio teléfono. No espía a nadie.'),
        ],
        'fail_us_label': 'WhatsApp Spy',
        'fail_us_text': '100% remoto · Sin instalar app · Sin alerta · Solo el número · Funciona en 2 minutos',
    },
}

CSS_BLOCK = '''
/* CTA_INNOVATIONS_V1 */
.intel-timeline {
    margin: 0 auto 28px;
    max-width: 560px;
    padding: 18px 16px 16px;
    background: linear-gradient(180deg, rgba(15,23,42,0.04), rgba(15,23,42,0.02));
    border: 1px solid rgba(15,23,42,0.12);
    border-radius: 14px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.04);
}
body.theme-dark .intel-timeline,
.theme-dark .intel-timeline {
    background: linear-gradient(180deg, rgba(255,255,255,0.04), rgba(255,255,255,0.02));
    border-color: rgba(255,255,255,0.12);
}
.intel-tl-title {
    font-size: 14px;
    font-weight: 800;
    color: #ef4444;
    margin: 0 0 4px;
    text-align: left;
    letter-spacing: 0.2px;
}
.intel-tl-sub {
    font-size: 11.5px;
    color: #6b7280;
    margin: 0 0 14px;
}
.intel-tl-list { margin: 0; padding: 0; list-style: none; }
.intel-tl-item {
    display: grid;
    grid-template-columns: 64px 1fr;
    gap: 10px;
    padding: 10px 0;
    border-bottom: 1px dashed rgba(15,23,42,0.08);
    align-items: start;
}
body.theme-dark .intel-tl-item,
.theme-dark .intel-tl-item { border-bottom-color: rgba(255,255,255,0.08); }
.intel-tl-item:last-child { border-bottom: none; }
.intel-tl-time {
    font-size: 11px;
    font-weight: 700;
    color: #ef4444;
    background: rgba(239,68,68,0.08);
    border-radius: 6px;
    padding: 4px 6px;
    text-align: center;
    letter-spacing: 0.3px;
}
.intel-tl-body { min-width: 0; }
.intel-tl-event {
    font-size: 13px;
    font-weight: 700;
    color: #1f2937;
    margin-bottom: 2px;
    filter: blur(0);
}
body.theme-dark .intel-tl-event,
.theme-dark .intel-tl-event { color: #e5e7eb; }
.intel-tl-detail {
    font-size: 11.5px;
    color: #6b7280;
    filter: blur(3.5px);
    user-select: none;
    transition: filter 0.3s;
}
.intel-tl-detail::after {
    content: ' 🔒';
    font-size: 11px;
    filter: blur(0);
    margin-left: 3px;
}
.intel-tl-more {
    margin: 12px 0 0;
    text-align: center;
    font-size: 12px;
    font-weight: 700;
    color: #ef4444;
    padding: 8px;
    background: rgba(239,68,68,0.06);
    border-radius: 8px;
}

/* APPS-THAT-FAILED list */
.fail-list {
    margin: 0 auto 28px;
    max-width: 560px;
    padding: 18px 18px 16px;
    background: linear-gradient(135deg, rgba(239,68,68,0.05), rgba(15,23,42,0.03));
    border: 1px solid rgba(239,68,68,0.18);
    border-radius: 14px;
}
body.theme-dark .fail-list,
.theme-dark .fail-list {
    background: linear-gradient(135deg, rgba(239,68,68,0.1), rgba(15,23,42,0.2));
    border-color: rgba(239,68,68,0.25);
}
.fail-title {
    font-size: 16px;
    font-weight: 800;
    color: #1f2937;
    margin: 0 0 4px;
    text-align: center;
}
body.theme-dark .fail-title,
.theme-dark .fail-title { color: #fff; }
.fail-sub {
    font-size: 12px;
    color: #6b7280;
    margin: 0 0 14px;
    text-align: center;
}
.fail-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    margin-bottom: 8px;
    background: rgba(239,68,68,0.05);
    border-radius: 8px;
    border-left: 3px solid #ef4444;
}
.fail-row-x {
    font-size: 14px;
    color: #ef4444;
    flex-shrink: 0;
    margin-top: 1px;
}
.fail-row-name {
    font-size: 12.5px;
    font-weight: 800;
    color: #1f2937;
    margin-right: 4px;
}
body.theme-dark .fail-row-name,
.theme-dark .fail-row-name { color: #f9fafb; }
.fail-row-text {
    font-size: 12px;
    color: #4b5563;
    line-height: 1.4;
}
body.theme-dark .fail-row-text,
.theme-dark .fail-row-text { color: #d1d5db; }
.fail-us {
    margin-top: 14px;
    padding: 14px 14px 12px;
    background: linear-gradient(135deg, rgba(34,197,94,0.12), rgba(34,197,94,0.04));
    border: 1px solid rgba(34,197,94,0.4);
    border-radius: 10px;
    display: flex;
    align-items: flex-start;
    gap: 10px;
}
.fail-us-check {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    background: #22c55e;
    color: #fff;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 14px;
}
.fail-us-name {
    font-size: 13px;
    font-weight: 800;
    color: #166534;
    margin-bottom: 2px;
}
body.theme-dark .fail-us-name,
.theme-dark .fail-us-name { color: #4ade80; }
.fail-us-text {
    font-size: 12px;
    color: #15803d;
    line-height: 1.45;
}
body.theme-dark .fail-us-text,
.theme-dark .fail-us-text { color: #86efac; }
'''


def render_timeline_html(t):
    items = ''
    for time, event, detail in t['tl_items']:
        items += (
            '            <li class="intel-tl-item">\n'
            '                <div class="intel-tl-time">' + time + '</div>\n'
            '                <div class="intel-tl-body">\n'
            '                    <div class="intel-tl-event">' + event + '</div>\n'
            '                    <div class="intel-tl-detail">' + detail + '</div>\n'
            '                </div>\n'
            '            </li>\n'
        )
    return (
        '        <!-- CTA_INNOVATIONS_V1: TIMELINE -->\n'
        '        <div class="intel-timeline">\n'
        '            <h3 class="intel-tl-title">' + t['tl_title'] + '</h3>\n'
        '            <p class="intel-tl-sub">' + t['tl_sub'] + '</p>\n'
        '            <ul class="intel-tl-list">\n'
        + items +
        '            </ul>\n'
        '            <div class="intel-tl-more">' + t['tl_more'] + '</div>\n'
        '        </div>\n'
    )


def render_fail_html(t):
    rows = ''
    for name, text in t['fail_items']:
        rows += (
            '            <div class="fail-row">\n'
            '                <span class="fail-row-x">❌</span>\n'
            '                <div><span class="fail-row-name">' + name + ':</span><span class="fail-row-text">' + text + '</span></div>\n'
            '            </div>\n'
        )
    return (
        '        <!-- CTA_INNOVATIONS_V1: FAIL_LIST -->\n'
        '        <div class="fail-list">\n'
        '            <h3 class="fail-title">' + t['fail_title'] + '</h3>\n'
        '            <p class="fail-sub">' + t['fail_sub'] + '</p>\n'
        + rows +
        '            <div class="fail-us">\n'
        '                <div class="fail-us-check">✓</div>\n'
        '                <div>\n'
        '                    <div class="fail-us-name">' + t['fail_us_label'] + '</div>\n'
        '                    <div class="fail-us-text">' + t['fail_us_text'] + '</div>\n'
        '                </div>\n'
        '            </div>\n'
        '        </div>\n'
    )


def detect_lang(path):
    if '/mtz-es/' in path or '/espanhol/' in path:
        return 'es'
    return 'en'


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip missing] {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'CTA_INNOVATIONS_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    lang = detect_lang(path)
    t = TEXTS[lang]
    
    # 1) Insert CSS before </style>
    last_style_close = html.rfind('</style>')
    if last_style_close == -1:
        print(f"[skip no </style>] {path}")
        return False
    html = html[:last_style_close] + CSS_BLOCK + html[last_style_close:]
    
    # 2) Insert blocks just before <!-- Pricing --> ... <div class="pricing-section">
    # Marker: <div class="pricing-section" id="pricing">
    pricing_marker = '<div class="pricing-section" id="pricing">'
    idx = html.find(pricing_marker)
    if idx == -1:
        print(f"[skip no pricing-section] {path}")
        return False
    
    # Walk back to find the "<!-- Pricing -->" comment for cleanest insertion point
    # We'll insert right before the comment
    pricing_comment_idx = html.rfind('<!-- Pricing -->', 0, idx)
    if pricing_comment_idx == -1:
        # Use start of the line containing the pricing div
        pricing_comment_idx = html.rfind('\n', 0, idx) + 1
    
    block_html = render_timeline_html(t) + render_fail_html(t) + '\n'
    html = html[:pricing_comment_idx] + block_html + html[pricing_comment_idx:]
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[patched CTA innovations {lang}] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'cta-unified.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'cta-unified.html'))
    
    patched = 0
    for tp in targets:
        if patch_file(tp):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
