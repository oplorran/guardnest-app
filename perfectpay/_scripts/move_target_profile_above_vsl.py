#!/usr/bin/env python3
"""
MOVE_TARGET_PROFILE_V1

Move o bloco bf-target-profile (foto + número + localização + connection active)
para ACIMA da urgência e VSL, não embaixo.

Estrutura atual:
  - vsl-urgent
  - vslContainer
  - vsl-social-strip
  - vsl-teaser
  - bf-target-profile  <-- está aqui
  - bf-form
  - ...

Nova estrutura:
  - bf-target-profile  <-- move pra cá (acima de tudo)
  - vsl-urgent
  - vslContainer
  - vsl-social-strip
  - vsl-teaser
  - bf-form
  - ...
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Regex pra encontrar o bloco bf-target-profile completo
TARGET_PROFILE_PATTERN = re.compile(
    r'(\s*<div class="bf-target-profile" id="bfTargetProfile".*?</div>\s*</div>\s*</div>\s*)\n',
    re.DOTALL
)

# Onde inserir: antes do comentário VSL_RETENTION_V1 ou do vsl-urgent-head
VSL_URGENT_PATTERN = re.compile(
    r'(<!-- VSL_RETENTION_V1 -->\s*<div class="vsl-urgent-head">)',
    re.DOTALL
)


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip missing] {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    # Já movido?
    if 'MOVE_TARGET_PROFILE_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    # Encontra o bloco bf-target-profile
    match = TARGET_PROFILE_PATTERN.search(html)
    if not match:
        print(f"[skip no bf-target-profile] {path}")
        return False
    
    target_block = match.group(1).strip()
    
    # Remove o bloco do lugar atual
    html_without_block = TARGET_PROFILE_PATTERN.sub('\n', html, count=1)
    
    # Encontra onde inserir (antes do vsl-urgent)
    urgent_match = VSL_URGENT_PATTERN.search(html_without_block)
    if not urgent_match:
        print(f"[skip no vsl-urgent] {path}")
        return False
    
    # Insere o bloco antes do vsl-urgent com marcador
    insert_pos = urgent_match.start()
    new_block = f'                    <!-- MOVE_TARGET_PROFILE_V1 -->\n                    {target_block}\n\n                    '
    
    html_new = html_without_block[:insert_pos] + new_block + html_without_block[insert_pos:]
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html_new)
    
    print(f"[moved] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'phone.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'phone.html'))
    
    moved = 0
    for tp in targets:
        if patch_file(tp):
            moved += 1
    
    print(f"\nDone. {moved} files updated.")


if __name__ == '__main__':
    main()
