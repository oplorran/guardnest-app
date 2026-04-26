#!/usr/bin/env python3
"""Add video testimonials section to CTA pages."""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Video testimonials data
EN_VIDEOS = [
    {"id": "vid-69ea899eeae9df9d91a72796", "player": "69ea899eeae9df9d91a72796"},
    {"id": "vid-69ea89a69473e88e641905de", "player": "69ea89a69473e88e641905de"},
    {"id": "vid-69ea89acc0499600c50add8f", "player": "69ea89acc0499600c50add8f"},
    {"id": "vid-69ea89a23ddf72965955f9e8", "player": "69ea89a23ddf72965955f9e8"},
    {"id": "vid-69ea89969c356ea99e8fcff8", "player": "69ea89969c356ea99e8fcff8"},
]

ES_VIDEOS = [
    {"id": "vid-69ea9ee8efb9293f974fedb9", "player": "69ea9ee8efb9293f974fedb9"},
    {"id": "vid-69ea9ee5c0499600c50b13b9", "player": "69ea9ee5c0499600c50b13b9"},
    {"id": "vid-69ea9ee19c356ea99e9005c1", "player": "69ea9ee19c356ea99e9005c1"},
    {"id": "vid-69ea9ed68151708c5bc514a6", "player": "69ea9ed68151708c5bc514a6"},
    {"id": "vid-69ea9edd8151708c5bc514ce", "player": "69ea9edd8151708c5bc514ce"},
]

EN_COPY = {
    "title": "Real People. Real Results.",
    "sub": "Watch what happened when they discovered the truth.",
    "cta": "Scroll down to get instant access →",
}

ES_COPY = {
    "title": "Personas Reales. Resultados Reales.",
    "sub": "Mira lo que pasó cuando descubrieron la verdad.",
    "cta": "Desplázate para obtener acceso instantáneo →",
}

CSS_BLOCK = '''
        /* === VIDEO_TESTIMONIALS_V1 === */
        .video-testimonials {
            margin: 28px 8px 32px;
            padding: 0;
        }
        .video-testimonials .vt-header {
            text-align: center;
            margin-bottom: 20px;
        }
        .video-testimonials .vt-title {
            font-size: 20px;
            font-weight: 700;
            color: #fff;
            margin: 0 0 6px;
        }
        .video-testimonials .vt-sub {
            font-size: 13px;
            color: #94a3b8;
            margin: 0;
        }
        .video-testimonials .vt-grid {
            display: flex;
            flex-direction: column;
            gap: 16px;
        }
        .video-testimonials .vt-item {
            background: rgba(30,30,40,0.7);
            border: 1px solid rgba(255,255,255,0.08);
            border-radius: 14px;
            padding: 12px;
            overflow: hidden;
        }
        .video-testimonials .vt-item vturb-smartplayer {
            display: block;
            margin: 0 auto;
            width: 100%;
            max-width: 100%;
            border-radius: 10px;
            overflow: hidden;
        }
        .video-testimonials .vt-cta {
            text-align: center;
            margin-top: 18px;
            font-size: 13px;
            color: #e91e63;
            font-weight: 500;
        }
        /* Light theme override */
        .video-testimonials .vt-title { color: #1f2937; }
        .video-testimonials .vt-sub { color: #6b7280; }
        .video-testimonials .vt-item {
            background: rgba(255,255,255,0.95);
            border: 1px solid #e5e7eb;
            box-shadow: 0 2px 8px rgba(0,0,0,0.06);
        }
        /* === END VIDEO_TESTIMONIALS_V1 === */
'''

def generate_html(videos, copy):
    """Generate the video testimonials HTML block."""
    items = []
    for v in videos:
        items.append(f'''            <div class="vt-item">
                <vturb-smartplayer id="{v['id']}" style="display: block; margin: 0 auto; width: 100%; max-width: 100%;"></vturb-smartplayer>
            </div>''')
    
    scripts = []
    for v in videos:
        scripts.append(f'''        <script type="text/javascript">
            (function(){{ var s=document.createElement("script"); s.src="https://scripts.converteai.net/d331dfa7-f65a-427e-934f-2c0eb96fde35/players/{v['player']}/v4/player.js"; s.async=!0; document.head.appendChild(s); }})();
        </script>''')
    
    return f'''
        <!-- VIDEO_TESTIMONIALS_V1 -->
        <div class="video-testimonials">
            <div class="vt-header">
                <h3 class="vt-title">🎥 {copy['title']}</h3>
                <p class="vt-sub">{copy['sub']}</p>
            </div>
            <div class="vt-grid">
{chr(10).join(items)}
            </div>
            <p class="vt-cta">{copy['cta']}</p>
        </div>
{chr(10).join(scripts)}
        <!-- /VIDEO_TESTIMONIALS_V1 -->

'''

def add_testimonials_to_file(filepath, videos, copy):
    """Add video testimonials section before pricing."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    # Check if already added
    if '<!-- VIDEO_TESTIMONIALS_V1 -->' in content:
        return "Already has video testimonials"
    
    # Add CSS in head
    if '/* === VIDEO_TESTIMONIALS_V1 ===' not in content:
        # Find </style> before </head>
        head_style_end = content.rfind('</style>', 0, content.find('</head>'))
        if head_style_end > 0:
            content = content[:head_style_end] + CSS_BLOCK + '\n    ' + content[head_style_end:]
    
    # Add HTML before pricing-section
    pricing_marker = '<div class="pricing-section" id="pricing">'
    if pricing_marker in content:
        html_block = generate_html(videos, copy)
        content = content.replace(pricing_marker, html_block + '        ' + pricing_marker)
        
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return "Added video testimonials"
    
    return "Could not find pricing-section marker"

def main():
    print("=" * 60)
    print("ADDING VIDEO TESTIMONIALS TO CTA PAGES")
    print("=" * 60)
    
    # English files
    en_dirs = ['mtz-en', 'mtz-en/light', 'ingles', 'ingles/light']
    for subdir in en_dirs:
        filepath = os.path.join(ROOT, subdir, 'cta-unified.html')
        if os.path.exists(filepath):
            result = add_testimonials_to_file(filepath, EN_VIDEOS, EN_COPY)
            print(f"✅ {subdir}/cta-unified.html - {result}")
        else:
            print(f"❌ {subdir}/cta-unified.html - NOT FOUND")
    
    # Spanish files
    es_dirs = ['mtz-es', 'mtz-es/light', 'espanhol', 'espanhol/light']
    for subdir in es_dirs:
        filepath = os.path.join(ROOT, subdir, 'cta-unified.html')
        if os.path.exists(filepath):
            result = add_testimonials_to_file(filepath, ES_VIDEOS, ES_COPY)
            print(f"✅ {subdir}/cta-unified.html - {result}")
        else:
            print(f"❌ {subdir}/cta-unified.html - NOT FOUND")
    
    print("\n" + "=" * 60)
    print("DONE!")
    print("=" * 60)

if __name__ == '__main__':
    main()
