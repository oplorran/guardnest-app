#!/usr/bin/env python3
"""
Add sticky CTA bar to conversas.html light versions
"""
import re
import os

LIGHT_FILES = [
    'perfectpay/ingles/light/conversas.html',
    'perfectpay/espanhol/light/conversas.html',
    'perfectpay/mtz-en/light/conversas.html',
    'perfectpay/mtz-es/light/conversas.html',
]

# English texts
EN_HTML = '''    <!-- Sticky CTA Bar -->
    <div class="sticky-cta-bar" id="stickyCta">
        <div class="sticky-cta-inner">
            <div class="sticky-cta-data">
                <div class="sticky-cta-data-title">📊 Data recovered from this number:</div>
                <div class="sticky-cta-data-grid">
                    <span>🗑️ <strong id="stickyDeleted">358</strong> deleted msgs</span>
                    <span>📸 <strong id="stickyMedia">69</strong> hidden media</span>
                    <span>👤 <strong id="stickyContacts">9</strong> secret contacts</span>
                    <span>🌙 <strong id="stickyNight">38</strong> late night chats</span>
                </div>
            </div>
            <button class="sticky-cta-btn" id="stickyCtaBtn" onclick="goToCTAPage()">🔓 Unlock Conversations</button>
        </div>
    </div>

'''

EN_JS = '''
            // Update sticky CTA with data
            var stickyDel = localStorage.getItem('deletedMsgs') || Math.floor(Math.random()*50+40);
            var stickyMedia = localStorage.getItem('deletedMedia') || Math.floor(Math.random()*64+64);
            var stickyContacts = localStorage.getItem('hiddenContacts') || Math.floor(Math.random()*6+7);
            var stickyNight = localStorage.getItem('lateNightCount') || Math.floor(Math.random()*20+28);
            localStorage.setItem('deletedMsgs', stickyDel);
            localStorage.setItem('deletedMedia', stickyMedia);
            localStorage.setItem('hiddenContacts', stickyContacts);
            localStorage.setItem('lateNightCount', stickyNight);
            document.getElementById('stickyDeleted').textContent = stickyDel;
            document.getElementById('stickyMedia').textContent = stickyMedia;
            document.getElementById('stickyContacts').textContent = stickyContacts;
            document.getElementById('stickyNight').textContent = stickyNight;
            // Update sticky CTA button with phone number
            var targetNum = localStorage.getItem('userWhatsApp') || '';
            if (targetNum) {
                document.getElementById('stickyCtaBtn').innerHTML = '🔓 Unlock Conversations ' + targetNum;
            }'''

# Spanish texts
ES_HTML = '''    <!-- Sticky CTA Bar -->
    <div class="sticky-cta-bar" id="stickyCta">
        <div class="sticky-cta-inner">
            <div class="sticky-cta-data">
                <div class="sticky-cta-data-title">📊 Datos recuperados de este número:</div>
                <div class="sticky-cta-data-grid">
                    <span>🗑️ <strong id="stickyDeleted">358</strong> msgs eliminados</span>
                    <span>📸 <strong id="stickyMedia">69</strong> media oculta</span>
                    <span>👤 <strong id="stickyContacts">9</strong> contactos secretos</span>
                    <span>🌙 <strong id="stickyNight">38</strong> chats nocturnos</span>
                </div>
            </div>
            <button class="sticky-cta-btn" id="stickyCtaBtn" onclick="goToCTAPage()">🔓 Desbloquear Conversaciones</button>
        </div>
    </div>

'''

ES_JS = '''
            // Update sticky CTA with data
            var stickyDel = localStorage.getItem('deletedMsgs') || Math.floor(Math.random()*50+40);
            var stickyMedia = localStorage.getItem('deletedMedia') || Math.floor(Math.random()*64+64);
            var stickyContacts = localStorage.getItem('hiddenContacts') || Math.floor(Math.random()*6+7);
            var stickyNight = localStorage.getItem('lateNightCount') || Math.floor(Math.random()*20+28);
            localStorage.setItem('deletedMsgs', stickyDel);
            localStorage.setItem('deletedMedia', stickyMedia);
            localStorage.setItem('hiddenContacts', stickyContacts);
            localStorage.setItem('lateNightCount', stickyNight);
            document.getElementById('stickyDeleted').textContent = stickyDel;
            document.getElementById('stickyMedia').textContent = stickyMedia;
            document.getElementById('stickyContacts').textContent = stickyContacts;
            document.getElementById('stickyNight').textContent = stickyNight;
            // Update sticky CTA button with phone number
            var targetNum = localStorage.getItem('userWhatsApp') || '';
            if (targetNum) {
                document.getElementById('stickyCtaBtn').innerHTML = '🔓 Desbloquear Conversaciones ' + targetNum;
            }'''

CSS_BLOCK = '''
        /* Sticky CTA Bar */
        .sticky-cta-bar {
            position: fixed;
            bottom: calc(56px + var(--safe-area-bottom));
            left: 0;
            right: 0;
            background: linear-gradient(180deg, rgba(11,20,26,0) 0%, var(--bg-primary) 15%);
            padding: 20px 16px 12px;
            z-index: 99;
        }
        .sticky-cta-inner {
            background: var(--bg-secondary);
            border: 1px solid var(--divider);
            border-radius: 16px;
            padding: 12px;
            box-shadow: 0 -4px 20px rgba(0,0,0,0.3);
        }
        .sticky-cta-data {
            background: rgba(233,30,99,0.08);
            border: 1px solid rgba(233,30,99,0.2);
            border-radius: 8px;
            padding: 8px 10px;
            margin-bottom: 10px;
        }
        .sticky-cta-data-title {
            font-size: 11px;
            font-weight: 600;
            color: #E91E63;
            text-align: center;
            margin-bottom: 6px;
        }
        .sticky-cta-data-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 4px 12px;
            font-size: 12px;
            color: var(--text-secondary);
        }
        .sticky-cta-data-grid span strong {
            color: var(--text-primary);
        }
        .sticky-cta-btn {
            width: 100%;
            padding: 14px 16px;
            background: linear-gradient(135deg, var(--brand-primary), var(--brand-primary-strong));
            border: none;
            border-radius: 12px;
            color: white;
            font-size: 15px;
            font-weight: 700;
            cursor: pointer;
            box-shadow: 0 4px 20px rgba(0, 168, 132, 0.4);
            animation: stickyPulse 2s infinite;
        }
        @keyframes stickyPulse {
            0%, 100% { transform: scale(1); box-shadow: 0 4px 20px rgba(0, 168, 132, 0.4); }
            50% { transform: scale(1.02); box-shadow: 0 6px 28px rgba(0, 168, 132, 0.5); }
        }
'''

def process_file(filepath):
    is_spanish = 'espanhol' in filepath or 'mtz-es' in filepath
    html_block = ES_HTML if is_spanish else EN_HTML
    js_block = ES_JS if is_spanish else EN_JS
    
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    # Skip if already has sticky CTA
    if 'sticky-cta-bar' in content:
        print(f"SKIP (already has sticky CTA): {filepath}")
        return
    
    changes = 0
    
    # 1. Update padding-bottom
    content = content.replace('padding-bottom: 180px;', 'padding-bottom: 220px;')
    
    # 2. Add CSS before </style>
    # Find the last </style> that's part of main styles (not mobile-safety)
    pattern = r'(\n    </style>\n    <script src="js/sentry-init\.js")'
    if re.search(pattern, content):
        content = re.sub(pattern, CSS_BLOCK + r'\1', content)
        changes += 1
    
    # 3. Add HTML before <!-- Bottom Navigation -->
    if '<!-- Conversations List -->' in content:
        content = content.replace(
            '    <!-- Conversations List -->\n    <div class="conversations-list" id="conversationsList"></div>\n\n    <!-- Bottom Navigation -->',
            '    <!-- Conversations List -->\n    <div class="conversations-list" id="conversationsList"></div>\n\n' + html_block + '    <!-- Bottom Navigation -->'
        )
        changes += 1
    
    # 4. Add JS after deleted count update
    marker = "if (alertEl) alertEl.textContent = deletedCount + ' deleted messages recovered!';"
    marker_es = "if (alertEl) alertEl.textContent = deletedCount + ' ¡mensajes eliminados recuperados!';"
    
    if marker in content:
        content = content.replace(marker, marker + js_block)
        changes += 1
    elif marker_es in content:
        content = content.replace(marker_es, marker_es + js_block)
        changes += 1
    
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)
    
    print(f"OK: {filepath} ({changes} sections updated)")

if __name__ == '__main__':
    os.chdir('/Users/pablolorran/Desktop/zapspy-funnel-backend')
    for f in LIGHT_FILES:
        if os.path.exists(f):
            process_file(f)
        else:
            print(f"NOT FOUND: {f}")
