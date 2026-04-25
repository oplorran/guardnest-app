#!/usr/bin/env python3
"""
Update CTA button animation in cta-unified.html files
"""
import os
import re

OLD_PATTERN = '''        .tier-cta { font-size: 14px; padding: 13px; margin-top: 6px; }
        .tier-card.recommended .tier-cta {
            background: linear-gradient(135deg, #10b981, #059669) !important;
            color: #fff !important; border-color: transparent !important;
            box-shadow: 0 8px 24px rgba(16,185,129,0.4) !important;
            font-size: 15px; padding: 15px;
        }
        .tier-card[data-tier="forensic"] .tier-cta {
            background: linear-gradient(135deg, #9333ea, #6d28d9) !important;
            color: #fff !important; border-color: transparent !important;
            box-shadow: 0 6px 20px rgba(147,51,234,0.35) !important;
        }'''

NEW_PATTERN = '''        .tier-cta { font-size: 14px; padding: 13px; margin-top: 6px; }
        .tier-card.recommended .tier-cta {
            background: linear-gradient(135deg, #10b981, #059669) !important;
            color: #fff !important; border-color: transparent !important;
            box-shadow: 0 8px 28px rgba(16,185,129,0.5), 0 0 40px rgba(16,185,129,0.3) !important;
            font-size: 17px; padding: 18px 24px;
            font-weight: 800;
            letter-spacing: 0.3px;
            position: relative;
            overflow: hidden;
            animation: ctaPulseGlow 2s ease-in-out infinite;
        }
        .tier-card.recommended .tier-cta::before {
            content: '';
            position: absolute;
            top: 0; left: -100%;
            width: 100%; height: 100%;
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent);
            animation: ctaShine 2.5s ease-in-out infinite;
        }
        @keyframes ctaPulseGlow {
            0%, 100% { 
                transform: scale(1); 
                box-shadow: 0 8px 28px rgba(16,185,129,0.5), 0 0 40px rgba(16,185,129,0.3);
            }
            50% { 
                transform: scale(1.03); 
                box-shadow: 0 12px 40px rgba(16,185,129,0.65), 0 0 60px rgba(16,185,129,0.4);
            }
        }
        @keyframes ctaShine {
            0% { left: -100%; }
            50%, 100% { left: 100%; }
        }
        .tier-card[data-tier="forensic"] .tier-cta {
            background: linear-gradient(135deg, #9333ea, #6d28d9) !important;
            color: #fff !important; border-color: transparent !important;
            box-shadow: 0 6px 20px rgba(147,51,234,0.35) !important;
        }'''

FILES = [
    'perfectpay/espanhol/cta-unified.html',
    'perfectpay/frances/cta-unified.html',
    'perfectpay/mtz-en/cta-unified.html',
    'perfectpay/mtz-es/cta-unified.html',
    'perfectpay/portugues/cta-unified.html',
    'perfectpay/espanhol/light/cta-unified.html',
    'perfectpay/frances/light/cta-unified.html',
    'perfectpay/ingles/light/cta-unified.html',
    'perfectpay/mtz-en/light/cta-unified.html',
    'perfectpay/mtz-es/light/cta-unified.html',
    'perfectpay/portugues/light/cta-unified.html',
]

def update_file(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    if 'ctaPulseGlow' in content:
        print(f"SKIP (already updated): {filepath}")
        return
    
    if OLD_PATTERN in content:
        content = content.replace(OLD_PATTERN, NEW_PATTERN)
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        print(f"OK: {filepath}")
    else:
        print(f"PATTERN NOT FOUND: {filepath}")

if __name__ == '__main__':
    os.chdir('/Users/pablolorran/Desktop/zapspy-funnel-backend')
    for f in FILES:
        if os.path.exists(f):
            update_file(f)
        else:
            print(f"NOT FOUND: {f}")
