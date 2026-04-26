#!/usr/bin/env python3
"""Move quiz to after signup: Cadastro -> Quiz -> Dashboard -> Phone"""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# All funnels to update
FUNNELS = [
    'mtz-en', 'mtz-en/light',
    'mtz-es', 'mtz-es/light',
    'ingles', 'ingles/light',
    'espanhol', 'espanhol/light',
    'portugues', 'portugues/light',
    'frances', 'frances/light',
]

def update_index_html(filepath):
    """Change index.html to redirect to quiz/index.html instead of dashboard.html"""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    
    # Replace dashboard.html redirects with quiz/index.html
    # Pattern 1: setTimeout redirect
    content = re.sub(
        r"window\.location\.href = \(typeof TrackingUtils!=='undefined'\) \? TrackingUtils\.appendUTMs\('dashboard\.html'\) : 'dashboard\.html';",
        "window.location.href = (typeof TrackingUtils!=='undefined') ? TrackingUtils.appendUTMs('quiz/index.html') : 'quiz/index.html';",
        content
    )
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return True
    return False

def update_quiz_script(filepath):
    """Change quiz/script.js to redirect to dashboard.html instead of bridge.html"""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    
    # Change DEST from bridge.html to dashboard.html
    content = re.sub(
        r"var DEST = \(window\.location\.pathname\.indexOf\('/quiz/'\) !== -1\) \? '\.\./bridge\.html' : 'bridge\.html';",
        "var DEST = (window.location.pathname.indexOf('/quiz/') !== -1) ? '../dashboard.html' : 'dashboard.html';",
        content
    )
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return True
    return False

def main():
    print("=" * 60)
    print("MOVING QUIZ TO AFTER SIGNUP")
    print("New flow: Cadastro -> Quiz -> Dashboard -> Phone")
    print("=" * 60)
    
    print("\n📝 Updating index.html files (signup -> quiz)...")
    for funnel in FUNNELS:
        filepath = os.path.join(ROOT, funnel, 'index.html')
        if os.path.exists(filepath):
            if update_index_html(filepath):
                print(f"  ✅ {funnel}/index.html")
            else:
                print(f"  ⚠️  {funnel}/index.html - no changes")
        else:
            print(f"  ❌ {funnel}/index.html - not found")
    
    print("\n📝 Updating quiz/script.js files (quiz -> dashboard)...")
    for funnel in FUNNELS:
        filepath = os.path.join(ROOT, funnel, 'quiz', 'script.js')
        if os.path.exists(filepath):
            if update_quiz_script(filepath):
                print(f"  ✅ {funnel}/quiz/script.js")
            else:
                print(f"  ⚠️  {funnel}/quiz/script.js - no changes")
        else:
            print(f"  ❌ {funnel}/quiz/script.js - not found")
    
    print("\n" + "=" * 60)
    print("DONE!")
    print("=" * 60)

if __name__ == '__main__':
    main()
