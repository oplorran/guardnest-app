#!/usr/bin/env python3
"""Fix startHacking() to go directly to brute force instead of quiz."""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# All funnels
FUNNELS = [
    'mtz-en', 'mtz-en/light',
    'mtz-es', 'mtz-es/light',
    'ingles', 'ingles/light',
    'espanhol', 'espanhol/light',
    'portugues', 'portugues/light',
    'frances', 'frances/light',
]

def fix_phone_html(filepath):
    """Change startHacking() to go directly to brute force."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    
    # Find and replace the startHacking function that redirects to quiz
    # Old pattern: redirects to quiz/index.html
    old_pattern = r'''function startHacking\(\) \{
            localStorage\.setItem\('phoneResume_phone', currentPhone\);
            localStorage\.setItem\('phoneResume_country', currentCountry\);

            var quizUrl = 'quiz/index\.html\?from_phone=true';
            var urlParams = new URLSearchParams\(window\.location\.search\);
            var gender = urlParams\.get\('gender'\) \|\| localStorage\.getItem\('targetGender'\) \|\| '';
            if \(gender\) quizUrl \+= '&gender=' \+ gender;
            if \(typeof TrackingUtils !== 'undefined'\) quizUrl = TrackingUtils\.appendUTMs\(quizUrl\);
            window\.location\.href = quizUrl;
        \}'''
    
    # New pattern: go directly to brute force
    new_code = '''function startHacking() {
            // Quiz já foi feito após cadastro, ir direto para brute force
            showScreen('screen3');
            startBruteForce();
        }'''
    
    if re.search(old_pattern, content):
        content = re.sub(old_pattern, new_code, content)
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return True
    return False

def main():
    print("=" * 60)
    print("FIX: startHacking() -> direct brute force (skip quiz)")
    print("=" * 60)
    
    for funnel in FUNNELS:
        filepath = os.path.join(ROOT, funnel, 'phone.html')
        if os.path.exists(filepath):
            if fix_phone_html(filepath):
                print(f"✅ {funnel}/phone.html - fixed")
            else:
                print(f"⚠️  {funnel}/phone.html - no match (may have different format)")
        else:
            print(f"❌ {funnel}/phone.html - not found")

if __name__ == '__main__':
    main()
