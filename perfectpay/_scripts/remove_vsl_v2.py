#!/usr/bin/env python3
"""Remove VSL from phone.html v2 - more surgical approach."""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TARGET_DIRS = [
    'mtz-en', 'mtz-en/light',
    'ingles', 'ingles/light',
    'mtz-es', 'mtz-es/light',
    'espanhol', 'espanhol/light',
]

def remove_vsl_from_file(filepath):
    """Remove VSL elements carefully preserving bf-form structure."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    changes = []
    
    # 1. Remove VSL urgent head block (the exact block only)
    pattern = r'\n\s*<!-- VSL_RETENTION_V1 -->\s*\n\s*<div class="vsl-urgent-head">.*?</div>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-urgent-head')
    
    # 2. Remove VSL container (just the div)
    pattern = r'\n\s*<div id="vslContainer"[^>]*></div>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vslContainer')
    
    # 3. Remove VSL social strip (full block)
    pattern = r'\n\s*<div class="vsl-social-strip">.*?</div>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-social-strip')
    
    # 4. Remove VSL teaser block (full block with ul inside)
    pattern = r'\n\s*<div class="vsl-teaser">.*?</ul>\s*</div>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-teaser')
    
    # 5. Remove VSL anti-exit nudge element
    pattern = r'\s*<!-- VSL_RETENTION_V1: anti-exit nudge -->\s*<div class="vsl-sticky-nudge"[^>]*>.*?</div>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vsl-sticky-nudge')
    
    # 6. Remove the sticky nudge script block
    pattern = r'\s*<script>\s*\(function\(\)\s*\{\s*var nudge = document\.getElementById\([\'"]vslStickyNudge[\'"]\);.*?\}\)\(\);\s*</script>'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, '', content, flags=re.DOTALL)
        changes.append('Removed vslStickyNudge script')
    
    # 7. Stub loadVSL function (preserve structure)
    pattern = r'function loadVSL\(\)\s*\{[^}]*window\._vslLoaded\s*=\s*true;[^}]*\}'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, 'function loadVSL() { /* VSL removed */ }', content, flags=re.DOTALL)
        changes.append('Stubbed loadVSL')
    
    # 8. Stub destroyVSL function (preserve structure)
    # This is a multi-line function, need to be careful
    pattern = r'function destroyVSL\(\)\s*\{\s*if\s*\(!window\._vslLoaded\)\s*return;.*?vc\.style\.display\s*=\s*[\'"]none[\'"];\s*\}\s*\}'
    if re.search(pattern, content, re.DOTALL):
        content = re.sub(pattern, 'function destroyVSL() { /* VSL removed */ }', content, flags=re.DOTALL)
        changes.append('Stubbed destroyVSL')
    
    # 9. Reduce VSL_DURATION_MS
    for old_val in ['398000', '442000', '400000']:
        pattern = f'const VSL_DURATION_MS = {old_val};'
        if pattern in content:
            content = content.replace(pattern, 'const VSL_DURATION_MS = 30000;')
            changes.append(f'Reduced VSL_DURATION_MS from {old_val} to 30000')
            break
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return changes
    return []

def main():
    print("=" * 60)
    print("REMOVING VSL FROM PHONE.HTML (v2 - surgical)")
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
                print(f"\n⚠️  {subdir}/phone.html - No changes")
        else:
            print(f"\n❌ {subdir}/phone.html - NOT FOUND")
    
    print("\n" + "=" * 60)
    print("DONE!")

if __name__ == '__main__':
    main()
