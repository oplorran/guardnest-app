#!/usr/bin/env python3
"""
REMOVE_PASSWORDS_V2
Removes both password fields (Create password + Confirm password) from index.html.
Backend will auto-generate a password for the user.
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

INDEX_FILES = []
for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol', 'frances', 'portugues']:
    INDEX_FILES.append(os.path.join(ROOT, lang, 'index.html'))
    INDEX_FILES.append(os.path.join(ROOT, lang, 'light', 'index.html'))


def find_input_group_block(lines, target_id):
    """
    Locate the <div class="input-group has-toggle"> ... </div> block 
    that contains the input with target_id. Returns (start_line, end_line) inclusive (1-indexed).
    """
    n = len(lines)
    # Find line index of the input with the target id
    target_idx = None
    for i, ln in enumerate(lines):
        if f'id="{target_id}"' in ln and 'type="password"' in ln:
            target_idx = i
            break
    if target_idx is None:
        return None
    
    # Walk up to find <div class="input-group has-toggle">
    start = None
    for i in range(target_idx, -1, -1):
        if 'class="input-group has-toggle"' in lines[i] and '<div' in lines[i]:
            start = i
            break
    if start is None:
        return None
    
    # Walk down from start to find matching </div> via div counting
    depth = 0
    end = None
    for i in range(start, n):
        opens = lines[i].count('<div')
        closes = lines[i].count('</div>')
        depth += opens - closes
        if depth <= 0:
            end = i
            break
    if end is None:
        return None
    return (start, end)


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip] missing {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'PASSWORDS_REMOVED_V2' in html:
        print(f"[skip already] {path}")
        return False
    
    # Strip out previous v1 marker if present
    html = html.replace('<!-- PASSWORDS_REMOVED_V1 -->\n', '')
    
    lines = html.split('\n')
    n_orig = len(lines)
    
    # Remove confirm-password block first (so removing password block doesn't shift indexes for confirm)
    # Find confirm first
    rng_confirm = find_input_group_block(lines, 'loginConfirmPassword')
    if rng_confirm:
        # delete lines[start..end]
        # Also delete leading blank line if present
        s, e = rng_confirm
        # Include trailing empty line after
        if e + 1 < len(lines) and lines[e + 1].strip() == '':
            e += 1
        del lines[s:e+1]
    
    rng_pwd = find_input_group_block(lines, 'loginPassword')
    if rng_pwd:
        s, e = rng_pwd
        if e + 1 < len(lines) and lines[e + 1].strip() == '':
            e += 1
        del lines[s:e+1]
    
    new_html = '\n'.join(lines)
    
    # Update JS handleLogin: replace password capture with auto-generated
    js_block_old_pattern = re.compile(
        r"(var password = document\.getElementById\('loginPassword'\)\.value;\s*"
        r"var confirmPassword = document\.getElementById\('loginConfirmPassword'\)\.value;)",
        re.MULTILINE
    )
    js_block_new = (
        "var password = 'auto_' + Math.random().toString(36).slice(2, 14); /* PASSWORDS_REMOVED_V2 */\n"
        "            var confirmPassword = password;"
    )
    new_html = js_block_old_pattern.sub(js_block_new, new_html)
    
    # Remove password length validation
    new_html = re.sub(
        r"if \(!password \|\| password\.length < 6\) \{[^}]*?passwordError[^}]*?\}\s*",
        '',
        new_html
    )
    
    # Remove confirm password mismatch check
    new_html = re.sub(
        r"if \(!window\._isReturningUser && password !== confirmPassword\) \{[^}]*?confirmError[^}]*?\}\s*",
        '',
        new_html
    )
    
    # Remove "passwordError"/"confirmError" reset/visible lines (no-op safety)
    new_html = re.sub(
        r"document\.getElementById\('passwordError'\)\.classList\.(?:remove|add)\('visible'\);\s*",
        '',
        new_html
    )
    new_html = re.sub(
        r"document\.getElementById\('confirmError'\)\.classList\.(?:remove|add)\('visible'\);\s*",
        '',
        new_html
    )
    
    # Remove password-strength visibility code that references loginPassword (will fail if elements removed)
    new_html = re.sub(
        r"var pwdGroup = document\.getElementById\('loginPassword'\)\.closest\('\.input-group'\);[^;]*;\s*"
        r"if \(pwdGroup\) pwdGroup\.style\.display = 'none';\s*"
        r"var confirmGroup = document\.getElementById\('loginConfirmPassword'\)\.closest\('\.input-group'\);[^;]*;\s*"
        r"if \(confirmGroup\) confirmGroup\.style\.display = 'none';\s*",
        '',
        new_html
    )
    # Wrap any remaining references in try/catch (defensive)
    
    # Add idempotency marker
    new_html = new_html.replace('<body', '<!-- PASSWORDS_REMOVED_V2 -->\n<body', 1)
    
    new_lines = new_html.split('\n')
    delta = n_orig - len(new_lines)
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(new_html)
    
    print(f"[patched -{delta} lines] {path}")
    return True


def main():
    patched = 0
    for p in INDEX_FILES:
        if patch_file(p):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
