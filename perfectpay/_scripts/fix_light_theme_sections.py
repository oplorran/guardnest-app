#!/usr/bin/env python3
"""
FIX_LIGHT_THEME_V1

Os blocos OBJECTION_BREAKERS_V1 e COMPETITOR_ATTACK_V1 estão com tema escuro
como padrão e dependem de body.theme-light pra ficar claros. Mas nos funis
/light/ o body não tem essa classe.

Solução: Inverter - fazer o tema claro ser o padrão e remover a dependência
de body.theme-light.
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# CSS antigo (escuro) que será substituído por claro
OLD_OBJECTION_CSS = '''/* OBJECTION_BREAKERS_V1 + CONTRAST_FIX_V1 */
.objection-breakers {
    margin: 12px 8px 24px;
    padding: 20px 14px 18px;
    background: #111827;
    border: 1px solid rgba(34,197,94,0.40);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ob-title {
    text-align: center;
    color: #ffffff;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    letter-spacing: 0.1px;
    line-height: 1.25;
}
.ob-sub {
    text-align: center;
    color: #cbd5e1;
    font-size: 13px;
    margin: 0 0 14px;
    line-height: 1.4;
}
.ob-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
}
.ob-card {
    background: #1f2937;
    border: 1px solid rgba(34,197,94,0.25);
    border-radius: 11px;
    padding: 12px 10px 14px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-height: 100px;
}
.ob-icon {
    font-size: 24px;
    line-height: 1;
    margin-bottom: 4px;
}
.ob-headline {
    color: #4ade80;
    font-size: 13.5px;
    font-weight: 800;
    line-height: 1.2;
    margin: 0;
}
.ob-text {
    color: #e5e7eb;
    font-size: 12px;
    line-height: 1.4;
    margin: 0;
}
body.theme-light .objection-breakers {
    background: #ffffff;
    border-color: rgba(34,197,94,0.50);
    box-shadow: 0 4px 16px rgba(0,0,0,0.06);
}
body.theme-light .ob-title { color: #111827; }
body.theme-light .ob-sub { color: #4b5563; }
body.theme-light .ob-card {
    background: #f0fdf4;
    border-color: rgba(34,197,94,0.30);
}
body.theme-light .ob-headline { color: #15803d; }
body.theme-light .ob-text { color: #1f2937; }
@media (min-width: 600px) {
    .ob-grid { grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .ob-card { min-height: 120px; }
}'''

NEW_OBJECTION_CSS = '''/* OBJECTION_BREAKERS_V1 + FIX_LIGHT_THEME_V1 */
.objection-breakers {
    margin: 12px 8px 24px;
    padding: 20px 14px 18px;
    background: linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%);
    border: 1px solid rgba(34,197,94,0.35);
    border-radius: 14px;
    box-shadow: 0 2px 12px rgba(34,197,94,0.08);
}
.ob-title {
    text-align: center;
    color: #111827;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    letter-spacing: 0.1px;
    line-height: 1.25;
}
.ob-sub {
    text-align: center;
    color: #4b5563;
    font-size: 13px;
    margin: 0 0 14px;
    line-height: 1.4;
}
.ob-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
}
.ob-card {
    background: #ffffff;
    border: 1px solid rgba(34,197,94,0.25);
    border-radius: 11px;
    padding: 12px 10px 14px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-height: 100px;
    box-shadow: 0 1px 4px rgba(0,0,0,0.04);
}
.ob-icon {
    font-size: 24px;
    line-height: 1;
    margin-bottom: 4px;
}
.ob-headline {
    color: #15803d;
    font-size: 13.5px;
    font-weight: 800;
    line-height: 1.2;
    margin: 0;
}
.ob-text {
    color: #374151;
    font-size: 12px;
    line-height: 1.4;
    margin: 0;
}
@media (min-width: 600px) {
    .ob-grid { grid-template-columns: repeat(4, 1fr); gap: 12px; }
    .ob-card { min-height: 120px; }
}'''

OLD_COMPETITOR_CSS = '''/* COMPETITOR_ATTACK_V1 + CONTRAST_FIX_V1 */
.comp-attack {
    margin: 0 8px 22px;
    padding: 20px 14px 16px;
    background: #111827;
    border: 1px solid rgba(239,68,68,0.35);
    border-radius: 14px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.25);
}
.ca-title {
    text-align: center;
    color: #ffffff;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    line-height: 1.25;
}
.ca-sub {
    text-align: center;
    color: #cbd5e1;'''

NEW_COMPETITOR_CSS = '''/* COMPETITOR_ATTACK_V1 + FIX_LIGHT_THEME_V1 */
.comp-attack {
    margin: 0 8px 22px;
    padding: 20px 14px 16px;
    background: #ffffff;
    border: 1px solid #e5e7eb;
    border-radius: 14px;
    box-shadow: 0 2px 12px rgba(0,0,0,0.06);
}
.ca-title {
    text-align: center;
    color: #111827;
    font-size: 17px;
    font-weight: 800;
    margin: 0 0 6px;
    line-height: 1.25;
}
.ca-sub {
    text-align: center;
    color: #6b7280;'''

# Também ajustar a tabela
OLD_TABLE_COLORS = '''.ca-table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    border-radius: 10px;
    background: #1f2937;
    border: 1px solid rgba(255,255,255,0.08);
}
.ca-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    color: #e5e7eb;
    min-width: 420px;
}'''

NEW_TABLE_COLORS = '''.ca-table-wrap {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    border-radius: 10px;
    background: #ffffff;
    border: 1px solid #e5e7eb;
}
.ca-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    color: #1f2937;
    min-width: 420px;
}'''

OLD_TABLE_HEADER = '''.ca-table thead th {
    padding: 10px 8px;
    text-align: center;
    font-weight: 700;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #9ca3af;
    background: rgba(255,255,255,0.04);
}'''

NEW_TABLE_HEADER = '''.ca-table thead th {
    padding: 10px 8px;
    text-align: center;
    font-weight: 700;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #6b7280;
    background: #f9fafb;
}'''

OLD_TABLE_CELLS = '''.ca-table td.cell-us {
    text-align: center;
    font-weight: 700;
    color: #4ade80;
    background: rgba(34,197,94,0.08);
}
.ca-table td.cell-them {
    text-align: center;
    font-weight: 600;
    color: #f87171;
    background: rgba(239,68,68,0.06);
}'''

NEW_TABLE_CELLS = '''.ca-table td.cell-us {
    text-align: center;
    font-weight: 700;
    color: #15803d;
    background: #f0fdf4;
}
.ca-table td.cell-them {
    text-align: center;
    font-weight: 600;
    color: #dc2626;
    background: #fef2f2;
}'''

# Remover os overrides body.theme-light que agora são desnecessários
LIGHT_OVERRIDES_TO_REMOVE = [
    '''body.theme-light .comp-attack {
    background: #ffffff;
    border-color: #e5e7eb;
    box-shadow: 0 2px 12px rgba(0,0,0,0.06);
}
body.theme-light .ca-title { color: #111827; }
body.theme-light .ca-sub { color: #6b7280; }
body.theme-light .ca-table-wrap { background: #ffffff; border-color: #e5e7eb; }
body.theme-light .ca-table { color: #1f2937; }
body.theme-light .ca-table thead th { color: #4b5563; background: #f3f4f6; }
body.theme-light .ca-table thead th.col-us { color: #ffffff; background: #16a34a; }
body.theme-light .ca-table thead th.col-them { color: #ffffff; background: #dc2626; }
body.theme-light .ca-table td.cell-us { color: #15803d; background: #f0fdf4; }
body.theme-light .ca-table td.cell-them { color: #b91c1c; background: #fef2f2; }''',
]


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip missing] {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'FIX_LIGHT_THEME_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    changed = False
    
    # Replace objection breakers CSS
    if OLD_OBJECTION_CSS in html:
        html = html.replace(OLD_OBJECTION_CSS, NEW_OBJECTION_CSS)
        changed = True
    
    # Replace competitor attack CSS
    if OLD_COMPETITOR_CSS in html:
        html = html.replace(OLD_COMPETITOR_CSS, NEW_COMPETITOR_CSS)
        changed = True
    
    # Replace table colors
    if OLD_TABLE_COLORS in html:
        html = html.replace(OLD_TABLE_COLORS, NEW_TABLE_COLORS)
        changed = True
    
    if OLD_TABLE_HEADER in html:
        html = html.replace(OLD_TABLE_HEADER, NEW_TABLE_HEADER)
        changed = True
    
    if OLD_TABLE_CELLS in html:
        html = html.replace(OLD_TABLE_CELLS, NEW_TABLE_CELLS)
        changed = True
    
    # Remove unnecessary light overrides
    for override in LIGHT_OVERRIDES_TO_REMOVE:
        if override in html:
            html = html.replace(override, '/* light overrides removed - now default */')
            changed = True
    
    if not changed:
        print(f"[skip no changes] {path}")
        return False
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[fixed] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'cta-unified.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'cta-unified.html'))
    
    fixed = 0
    for tp in targets:
        if patch_file(tp):
            fixed += 1
    
    print(f"\nDone. {fixed} files updated.")


if __name__ == '__main__':
    main()
