#!/usr/bin/env python3
"""
FINGERPRINT_BIOMETRIC_V1
Adds a "Biometric Signature Analysis" screen between phone.html (after hacking terminal)
and conversas.html. Triggers a 9-second forensic-style cross-reference animation that
ends with a "MATCH FOUND" conclusion, then auto-redirects to conversas.html.

Targets: ingles, espanhol, mtz-en, mtz-es (heavy + light) = 8 phone.html files
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TEXTS = {
    'en': {
        'title': '🧬 BIOMETRIC SIGNATURE ANALYSIS',
        'subtitle': 'Cross-referencing typing patterns, timestamps,\nand language fingerprints across 247 messages...',
        'logs': [
            'Loading message archive (247 records)...',
            'Extracting typing rhythm patterns...',
            'Analyzing punctuation & emoji habits...',
            'Cross-referencing timestamp gaps...',
            'Comparing language fingerprints...',
            'Detecting consistent linguistic signatures...',
            'Matching against 3 hidden conversations...',
            'Calculating involvement probability...',
        ],
        'match_title': '⚠️ MATCH FOUND',
        'match_line1': 'Same writing pattern detected in 3 hidden conversations',
        'match_line2': 'Probability of romantic involvement:',
        'match_pct': '94.7%',
        'redirect_label': 'Redirecting to recovered messages...',
    },
    'es': {
        'title': '🧬 ANÁLISIS DE FIRMA BIOMÉTRICA',
        'subtitle': 'Cruzando patrones de escritura, marcas de tiempo\ny huellas lingüísticas en 247 mensajes...',
        'logs': [
            'Cargando archivo de mensajes (247 registros)...',
            'Extrayendo patrones de ritmo al escribir...',
            'Analizando hábitos de puntuación y emojis...',
            'Cruzando intervalos de marca de tiempo...',
            'Comparando huellas lingüísticas...',
            'Detectando firmas lingüísticas consistentes...',
            'Coincidiendo con 3 conversaciones ocultas...',
            'Calculando probabilidad de implicación...',
        ],
        'match_title': '⚠️ COINCIDENCIA ENCONTRADA',
        'match_line1': 'Mismo patrón de escritura detectado en 3 conversaciones ocultas',
        'match_line2': 'Probabilidad de implicación romántica:',
        'match_pct': '94.7%',
        'redirect_label': 'Redirigiendo a los mensajes recuperados...',
    },
}

CSS_BLOCK = '''
/* FINGERPRINT_BIOMETRIC_V1 */
#screenFingerprint {
    background: linear-gradient(180deg, #0a0e14 0%, #050810 100%);
    color: #d1f3da;
    min-height: 100vh;
    padding: 32px 16px;
    display: none;
    position: fixed;
    inset: 0;
    z-index: 9000;
    overflow: hidden;
}
#screenFingerprint.active {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
}
.fb-bg-grid {
    position: absolute;
    inset: 0;
    background-image:
        linear-gradient(rgba(34,197,94,0.06) 1px, transparent 1px),
        linear-gradient(90deg, rgba(34,197,94,0.06) 1px, transparent 1px);
    background-size: 24px 24px;
    pointer-events: none;
    opacity: 0.4;
}
.fb-content {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 460px;
    text-align: center;
}
.fb-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 1.2px;
    color: #22c55e;
    text-shadow: 0 0 18px rgba(34,197,94,0.5);
    margin: 8px 0 6px;
}
.fb-subtitle {
    font-size: 12px;
    color: #94a3b8;
    line-height: 1.5;
    white-space: pre-line;
    margin-bottom: 22px;
}
.fb-fingerprint-wrap {
    position: relative;
    width: 140px;
    height: 140px;
    margin: 0 auto 26px;
}
.fb-fingerprint-svg {
    width: 100%;
    height: 100%;
    color: #22c55e;
    filter: drop-shadow(0 0 16px rgba(34,197,94,0.5));
}
.fb-scan-line {
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: linear-gradient(90deg, transparent, #22c55e 50%, transparent);
    box-shadow: 0 0 20px #22c55e, 0 0 40px rgba(34,197,94,0.5);
    animation: fbScan 1.6s ease-in-out infinite;
}
@keyframes fbScan {
    0%   { top: 0; opacity: 0.2; }
    50%  { top: 50%; opacity: 1; }
    100% { top: 100%; opacity: 0.2; }
}
.fb-progress {
    width: 100%;
    height: 6px;
    background: rgba(34,197,94,0.1);
    border-radius: 3px;
    overflow: hidden;
    margin: 0 0 18px;
    border: 1px solid rgba(34,197,94,0.2);
}
.fb-progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #16a34a, #22c55e);
    width: 0;
    transition: width 0.5s linear;
    box-shadow: 0 0 12px rgba(34,197,94,0.7);
}
.fb-logs {
    text-align: left;
    background: rgba(0,0,0,0.4);
    border: 1px solid rgba(34,197,94,0.18);
    border-radius: 10px;
    padding: 12px 14px;
    font-family: 'SF Mono', Menlo, Monaco, monospace;
    font-size: 11.5px;
    min-height: 200px;
    overflow: hidden;
}
.fb-log-line {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    opacity: 0;
    transform: translateX(-6px);
    transition: opacity 0.3s ease, transform 0.3s ease;
    color: #94a3b8;
}
.fb-log-line.show { opacity: 1; transform: translateX(0); }
.fb-log-line.done { color: #22c55e; }
.fb-log-line .fb-dot {
    width: 6px;
    height: 6px;
    background: #f59e0b;
    border-radius: 50%;
    flex-shrink: 0;
    animation: fbDot 0.8s infinite;
}
.fb-log-line.done .fb-dot { background: #22c55e; animation: none; }
@keyframes fbDot {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
}
.fb-match {
    margin-top: 22px;
    padding: 18px 16px;
    background: linear-gradient(135deg, rgba(239,68,68,0.15), rgba(239,68,68,0.05));
    border: 1px solid rgba(239,68,68,0.5);
    border-radius: 12px;
    opacity: 0;
    transform: scale(0.9);
    transition: opacity 0.5s ease, transform 0.5s cubic-bezier(.68,-.6,.32,1.6);
    text-align: center;
}
.fb-match.show { opacity: 1; transform: scale(1); }
.fb-match-title {
    font-size: 17px;
    font-weight: 800;
    color: #ef4444;
    text-shadow: 0 0 12px rgba(239,68,68,0.5);
    margin-bottom: 8px;
    animation: fbBlink 1s 2;
}
@keyframes fbBlink {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
}
.fb-match-line {
    font-size: 12.5px;
    color: #fde68a;
    line-height: 1.5;
    margin-bottom: 10px;
}
.fb-match-pct {
    display: inline-block;
    font-size: 36px;
    font-weight: 900;
    color: #ef4444;
    margin-top: 4px;
    letter-spacing: 1px;
    text-shadow: 0 0 18px rgba(239,68,68,0.6);
}
.fb-redirect {
    margin-top: 14px;
    font-size: 11px;
    color: #94a3b8;
    opacity: 0;
    transition: opacity 0.4s ease;
}
.fb-redirect.show { opacity: 1; }
.fb-redirect-spinner {
    display: inline-block;
    width: 11px;
    height: 11px;
    border: 2px solid rgba(34,197,94,0.3);
    border-top-color: #22c55e;
    border-radius: 50%;
    animation: fbSpin 0.8s linear infinite;
    vertical-align: middle;
    margin-right: 6px;
}
@keyframes fbSpin { to { transform: rotate(360deg); } }
'''

HTML_SCREEN_TEMPLATE = '''    <!-- FINGERPRINT_BIOMETRIC_V1 -->
    <div id="screenFingerprint">
        <div class="fb-bg-grid"></div>
        <div class="fb-content">
            <div class="fb-fingerprint-wrap">
                <svg class="fb-fingerprint-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4">
                    <path d="M17.81 4.47c-.08 0-.16-.02-.23-.06C15.66 3.42 14 3 12.01 3c-1.98 0-3.86.47-5.57 1.41-.24.13-.54.04-.68-.2-.13-.24-.04-.55.2-.68C7.82 2.52 9.86 2 12.01 2c2.13 0 3.99.47 6.03 1.52.25.13.34.43.21.67-.09.18-.26.28-.44.28zM3.5 9.72c-.1 0-.2-.03-.29-.09-.23-.16-.28-.47-.12-.7.99-1.4 2.25-2.5 3.75-3.27C9.98 4.04 14 4.03 17.15 5.65c1.5.77 2.76 1.86 3.75 3.25.16.22.11.54-.12.7-.23.16-.54.11-.7-.12-.9-1.26-2.04-2.25-3.39-2.94-2.87-1.47-6.54-1.47-9.4.01-1.36.7-2.5 1.7-3.4 2.96-.08.14-.23.21-.39.21zm6.25 12.07c-.13 0-.26-.05-.35-.15-.87-.87-1.34-1.43-2.01-2.64-.69-1.23-1.05-2.73-1.05-4.34 0-2.97 2.54-5.39 5.66-5.39s5.66 2.42 5.66 5.39c0 .28-.22.5-.5.5s-.5-.22-.5-.5c0-2.42-2.09-4.39-4.66-4.39-2.57 0-4.66 1.97-4.66 4.39 0 1.44.32 2.77.93 3.85.64 1.15 1.08 1.64 1.85 2.42.19.2.19.51 0 .71-.11.1-.24.15-.37.15zm7.17-1.85c-1.19 0-2.24-.3-3.1-.89-1.49-1.01-2.38-2.65-2.38-4.39 0-.28.22-.5.5-.5s.5.22.5.5c0 1.41.72 2.74 1.94 3.56.71.48 1.54.71 2.54.71.24 0 .64-.03 1.04-.1.27-.05.53.13.58.41.05.27-.13.53-.41.58-.57.11-1.07.12-1.21.12zM14.91 22c-.04 0-.09-.01-.13-.02-1.59-.44-2.63-1.03-3.72-2.1-1.4-1.39-2.17-3.24-2.17-5.22 0-1.62 1.38-2.94 3.08-2.94 1.7 0 3.08 1.32 3.08 2.94 0 1.07.93 1.94 2.08 1.94s2.08-.87 2.08-1.94c0-3.77-3.25-6.83-7.25-6.83-2.84 0-5.44 1.58-6.61 4.03-.39.81-.59 1.76-.59 2.8 0 .78.07 2.01.67 3.61.1.26-.03.55-.29.64-.26.1-.55-.04-.64-.29-.49-1.31-.73-2.61-.73-3.96 0-1.2.23-2.29.68-3.24 1.33-2.79 4.28-4.6 7.51-4.6 4.55 0 8.25 3.51 8.25 7.83 0 1.62-1.38 2.94-3.08 2.94s-3.08-1.32-3.08-2.94c0-1.07-.93-1.94-2.08-1.94s-2.08.87-2.08 1.94c0 1.71.66 3.31 1.87 4.51.95.94 1.86 1.46 3.27 1.85.27.07.42.35.35.61-.05.23-.26.38-.47.38z" fill="currentColor"/>
                </svg>
                <div class="fb-scan-line"></div>
            </div>
            <div class="fb-title">{title}</div>
            <div class="fb-subtitle">{subtitle}</div>
            <div class="fb-progress"><div class="fb-progress-fill" id="fbProgressFill"></div></div>
            <div class="fb-logs" id="fbLogs"></div>
            <div class="fb-match" id="fbMatch">
                <div class="fb-match-title">{match_title}</div>
                <div class="fb-match-line">{match_line1}</div>
                <div class="fb-match-line">{match_line2}</div>
                <div class="fb-match-pct">{match_pct}</div>
            </div>
            <div class="fb-redirect" id="fbRedirect"><span class="fb-redirect-spinner"></span>{redirect_label}</div>
        </div>
    </div>
'''

JS_BLOCK_TEMPLATE = '''
    <!-- FINGERPRINT_BIOMETRIC_V1 -->
    <script>
    window.runFingerprintScan = function(onComplete) {{
        var screen = document.getElementById('screenFingerprint');
        var logsEl = document.getElementById('fbLogs');
        var fillEl = document.getElementById('fbProgressFill');
        var matchEl = document.getElementById('fbMatch');
        var redirEl = document.getElementById('fbRedirect');
        if (!screen || !logsEl) {{
            if (typeof onComplete === 'function') onComplete();
            return;
        }}
        screen.classList.add('active');
        document.body.style.overflow = 'hidden';
        var logs = {logs_json};
        logsEl.innerHTML = '';
        logs.forEach(function(text) {{
            var div = document.createElement('div');
            div.className = 'fb-log-line';
            div.innerHTML = '<span class="fb-dot"></span><span>' + text + '</span>';
            logsEl.appendChild(div);
        }});
        var lines = logsEl.querySelectorAll('.fb-log-line');
        var step = 850;
        lines.forEach(function(line, i) {{
            setTimeout(function() {{ line.classList.add('show'); }}, i * step);
            setTimeout(function() {{ line.classList.add('done'); }}, i * step + step * 0.65);
        }});
        var totalMs = lines.length * step + 400;
        var startTime = Date.now();
        var pi = setInterval(function() {{
            var pct = Math.min(100, ((Date.now() - startTime) / totalMs) * 100);
            fillEl.style.width = pct + '%';
            if (pct >= 100) clearInterval(pi);
        }}, 80);
        setTimeout(function() {{
            matchEl.classList.add('show');
            try {{ if (navigator.vibrate) navigator.vibrate([60, 60, 60]); }} catch(e) {{}}
        }}, totalMs);
        setTimeout(function() {{
            redirEl.classList.add('show');
        }}, totalMs + 1500);
        setTimeout(function() {{
            document.body.style.overflow = '';
            if (typeof onComplete === 'function') onComplete();
        }}, totalMs + 3500);
    }};
    </script>
'''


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
    
    if 'FINGERPRINT_BIOMETRIC_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    lang = detect_lang(path)
    t = TEXTS[lang]
    
    # 1) Insert CSS
    last_style_close = html.rfind('</style>')
    if last_style_close == -1:
        print(f"[skip no </style>] {path}")
        return False
    html = html[:last_style_close] + CSS_BLOCK + html[last_style_close:]
    
    # 2) Insert HTML screen + JS before </body>
    body_close = html.rfind('</body>')
    if body_close == -1:
        body_close = len(html)
    
    screen_html = HTML_SCREEN_TEMPLATE.format(
        title=t['title'],
        subtitle=t['subtitle'],
        match_title=t['match_title'],
        match_line1=t['match_line1'],
        match_line2=t['match_line2'],
        match_pct=t['match_pct'],
        redirect_label=t['redirect_label'],
    )
    
    import json
    js_block = JS_BLOCK_TEMPLATE.format(logs_json=json.dumps(t['logs']))
    
    html = html[:body_close] + screen_html + js_block + html[body_close:]
    
    # 3) Hijack the redirect to conversas.html: wrap window.location.href line in runFingerprintScan
    # Pattern: window.location.href = (typeof TrackingUtils!=='undefined') ? TrackingUtils.appendUTMs('conversas.html?phone=' + ...) : 'conversas.html?phone=' + ...
    redirect_pattern = re.compile(
        r"(window\.location\.href = \(typeof TrackingUtils!=='undefined'\) \? TrackingUtils\.appendUTMs\('conversas\.html\?phone=' \+ encodeURIComponent\(currentPhone\) \+ genderParam\) : 'conversas\.html\?phone=' \+ encodeURIComponent\(currentPhone\) \+ genderParam;)"
    )
    
    def hijack(m):
        original = m.group(1)
        # Capture the destination expression: everything to the right of `window.location.href = ` up to the `;`
        # We'll reuse the same expression but call it inside the callback
        dest = original.replace('window.location.href = ', '')
        # remove trailing ;
        if dest.endswith(';'):
            dest = dest[:-1]
        return ("/* FINGERPRINT_BIOMETRIC_V1 hijack */\n"
                "                        if (typeof window.runFingerprintScan === 'function') {\n"
                "                            window.runFingerprintScan(function() {\n"
                "                                window.location.href = " + dest + ";\n"
                "                            });\n"
                "                        } else {\n"
                "                            " + original + "\n"
                "                        }")
    
    new_html, n = redirect_pattern.subn(hijack, html)
    if n == 0:
        print(f"[warn no redirect hijack point] {path}")
    html = new_html
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[patched fingerprint {lang}, hijacks={n}] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'phone.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'phone.html'))
    
    patched = 0
    for tp in targets:
        if patch_file(tp):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
