#!/usr/bin/env python3
"""
BLURRED_AUDIO_V1
Adds a procedural "blurred audio preview" experience on conversas.html:
- When user clicks a locked conversation, plays a 1.8s muffled/distorted audio
  generated via Web Audio API (no external file required).
- Modal shows a waveform visualization while the audio plays.
- Modal copy emphasizes "🎧 Hear the rest — unlock now".

Targets: ingles, espanhol, mtz-en, mtz-es (heavy + light) = 8 conversas.html files
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TEXTS = {
    'en': {
        'audio_label': '🎧 Audio preview intercepted',
        'audio_sub': 'You\'re hearing 1.5s of a private voice note',
        'cta_addon': 'Hear the full message',
    },
    'es': {
        'audio_label': '🎧 Vista previa del audio interceptado',
        'audio_sub': 'Estás escuchando 1.5s de una nota de voz privada',
        'cta_addon': 'Escucha el mensaje completo',
    },
}

CSS_BLOCK = '''
/* BLURRED_AUDIO_V1 */
.blurred-audio-preview {
    margin: 0 0 18px;
    padding: 14px 14px;
    background: linear-gradient(135deg, rgba(0,168,132,0.12), rgba(0,168,132,0.04));
    border: 1px solid rgba(0,168,132,0.35);
    border-radius: 12px;
    display: none;
    align-items: center;
    gap: 12px;
    text-align: left;
    animation: bapFadeIn 0.4s ease;
}
.blurred-audio-preview.show { display: flex; }
@keyframes bapFadeIn {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
}
.bap-icon {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: linear-gradient(135deg, #00a884, #008060);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    animation: bapPulse 1.4s infinite;
}
@keyframes bapPulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(0,168,132,0.45); }
    50% { box-shadow: 0 0 0 9px rgba(0,168,132,0); }
}
.bap-info { flex: 1; min-width: 0; }
.bap-label {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--text-primary, #1a1a1a);
    margin-bottom: 2px;
}
.bap-sub {
    font-size: 11px;
    color: var(--text-secondary, #6b7280);
}
.bap-wave {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 24px;
    margin-top: 6px;
}
.bap-wave-bar {
    width: 3px;
    background: linear-gradient(180deg, #00a884, #008060);
    border-radius: 2px;
    height: 6px;
    transition: height 0.15s ease;
    opacity: 0.5;
}
.bap-wave.playing .bap-wave-bar { opacity: 1; }
'''

JS_BLOCK = '''
    <!-- BLURRED_AUDIO_V1 -->
    <script>
    (function() {
        var ctx = null;
        var playing = false;
        var waveInterval = null;
        var stopTimer = null;
        function getCtx() {
            if (!ctx) {
                try { ctx = new (window.AudioContext || window.webkitAudioContext)(); }
                catch (e) { return null; }
            }
            return ctx;
        }
        function playMuffledVoice(durationMs) {
            var c = getCtx();
            if (!c) return;
            try { if (c.state === 'suspended') c.resume(); } catch(e) {}
            var now = c.currentTime;
            var endTime = now + (durationMs / 1000);
            // Female-ish "talking" simulation: 3 bursts of pitched noise + LFO
            // Heavy lowpass ~700Hz to make it muffled (like through a wall)
            var bursts = [
                { start: 0,    dur: 0.55, baseFreq: 220 },
                { start: 0.7,  dur: 0.42, baseFreq: 260 },
                { start: 1.25, dur: 0.45, baseFreq: 200 },
            ];
            bursts.forEach(function(b) {
                var t0 = now + b.start;
                if (t0 >= endTime) return;
                // Carrier oscillator with pitch modulation
                var osc = c.createOscillator();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(b.baseFreq, t0);
                // Random pitch wobble to simulate speech
                var pts = 8;
                for (var i = 1; i <= pts; i++) {
                    var t = t0 + (b.dur * i / pts);
                    var f = b.baseFreq + (Math.random() * 90 - 45);
                    osc.frequency.linearRampToValueAtTime(f, t);
                }
                // LFO (vibrato) for vocal-like wobble
                var lfo = c.createOscillator();
                lfo.frequency.value = 5;
                var lfoGain = c.createGain();
                lfoGain.gain.value = 6;
                lfo.connect(lfoGain).connect(osc.frequency);
                // Heavy lowpass to make it sound muffled / through-a-wall
                var lp = c.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 650;
                lp.Q.value = 0.7;
                // Slight bandpass for "human" tone
                var bp = c.createBiquadFilter();
                bp.type = 'bandpass';
                bp.frequency.value = 400;
                bp.Q.value = 1.2;
                // Envelope (fade in / out per burst)
                var g = c.createGain();
                g.gain.setValueAtTime(0, t0);
                g.gain.linearRampToValueAtTime(0.18, t0 + 0.05);
                g.gain.linearRampToValueAtTime(0.14, t0 + b.dur - 0.05);
                g.gain.linearRampToValueAtTime(0, t0 + b.dur);
                // Connect chain: osc → lp → bp → g → destination
                osc.connect(lp);
                lp.connect(bp);
                bp.connect(g);
                g.connect(c.destination);
                osc.start(t0);
                osc.stop(t0 + b.dur);
                lfo.start(t0);
                lfo.stop(t0 + b.dur);
            });
            // Add subtle background "tape hiss" for realism
            var noiseBuffer = c.createBuffer(1, c.sampleRate * (durationMs / 1000), c.sampleRate);
            var data = noiseBuffer.getChannelData(0);
            for (var i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.06;
            var noise = c.createBufferSource();
            noise.buffer = noiseBuffer;
            var noiseLp = c.createBiquadFilter();
            noiseLp.type = 'lowpass';
            noiseLp.frequency.value = 1200;
            var noiseGain = c.createGain();
            noiseGain.gain.value = 0.5;
            noise.connect(noiseLp).connect(noiseGain).connect(c.destination);
            noise.start(now);
            noise.stop(endTime);
        }
        function animateWave(durationMs) {
            var bars = document.querySelectorAll('.bap-wave-bar');
            if (!bars.length) return;
            var wave = document.querySelector('.bap-wave');
            if (wave) wave.classList.add('playing');
            waveInterval = setInterval(function() {
                bars.forEach(function(b) {
                    b.style.height = (Math.random() * 18 + 4) + 'px';
                });
            }, 80);
            stopTimer = setTimeout(function() {
                clearInterval(waveInterval);
                bars.forEach(function(b) { b.style.height = '6px'; });
                if (wave) wave.classList.remove('playing');
                playing = false;
            }, durationMs);
        }
        window.playBlurredAudioPreview = function() {
            if (playing) return;
            playing = true;
            var DUR = 1800;
            var preview = document.getElementById('blurredAudioPreview');
            if (preview) preview.classList.add('show');
            playMuffledVoice(DUR);
            animateWave(DUR);
        };
        window.resetBlurredAudioPreview = function() {
            playing = false;
            if (waveInterval) { clearInterval(waveInterval); waveInterval = null; }
            if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
            var preview = document.getElementById('blurredAudioPreview');
            if (preview) preview.classList.remove('show');
        };
    })();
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
    
    if 'BLURRED_AUDIO_V1' in html:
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
    
    # 2) Inject preview block inside the modal (above modalText)
    #    We need to find: <div class="modal" or modal-content; for the locked conversation modal
    #    The modal contains <div class="modal-content"> and id="modalText"
    
    preview_html = (
        '            <!-- BLURRED_AUDIO_V1 -->\n'
        '            <div class="blurred-audio-preview" id="blurredAudioPreview">\n'
        '                <div class="bap-icon">\n'
        '                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>\n'
        '                </div>\n'
        '                <div class="bap-info">\n'
        '                    <div class="bap-label">' + t['audio_label'] + '</div>\n'
        '                    <div class="bap-sub">' + t['audio_sub'] + '</div>\n'
        '                    <div class="bap-wave">\n'
        '                        <span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span><span class="bap-wave-bar"></span>\n'
        '                    </div>\n'
        '                </div>\n'
        '            </div>\n'
    )
    
    # Insert preview just before <p ... id="modalText"> tag
    text_match = re.search(r'(\s*)(<p[^>]*id="modalText"[^>]*>)', html)
    if not text_match:
        # Maybe it uses a different tag
        text_match = re.search(r'(\s*)(<[^<]*id="modalText"[^>]*>)', html)
    if text_match:
        insert_at = text_match.start(2)
        # Calculate indentation from match.group(1)
        html = html[:insert_at] + preview_html + html[insert_at:]
    else:
        print(f"[warn no modalText] {path}")
    
    # 3) Hijack openConversation to also call playBlurredAudioPreview
    # And resetBlurredAudioPreview on closeModal
    # Find: document.getElementById('modalOverlay').classList.add('show');
    
    show_pattern = "document.getElementById('modalOverlay').classList.add('show');"
    new_show = (
        show_pattern + '\n'
        '                /* BLURRED_AUDIO_V1 */\n'
        '                if (typeof window.playBlurredAudioPreview === \'function\') {\n'
        '                    setTimeout(function() { window.playBlurredAudioPreview(); }, 250);\n'
        '                }'
    )
    if show_pattern in html:
        html = html.replace(show_pattern, new_show, 1)
    
    # Hijack closeModal: add resetBlurredAudioPreview() at start
    close_pattern = "function closeModal() {\n            document.getElementById('modalOverlay').classList.remove('show');"
    new_close = (
        "function closeModal() {\n"
        "            /* BLURRED_AUDIO_V1 */\n"
        "            if (typeof window.resetBlurredAudioPreview === 'function') window.resetBlurredAudioPreview();\n"
        "            document.getElementById('modalOverlay').classList.remove('show');"
    )
    if close_pattern in html:
        html = html.replace(close_pattern, new_close, 1)
    
    # 4) Add JS block before </body>
    body_close = html.rfind('</body>')
    if body_close == -1:
        body_close = len(html)
    html = html[:body_close] + JS_BLOCK + html[body_close:]
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[patched blurred audio {lang}] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'conversas.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'conversas.html'))
    
    patched = 0
    for tp in targets:
        if patch_file(tp):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
