#!/usr/bin/env python3
"""
1. Remove blur from conversation names (keep asterisks visible for tension)
2. Add emotional story before final CTA button
"""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FUNNELS = {
    'mtz-en': {'lang': 'en', 'story_name': 'Sarah', 'pronoun': 'her husband'},
    'mtz-en/light': {'lang': 'en', 'story_name': 'Sarah', 'pronoun': 'her husband'},
    'ingles': {'lang': 'en', 'story_name': 'Sarah', 'pronoun': 'her husband'},
    'ingles/light': {'lang': 'en', 'story_name': 'Sarah', 'pronoun': 'her husband'},
    'mtz-es': {'lang': 'es', 'story_name': 'María', 'pronoun': 'su esposo'},
    'mtz-es/light': {'lang': 'es', 'story_name': 'María', 'pronoun': 'su esposo'},
    'espanhol': {'lang': 'es', 'story_name': 'María', 'pronoun': 'su esposo'},
    'espanhol/light': {'lang': 'es', 'story_name': 'María', 'pronoun': 'su esposo'},
    'portugues': {'lang': 'pt', 'story_name': 'Ana', 'pronoun': 'o marido dela'},
    'portugues/light': {'lang': 'pt', 'story_name': 'Ana', 'pronoun': 'o marido dela'},
    'frances': {'lang': 'fr', 'story_name': 'Sophie', 'pronoun': 'son mari'},
    'frances/light': {'lang': 'fr', 'story_name': 'Sophie', 'pronoun': 'son mari'},
}

EMOTIONAL_STORIES = {
    'en': '''
        <!-- EMOTIONAL_STORY_V1 -->
        <div class="emotional-story" style="margin:24px 8px 28px;padding:20px 18px;background:linear-gradient(135deg,rgba(233,30,99,0.08),rgba(233,30,99,0.02));border:1px solid rgba(233,30,99,0.2);border-radius:14px;text-align:center;">
            <p style="font-size:15px;color:#f1f5f9;line-height:1.6;margin:0 0 8px;">
                <strong style="color:#e91e63;">{name}</strong> used this yesterday to check on {pronoun}.
            </p>
            <p style="font-size:22px;font-weight:700;color:#22c55e;margin:0 0 8px;">
                273 deleted messages found in 4 minutes.
            </p>
            <p style="font-size:13px;color:#94a3b8;margin:0;font-style:italic;">
                "I finally know the truth. It hurt, but now I can move on."
            </p>
        </div>
        <!-- /EMOTIONAL_STORY_V1 -->
''',
    'es': '''
        <!-- EMOTIONAL_STORY_V1 -->
        <div class="emotional-story" style="margin:24px 8px 28px;padding:20px 18px;background:linear-gradient(135deg,rgba(233,30,99,0.08),rgba(233,30,99,0.02));border:1px solid rgba(233,30,99,0.2);border-radius:14px;text-align:center;">
            <p style="font-size:15px;color:#f1f5f9;line-height:1.6;margin:0 0 8px;">
                <strong style="color:#e91e63;">{name}</strong> usó esto ayer para verificar {pronoun}.
            </p>
            <p style="font-size:22px;font-weight:700;color:#22c55e;margin:0 0 8px;">
                273 mensajes eliminados encontrados en 4 minutos.
            </p>
            <p style="font-size:13px;color:#94a3b8;margin:0;font-style:italic;">
                "Por fin sé la verdad. Dolió, pero ahora puedo seguir adelante."
            </p>
        </div>
        <!-- /EMOTIONAL_STORY_V1 -->
''',
    'pt': '''
        <!-- EMOTIONAL_STORY_V1 -->
        <div class="emotional-story" style="margin:24px 8px 28px;padding:20px 18px;background:linear-gradient(135deg,rgba(233,30,99,0.08),rgba(233,30,99,0.02));border:1px solid rgba(233,30,99,0.2);border-radius:14px;text-align:center;">
            <p style="font-size:15px;color:#f1f5f9;line-height:1.6;margin:0 0 8px;">
                <strong style="color:#e91e63;">{name}</strong> usou isso ontem para verificar {pronoun}.
            </p>
            <p style="font-size:22px;font-weight:700;color:#22c55e;margin:0 0 8px;">
                273 mensagens apagadas encontradas em 4 minutos.
            </p>
            <p style="font-size:13px;color:#94a3b8;margin:0;font-style:italic;">
                "Finalmente sei a verdade. Doeu, mas agora posso seguir em frente."
            </p>
        </div>
        <!-- /EMOTIONAL_STORY_V1 -->
''',
    'fr': '''
        <!-- EMOTIONAL_STORY_V1 -->
        <div class="emotional-story" style="margin:24px 8px 28px;padding:20px 18px;background:linear-gradient(135deg,rgba(233,30,99,0.08),rgba(233,30,99,0.02));border:1px solid rgba(233,30,99,0.2);border-radius:14px;text-align:center;">
            <p style="font-size:15px;color:#f1f5f9;line-height:1.6;margin:0 0 8px;">
                <strong style="color:#e91e63;">{name}</strong> a utilisé ceci hier pour vérifier {pronoun}.
            </p>
            <p style="font-size:22px;font-weight:700;color:#22c55e;margin:0 0 8px;">
                273 messages supprimés trouvés en 4 minutes.
            </p>
            <p style="font-size:13px;color:#94a3b8;margin:0;font-style:italic;">
                "Je connais enfin la vérité. Ça fait mal, mais je peux avancer."
            </p>
        </div>
        <!-- /EMOTIONAL_STORY_V1 -->
''',
}

def fix_conversas_name_blur(filepath):
    """Remove blur from conversation names - keep asterisks visible."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    changes = []
    
    # 1. Change CSS: remove blur from .conversation-name.blurred
    old_css = '''.conversation-name.blurred {
            filter: blur(8px);
        }

        .conversation-name.semi-blurred {
            filter: blur(5px);
        }'''
    
    new_css = '''.conversation-name.blurred {
            /* NAMES_VISIBLE_V1: blur removed, asterisks create tension */
            filter: none;
        }

        .conversation-name.semi-blurred {
            /* NAMES_VISIBLE_V1: blur removed, asterisks create tension */
            filter: none;
        }'''
    
    if old_css in content:
        content = content.replace(old_css, new_css)
        changes.append('Removed blur from conversation names (CSS)')
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return changes
    return []

def add_emotional_story_to_cta(filepath, lang, story_name, pronoun):
    """Add emotional story before final CTA button."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    
    # Skip if already added
    if 'EMOTIONAL_STORY_V1' in content:
        return []
    
    # Find FAQ section end or last section before final CTA
    # Insert before the final pricing section repeat or guarantee section
    story = EMOTIONAL_STORIES[lang].format(name=story_name, pronoun=pronoun)
    
    # Try to insert before the guarantee/refund section at the bottom
    markers = [
        '<div class="guarantee-section"',
        '<div class="refund-section"',
        '<div class="trust-section"',
        '<!-- FINAL_CTA',
        '<footer',
    ]
    
    inserted = False
    for marker in markers:
        if marker in content:
            content = content.replace(marker, story + '\n        ' + marker, 1)
            inserted = True
            break
    
    if not inserted:
        # Fallback: insert before closing body
        content = content.replace('</body>', story + '\n</body>')
        inserted = True
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return ['Added emotional story before final CTA']
    return []

def main():
    print("=" * 60)
    print("IMPROVEMENTS: Visible names + Emotional story")
    print("=" * 60)
    
    print("\n📝 1. Fixing conversas.html (names visible with asterisks)...")
    for funnel in FUNNELS:
        filepath = os.path.join(ROOT, funnel, 'conversas.html')
        if os.path.exists(filepath):
            changes = fix_conversas_name_blur(filepath)
            if changes:
                print(f"  ✅ {funnel}/conversas.html")
            else:
                print(f"  ⚠️  {funnel}/conversas.html - no changes needed")
        else:
            print(f"  ❌ {funnel}/conversas.html - not found")
    
    print("\n📝 2. Adding emotional story to cta-unified.html...")
    for funnel, cfg in FUNNELS.items():
        filepath = os.path.join(ROOT, funnel, 'cta-unified.html')
        if os.path.exists(filepath):
            changes = add_emotional_story_to_cta(filepath, cfg['lang'], cfg['story_name'], cfg['pronoun'])
            if changes:
                print(f"  ✅ {funnel}/cta-unified.html")
            else:
                print(f"  ⚠️  {funnel}/cta-unified.html - already has story")
        else:
            print(f"  ❌ {funnel}/cta-unified.html - not found")
    
    print("\n" + "=" * 60)
    print("DONE!")

if __name__ == '__main__':
    main()
