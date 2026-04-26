#!/usr/bin/env python3
"""Remove VSL from phone.html and reduce loading time to ~30 seconds."""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Only EN and ES funnels for now (no PT/FR videos provided)
TARGET_DIRS = [
    'mtz-en', 'mtz-en/light',
    'ingles', 'ingles/light',
    'mtz-es', 'mtz-es/light',
    'espanhol', 'espanhol/light',
]

def remove_vsl_from_file(filepath):
    """Remove VSL elements and reduce loading time."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    changes = []
    
    # 1. Remove VSL urgent head block
    pattern = r'<!-- VSL_RETENTION_V1 -->\s*<div class="vsl-urgent-head">.*?</div>\s*'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-urgent-head')
    
    # 2. Remove VSL container
    pattern = r'<div id="vslContainer"[^>]*>.*?</div>\s*'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vslContainer')
    
    # 3. Remove VSL social strip
    pattern = r'<div class="vsl-social-strip">.*?</div>\s*'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-social-strip')
    
    # 4. Remove VSL teaser block
    pattern = r'<div class="vsl-teaser">.*?</div>\s*</div>\s*'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-teaser')
    
    # 5. Remove VSL sticky nudge element
    pattern = r'<!-- VSL_RETENTION_V1: anti-exit nudge -->\s*<div class="vsl-sticky-nudge"[^>]*>.*?</div>\s*'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-sticky-nudge')
    
    # 6. Remove the entire sticky nudge script block
    pattern = r'<script>\s*\(function\(\)\s*\{\s*var nudge = document\.getElementById\([\'"]vslStickyNudge[\'"]\);.*?\}\)\(\);\s*</script>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vslStickyNudge script')
    
    # 7. Remove loadVSL function
    pattern = r'function loadVSL\(\)\s*\{[^}]*window\._vslLoaded = true;[^}]*\}'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, 'function loadVSL() { /* VSL removed */ }', content, flags=re.DOTALL)
        changes.append('Stubbed loadVSL')
    
    # 8. Remove destroyVSL function
    pattern = r'function destroyVSL\(\)\s*\{[^}]*if \(!window\._vslLoaded\) return;[^}]*\}'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, 'function destroyVSL() { /* VSL removed */ }', content, flags=re.DOTALL)
        changes.append('Stubbed destroyVSL')
    
    # 9. Reduce VSL_DURATION_MS from 398000 to 30000 (30 seconds)
    pattern = r'const VSL_DURATION_MS = 398000;'
    if pattern in content:
        content = content.replace(pattern, 'const VSL_DURATION_MS = 30000;')
        changes.append('Reduced VSL_DURATION_MS to 30000')
    
    # 10. Also handle variant: var VSL_DURATION_MS
    pattern = r'var VSL_DURATION_MS = 398000;'
    if pattern in content:
        content = content.replace(pattern, 'var VSL_DURATION_MS = 30000;')
        changes.append('Reduced VSL_DURATION_MS (var) to 30000')
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return changes
    return []

def main():
    print("=" * 60)
    print("REMOVING VSL FROM PHONE.HTML FILES")
    print("=" * 60)
    
    for subdir in TARGET_DIRS:
        filepath = os.path.join(ROOT, subdir, 'phone.html')
        if os.path.exists(filepath):
            changes = remove_vsl_from_file(filepath)
            if changes:
                print(f"\n✅ {subdir}/phone.html")
                for c in changes:
                    print(f"   - {c}")
            else:
                print(f"\n⚠️  {subdir}/phone.html - No changes needed")
        else:
            print(f"\n❌ {subdir}/phone.html - NOT FOUND")
    
    print("\n" + "=" * 60)
    print("DONE!")
    print("=" * 60)

if __name__ == '__main__':
    main()
