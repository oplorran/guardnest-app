#!/usr/bin/env python3
"""
QUIZ_REDUCE_TO_3_V1
Reduces quiz from 6 questions to 3 (gender + motivation + emotional readiness + duration).
Removes Q5 (commitment to confidentiality) and Q6 (final commitment/responsibility).

Targets: mtz-en, mtz-es, ingles, espanhol, frances, portugues (heavy + light)
"""
import os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# All quiz directories
QUIZ_DIRS = []
for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol', 'frances', 'portugues']:
    QUIZ_DIRS.append(os.path.join(ROOT, lang, 'quiz'))
    QUIZ_DIRS.append(os.path.join(ROOT, lang, 'light', 'quiz'))


def patch_html(path):
    """Remove Q5 and Q6 sections, update Step X of N labels."""
    if not os.path.exists(path):
        print(f"[skip] missing {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'QUIZ_REDUCED_3Q_V1' in html:
        print(f"[skip] already patched {path}")
        return False
    
    # Step 1: Remove sections data-scene="5" and data-scene="6"
    # Match: <!-- ... ====== Q5 ... ====== --> ... <section class="scene" data-scene="5">...</section>
    
    # Remove Q5 section (with optional preceding comment)
    pattern_q5 = re.compile(
        r'\s*<!--\s*={3,}\s*Q5[^>]*?-->\s*<section class="scene" data-scene="5">.*?</section>',
        re.DOTALL
    )
    new_html = pattern_q5.sub('', html)
    
    # Remove Q6 section (with optional preceding comment)
    pattern_q6 = re.compile(
        r'\s*<!--\s*={3,}\s*Q6[^>]*?-->\s*<section class="scene" data-scene="6">.*?</section>',
        re.DOTALL
    )
    new_html = pattern_q6.sub('', new_html)
    
    # Update "Step X of 5" to "Step X of 3" and similar for other languages
    # Q2 was "Step 1 of 5" → "Step 1 of 3"
    # Q3 was "Step 2 of 5" → "Step 2 of 3"
    # Q4 was "Step 3 of 5" → "Step 3 of 3"
    # Q1 (gender) was "Step 1 of 6" → keep as "Step 1 of 4" or remove since gender comes from URL
    
    replacements = [
        # English / Light EN
        (r'>Step 1 of 6<', '>Step 1 of 4<'),
        (r'>Step 1 of 5<', '>Step 1 of 3<'),
        (r'>Step 2 of 5<', '>Step 2 of 3<'),
        (r'>Step 3 of 5<', '>Step 3 of 3<'),
        # Spanish (Paso X de Y)
        (r'>Paso 1 de 6<', '>Paso 1 de 4<'),
        (r'>Paso 1 de 5<', '>Paso 1 de 3<'),
        (r'>Paso 2 de 5<', '>Paso 2 de 3<'),
        (r'>Paso 3 de 5<', '>Paso 3 de 3<'),
        # French (Étape X sur Y)
        (r'>Étape 1 sur 6<', '>Étape 1 sur 4<'),
        (r'>Étape 1 sur 5<', '>Étape 1 sur 3<'),
        (r'>Étape 2 sur 5<', '>Étape 2 sur 3<'),
        (r'>Étape 3 sur 5<', '>Étape 3 sur 3<'),
        # Portuguese (Etapa X de Y)
        (r'>Etapa 1 de 6<', '>Etapa 1 de 4<'),
        (r'>Etapa 1 de 5<', '>Etapa 1 de 3<'),
        (r'>Etapa 2 de 5<', '>Etapa 2 de 3<'),
        (r'>Etapa 3 de 5<', '>Etapa 3 de 3<'),
    ]
    for pat, rep in replacements:
        new_html = re.sub(pat, rep, new_html)
    
    # Add idempotency marker at top of body (after first opening tag)
    new_html = new_html.replace('<body', '<!-- QUIZ_REDUCED_3Q_V1 -->\n<body', 1)
    
    if new_html == html:
        print(f"[no-change] {path}")
        return False
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(new_html)
    print(f"[patched HTML] {path}")
    return True


def patch_js(path):
    """Update TOTAL=6 → TOTAL=4, ACTIVE accordingly. Remove SIGNAL_MAP entries for 5 and 6."""
    if not os.path.exists(path):
        print(f"[skip] missing JS {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        js = f.read()
    
    if 'QUIZ_REDUCED_3Q_V1' in js:
        print(f"[skip JS] already patched {path}")
        return False
    
    original = js
    
    # Update TOTAL = 6 → TOTAL = 4
    js = re.sub(r'var\s+TOTAL\s*=\s*6\s*;', 'var TOTAL = 4; /* QUIZ_REDUCED_3Q_V1 */', js)
    
    # Remove SIGNAL_MAP entries for 5 and 6
    # Match: 5: { a: '...', b: '...' }, and 6: { a: '...', b: '...' }
    # The SIGNAL_MAP looks like:
    # var SIGNAL_MAP = {
    #     2: {...},
    #     3: {...},
    #     4: {...},
    #     5: {...},   <-- remove
    #     6: {...}    <-- remove
    # };
    
    # Remove line "5: { ... },"
    js = re.sub(
        r'\n\s*5:\s*\{[^}]*\},?\s*',
        '\n',
        js
    )
    # Remove line "6: { ... }" (without trailing comma since it might be last)
    js = re.sub(
        r'\n\s*6:\s*\{[^}]*\},?\s*',
        '\n',
        js
    )
    
    # Make sure entry 4 doesn't have trailing comma if it's now the last
    # Pattern: 4: { ... }, → 4: { ... }
    # but only if next non-whitespace is `};`
    js = re.sub(
        r'(4:\s*\{[^}]*\}),(\s*\};)',
        r'\1\2',
        js
    )
    
    if js == original:
        print(f"[no-change JS] {path}")
        return False
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(js)
    print(f"[patched JS] {path}")
    return True


def main():
    patched = 0
    for d in QUIZ_DIRS:
        html_path = os.path.join(d, 'index.html')
        js_path = os.path.join(d, 'script.js')
        if patch_html(html_path):
            patched += 1
        if patch_js(js_path):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
