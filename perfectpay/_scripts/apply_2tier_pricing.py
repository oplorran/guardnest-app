#!/usr/bin/env python3
"""Apply 2-tier pricing: Basic $27 + Complete $97"""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Checkout codes per funnel
FUNNEL_CONFIG = {
    'mtz-en': {
        'lang': 'en',
        'basic_code': 'DXY377517',
        'complete_code': 'DYW377745',
        'platform': 'monetizze',
    },
    'mtz-en/light': {
        'lang': 'en',
        'basic_code': 'DXY377517',
        'complete_code': 'DYW377745',
        'platform': 'monetizze',
    },
    'mtz-es': {
        'lang': 'es',
        'basic_code': 'DGU377523',
        'complete_code': 'DJC377747',
        'platform': 'monetizze',
    },
    'mtz-es/light': {
        'lang': 'es',
        'basic_code': 'DGU377523',
        'complete_code': 'DJC377747',
        'platform': 'monetizze',
    },
    'ingles': {
        'lang': 'en',
        'basic_code': 'PPU38CQ7KHI',
        'complete_code': 'PPU38CQAMBB',
        'platform': 'perfectpay',
    },
    'ingles/light': {
        'lang': 'en',
        'basic_code': 'PPU38CQ7KHI',
        'complete_code': 'PPU38CQAMBB',
        'platform': 'perfectpay',
    },
    'espanhol': {
        'lang': 'es',
        'basic_code': 'PPU38CQ82HJ',
        'complete_code': 'PPU38CQAMBD',
        'platform': 'perfectpay',
    },
    'espanhol/light': {
        'lang': 'es',
        'basic_code': 'PPU38CQ82HJ',
        'complete_code': 'PPU38CQAMBD',
        'platform': 'perfectpay',
    },
}

# HTML for the 2-tier pricing cards
PRICING_HTML_EN = '''
            <div class="tier-grid" data-tier-grid style="display:grid;grid-template-columns:1fr 1fr;gap:16px;max-width:800px;margin:0 auto;">
                <!-- BASIC PLAN $27 -->
                <div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <div class="tier-icon-wrap">📱</div>
                    <h3 class="tier-name">Essentials</h3>
                    <p class="tier-tagline">Quick answers, basic access</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$67</span>
                        <div class="tier-price"><span class="tier-currency">$</span>27</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Save $40 · 60% off</span></div>
                    <div class="tier-tag">30 days · 1 number</div>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Real-time conversations</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Deleted messages <span class="dim">(<strong>30 days</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Real-time alerts</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Email support</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>7-day guarantee</strong></span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Get Essentials — $27 →</button>
                </div>

                <!-- COMPLETE PLAN $97 -->
                <div class="tier-card recommended selected" data-tier="complete" onclick="selectTier('complete')" role="button" tabindex="0">
                    <div class="tier-badge">★ MOST POPULAR · 75% OFF</div>
                    <span class="tier-stamp popular">Best value</span>
                    <div class="tier-icon-wrap">⚡</div>
                    <h3 class="tier-name">Complete</h3>
                    <p class="tier-tagline">Everything you need — for life</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$397</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Save $300 · 75% off</span></div>
                    <div class="tier-tag">Lifetime · 1 number</div>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Real-time conversations</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Deleted messages <span class="dim">(<strong>LIFETIME</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Photo & video history <span class="dim">(<strong>LIFETIME</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Voice notes access</span></li>
                        <li><span class="ico ico-ok">✅</span><span>GPS history <span class="dim">(<strong>LIFETIME</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Real-time alerts</span></li>
                        <li><span class="ico ico-ok">✅</span><span>PDF Evidence Report (Notarized)</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Priority support <span class="dim">(&lt;4h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>1:1 call with case analyst</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Lawyer-referral network</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Instagram Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($97)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> TikTok Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($87)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Snapchat Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($67)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> GPS Tracker <span style="color:#22c55e;font-weight:700;font-size:11px;">($67)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Encrypted vault</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> VIP lifetime updates</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Instant Alerts <span style="color:#22c55e;font-weight:700;font-size:11px;">($47)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Truth Toolkit</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>60-day "Find proof or refund" guarantee</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Limited offer · ends today</p>
                    <button class="tier-cta" onclick="purchaseTier('complete', event)">Get Complete Access — $97 →</button>
                </div>
            </div>
'''

PRICING_HTML_ES = '''
            <div class="tier-grid" data-tier-grid style="display:grid;grid-template-columns:1fr 1fr;gap:16px;max-width:800px;margin:0 auto;">
                <!-- BASIC PLAN $27 -->
                <div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <div class="tier-icon-wrap">📱</div>
                    <h3 class="tier-name">Esencial</h3>
                    <p class="tier-tagline">Respuestas rápidas, acceso básico</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$67</span>
                        <div class="tier-price"><span class="tier-currency">$</span>27</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Ahorra $40 · 60% off</span></div>
                    <div class="tier-tag">30 días · 1 número</div>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Conversaciones en tiempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Mensajes eliminados <span class="dim">(<strong>30 días</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Alertas en tiempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Soporte por email</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>Garantía de 7 días</strong></span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Obtener Esencial — $27 →</button>
                </div>

                <!-- COMPLETE PLAN $97 -->
                <div class="tier-card recommended selected" data-tier="complete" onclick="selectTier('complete')" role="button" tabindex="0">
                    <div class="tier-badge">★ MÁS POPULAR · 75% OFF</div>
                    <span class="tier-stamp popular">Mejor valor</span>
                    <div class="tier-icon-wrap">⚡</div>
                    <h3 class="tier-name">Completo</h3>
                    <p class="tier-tagline">Todo lo que necesitas — de por vida</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$397</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Ahorra $300 · 75% off</span></div>
                    <div class="tier-tag">De por vida · 1 número</div>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Conversaciones en tiempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Mensajes eliminados <span class="dim">(<strong>DE POR VIDA</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Historial de fotos y videos <span class="dim">(<strong>DE POR VIDA</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Acceso a notas de voz</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Historial GPS <span class="dim">(<strong>DE POR VIDA</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Alertas en tiempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Reporte PDF de Evidencia (Notarizado)</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Soporte prioritario <span class="dim">(&lt;4h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Llamada 1:1 con analista</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Red de referencia de abogados</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Instagram Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($97)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> TikTok Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($87)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Snapchat Spy <span style="color:#22c55e;font-weight:700;font-size:11px;">($67)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Rastreador GPS <span style="color:#22c55e;font-weight:700;font-size:11px;">($67)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Bóveda encriptada</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Actualizaciones VIP de por vida</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Alertas Instantáneas <span style="color:#22c55e;font-weight:700;font-size:11px;">($47)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Kit de la Verdad</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>Garantía de 60 días "Encuentra pruebas o reembolso"</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Oferta limitada · termina hoy</p>
                    <button class="tier-cta" onclick="purchaseTier('complete', event)">Obtener Acceso Completo — $97 →</button>
                </div>
            </div>
'''

# CSS additions for 2-tier layout
CSS_ADDITIONS = '''
        /* 2-TIER PRICING LAYOUT */
        @media (max-width: 700px) {
            .tier-grid[data-tier-grid] {
                grid-template-columns: 1fr !important;
                gap: 20px !important;
            }
        }
        .tier-card:not(.recommended) .tier-cta {
            background: rgba(255,255,255,0.08);
            border: 1px solid rgba(255,255,255,0.2);
        }
        .tier-card:not(.recommended) .tier-cta:hover {
            background: rgba(255,255,255,0.15);
        }
        .tier-card:not(.recommended) .tier-save {
            background: rgba(255,255,255,0.1);
            color: #9ca3af;
        }
        .tier-card:not(.recommended) .tier-icon-wrap {
            background: rgba(255,255,255,0.08);
            box-shadow: none;
        }
        /* /2-TIER PRICING LAYOUT */
'''


def update_cta_file(filepath, config):
    """Update CTA file with 2-tier pricing."""
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
    
    original = content
    lang = config['lang']
    basic_code = config['basic_code']
    complete_code = config['complete_code']
    
    # 1. Replace the tier-grid HTML
    pricing_html = PRICING_HTML_EN if lang == 'en' else PRICING_HTML_ES
    
    # Find and replace the existing tier-grid
    pattern = r'<div class="tier-grid"[^>]*data-tier-grid[^>]*>.*?</div>\s*</div>\s*</div>'
    if re.search(pattern, content, re.DOTALL):
        # Find the start of tier-grid and replace until we close all the cards
        start_match = re.search(r'<div class="tier-grid"[^>]*data-tier-grid', content)
        if start_match:
            start_idx = start_match.start()
            # Count div opens/closes to find the end
            depth = 0
            idx = start_idx
            in_tag = False
            end_idx = start_idx
            while idx < len(content):
                if content[idx:idx+4] == '<div':
                    depth += 1
                elif content[idx:idx+6] == '</div>':
                    depth -= 1
                    if depth == 0:
                        end_idx = idx + 6
                        break
                idx += 1
            
            content = content[:start_idx] + pricing_html.strip() + content[end_idx:]
    
    # 2. Update checkoutCodeMap to include both tiers
    old_map_pattern = r"window\.checkoutCodeMap = \{ basic: '[^']+' \};"
    new_map = f"window.checkoutCodeMap = {{ basic: '{basic_code}', complete: '{complete_code}' }};"
    content = re.sub(old_map_pattern, new_map, content)
    
    # 3. Update priceMap
    old_price_pattern = r"window\.priceMap = \{ basic: \d+ \};"
    new_price = "window.priceMap = { basic: 27, complete: 97 };"
    content = re.sub(old_price_pattern, new_price, content)
    
    # 4. Update selectedTier default to complete
    content = re.sub(r"window\.selectedTier = 'basic';", "window.selectedTier = 'complete';", content)
    content = re.sub(r"window\.productValue = 37;", "window.productValue = 97;", content)
    
    # 5. Update tierMeta
    old_meta_pattern = r"window\.tierMeta = \{[^}]+basic:[^}]+\};"
    new_meta = """window.tierMeta = {
            basic: { label: 'Essentials', anchor: 67, price: 27, warranty: 7, color: '#9ca3af', grad: 'linear-gradient(135deg,#6b7280,#4b5563)' },
            complete: { label: 'Complete', anchor: 397, price: 97, warranty: 60, color: '#22c55e', grad: 'linear-gradient(135deg,#22c55e,#16a34a)' }
        };"""
    content = re.sub(old_meta_pattern, new_meta, content, flags=re.DOTALL)
    
    # 6. Add CSS if not present
    if '2-TIER PRICING LAYOUT' not in content:
        # Find the end of tier styles and add
        insert_point = content.find('/* === END 3-TIER ===')
        if insert_point > 0:
            content = content[:insert_point] + CSS_ADDITIONS + '\n        ' + content[insert_point:]
    
    # 7. Update floating CTA default price displays
    content = re.sub(r'\$37(?!</span>)', '$97', content)  # Change default display prices
    
    if content != original:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(content)
        return True
    return False


def main():
    print("=" * 60)
    print("APPLYING 2-TIER PRICING: Basic $27 + Complete $97")
    print("=" * 60)
    
    for funnel, config in FUNNEL_CONFIG.items():
        filepath = os.path.join(ROOT, funnel, 'cta-unified.html')
        if os.path.exists(filepath):
            if update_cta_file(filepath, config):
                print(f"✅ {funnel}/cta-unified.html")
            else:
                print(f"⚠️  {funnel}/cta-unified.html - no changes")
        else:
            print(f"❌ {funnel}/cta-unified.html - not found")
    
    print("\n" + "=" * 60)
    print("DONE! Remember to update prices in Monetizze/PerfectPay:")
    print("  - Basic: $37 → $27")
    print("  - Complete: create $97 product")
    print("=" * 60)


if __name__ == '__main__':
    main()
