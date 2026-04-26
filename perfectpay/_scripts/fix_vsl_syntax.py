#!/usr/bin/env python3
"""Fix syntax error left by remove_vsl.py"""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FILES = [
    'espanhol/phone.html',
    'ingles/phone.html',
    'mtz-es/phone.html',
    'espanhol/light/phone.html',
    'ingles/light/phone.html',
    'mtz-en/light/phone.html',
    'mtz-es/light/phone.html',
]

# The broken pattern - function stub followed by residual code
BROKEN_PATTERN = r'''                function loadVSL\(\) \{ /\* VSL removed \*/ \}

                function destroyVSL\(\) \{ /\* VSL removed \*/ \}\);
                vc\.style\.display = 'none';
            \}
        \}

        function showScreen'''

FIXED_REPLACEMENT = '''        function loadVSL() { /* VSL removed */ }

        function destroyVSL() { /* VSL removed */ }

        function showScreen'''

def fix_file(filepath):
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    if 'destroyVSL() { /* VSL removed */ });' in content:
        # More flexible replacement
        content = re.sub(
            r'\s*function loadVSL\(\) \{ /\* VSL removed \*/ \}\s*function destroyVSL\(\) \{ /\* VSL removed \*/ \}\);\s*vc\.style\.display = \'none\';\s*\}\s*\}\s*function showScreen',
            '\n        function loadVSL() { /* VSL removed */ }\n\n        function destroyVSL() { /* VSL removed */ }\n\n        function showScreen',
            content
        )
        
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return True
    return False

def main():
    print("Fixing VSL syntax errors...")
    for f in FILES:
        path = os.path.join(ROOT, f)
        if os.path.exists(path):
            if fix_file(path):
                print(f"✅ Fixed: {f}")
            else:
                print(f"⚠️  No change needed: {f}")
        else:
            print(f"❌ Not found: {f}")

if __name__ == '__main__':
    main()
