#!/usr/bin/env python3
"""Fix sticky CTA to work properly in dark theme."""

import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FUNNELS = [
    'mtz-en', 'mtz-en/light',
    'mtz-es', 'mtz-es/light',
    'ingles', 'ingles/light',
    'espanhol', 'espanhol/light',
    'portugues', 'portugues/light',
    'frances', 'frances/light',
]

# CSS to add for dark theme support
DARK_THEME_CSS = '''
        /* DARK_THEME_CTA_FIX_V1 */
        .theme-dark .sticky-cta-bar {
            background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.95) 15%, #000 30%);
        }
        .theme-dark .sticky-cta-inner {
            background: #1a1a1a;
            border: 1px solid rgba(255,255,255,0.1);
            box-shadow: 0 -4px 20px rgba(0,0,0,0.5);
        }
        .theme-dark .sticky-cta-data {
            background: linear-gradient(135deg, rgba(233,30,99,0.15), rgba(233,30,99,0.05));
            border: 1px solid rgba(233,30,99,0.3);
        }
        .theme-dark .sticky-cta-data-title {
            color: #f472b6;
        }
        .theme-dark .sticky-cta-data-grid {
            color: #e5e7eb;
        }
        .theme-dark .sticky-cta-data-grid span {
            color: #e5e7eb;
        }
        .theme-dark .sticky-cta-data-grid span strong {
            color: #ffffff;
        }
        /* /DARK_THEME_CTA_FIX_V1 */
'''

def fix_conversas(filepath):
    """Add dark theme styles to conversas.html"""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    # Skip if already fixed
    if 'DARK_THEME_CTA_FIX_V1' in content:
        return False
    
    # Find the sticky-cta-btn style and add after it
    marker = '.sticky-cta-btn {'
    if marker in content:
        # Find the closing brace of .sticky-cta-btn
        idx = content.find(marker)
        # Find the animation property end
        anim_idx = content.find('animation: stickyPulse', idx)
        if anim_idx > 0:
            # Find the end of that rule (next closing brace after the semicolon)
            end_idx = content.find('}', anim_idx)
            if end_idx > 0:
                content = content[:end_idx+1] + '\n' + DARK_THEME_CSS + content[end_idx+1:]
                
                with open(filepath, 'w', encoding='utf-8') as f:
                    f.write(content)
                return True
    
    return False

def main():
    print("=" * 60)
    print("FIX: Sticky CTA dark theme support")
    print("=" * 60)
    
    for funnel in FUNNELS:
        filepath = os.path.join(ROOT, funnel, 'conversas.html')
        if os.path.exists(filepath):
            if fix_conversas(filepath):
                print(f"✅ {funnel}/conversas.html")
            else:
                print(f"⚠️  {funnel}/conversas.html - no changes or already fixed")
        else:
            print(f"❌ {funnel}/conversas.html - not found")

if __name__ == '__main__':
    main()
