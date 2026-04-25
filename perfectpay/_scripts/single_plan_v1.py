#!/usr/bin/env python3
"""single_plan_v1.py — SINGLE_PLAN_V1

Reduz o cta-unified.html a UM unico plano de $37 com TODOS os bonus/beneficios
do antigo Complete. Remove completamente o card do Complete.

ESCOPO (8 arquivos):
  perfectpay/ingles/cta-unified.html
  perfectpay/ingles/light/cta-unified.html
  perfectpay/mtz-en/cta-unified.html
  perfectpay/mtz-en/light/cta-unified.html
  perfectpay/espanhol/cta-unified.html
  perfectpay/espanhol/light/cta-unified.html
  perfectpay/mtz-es/cta-unified.html
  perfectpay/mtz-es/light/cta-unified.html

ESTRATEGIA:
  - Mantem 1 card (basico transformado) com:
    * Preco $37, anchor $147 (Save $110, 75% off)
    * Checkout do Basic ja configurado pra $37 no PerfectPay
    * Visual "recommended" (badge BEST DEAL, gradient verde)
    * TODOS os features do Complete: deleted lifetime, voice notes, GPS,
      PDF Notarized, unlimited numbers, priority support, 1:1 call, lawyer ref
    * TODOS os bonus do Complete: Truth Toolkit, Instagram/TikTok/Snapchat Spy,
      GPS Tracker, Encrypted vault, VIP updates, Instant Alerts
    * 60-day money-back guarantee
  - Atualiza titulo da secao ("Get instant access" / "Acceso instantaneo")
  - Atualiza JS:
    * checkoutCodeMap = { basic: <basic_code> }  (sem complete)
    * priceMap = { basic: 37 }
    * selectedTier = 'basic'
    * productValue = 37
    * checkoutCode = basic_code
    * tierMeta com so basic
    * Default 'complete' fallback -> 'basic'
  - Atualiza exit overlay (button "Get Basic" continua valido)

IDEMPOTENTE: usa marker SINGLE_PLAN_V1.
"""

import re
import sys
from pathlib import Path

# Configuracao por funil
FUNNEL_CONFIG = {
    'ingles': {
        'lang': 'en',
        'basic_code': 'PPU38CQ7KHI',
        'complete_code': 'PPU38CQAMBB',
        'tiers_title': 'Get instant access',
        'tiers_sub': 'Everything you need to know — for life. <strong>One payment, lifetime access.</strong>',
        'cta_button': 'Unlock Full Access — $37 (save $110) →',
        'spots_text': '<span class="dot"></span>Limited offer · ends today',
        'currency': '$',
        'price': '37',
        'anchor': '147',
        'save_text': 'Save $110 · 75% off',
        'tier_tag': 'Lifetime · 1 number',
        'perday_text': '<strong>Just $37 once</strong> · Lifetime access',
        'features': [
            ('ok', 'Deleted messages <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', 'Photo & video history <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', 'Hear what they actually said in <strong>private voice notes</strong>'),
            ('ok', 'Real-time push alerts'),
            ('ok', 'GPS history <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', '<strong>PDF Evidence Report — Notarized</strong>'),
            ('ok', 'Priority chat support <span class="dim">(&lt;4h)</span>'),
            ('ok', '1:1 call with case analyst'),
            ('ok', 'Lawyer-referral network access'),
            ('bonus', '🎁', '<strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)'),
            ('bonus', '📷', '<strong>BONUS:</strong> Instagram Spy', '$97 value'),
            ('bonus', '🎵', '<strong>BONUS:</strong> TikTok Spy', '$87 value'),
            ('bonus', '👻', '<strong>BONUS:</strong> Snapchat Spy', '$67 value'),
            ('bonus', '📍', '<strong>BONUS:</strong> Real-Time GPS Tracker', '$67 value'),
            ('bonus', '🔐', '<strong>BONUS:</strong> Encrypted evidence vault'),
            ('bonus', '🏆', '<strong>BONUS:</strong> VIP lifetime updates'),
            ('bonus', '🔔', '<strong>BONUS:</strong> Instant Alerts', '$47 value'),
            ('neutral', '<strong>60-day "Find proof or 100% refund" guarantee</strong>'),
        ],
        'badge': '★ BEST DEAL · 75% OFF',
        'stamp': 'Best value',
        'tagline': 'Everything you need — for life.',
        'warranty_days': 60,
    },
    'espanhol': {
        'lang': 'es',
        'basic_code': 'PPU38CQ82HJ',
        'complete_code': 'PPU38CQAMBD',
        'tiers_title': 'Acceso instantáneo',
        'tiers_sub': 'Todo lo que necesitas saber — para siempre. <strong>Un pago, acceso de por vida.</strong>',
        'cta_button': 'Desbloquear Acceso Total — $37 (ahorra $110) →',
        'spots_text': '<span class="dot"></span>Oferta limitada · termina hoy',
        'currency': '$',
        'price': '37',
        'anchor': '147',
        'save_text': 'Ahorra $110 · 75% de descuento',
        'tier_tag': 'De por vida · 1 número',
        'perday_text': '<strong>Solo $37 una vez</strong> · Acceso de por vida',
        'features': [
            ('ok', 'Mensajes eliminados <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', 'Historial de fotos y videos <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', 'Escucha lo que realmente dijeron en <strong>notas de voz privadas</strong>'),
            ('ok', 'Alertas push en tiempo real'),
            ('ok', 'Historial GPS <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', '<strong>Informe de Evidencia PDF — Certificado</strong>'),
            ('ok', 'Soporte prioritario por chat <span class="dim">(&lt;4h)</span>'),
            ('ok', 'Llamada 1:1 con analista de caso'),
            ('ok', 'Acceso a red de referidos legales'),
            ('bonus', '🎁', '<strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)'),
            ('bonus', '📷', '<strong>BONO:</strong> Instagram Spy', 'valor $97'),
            ('bonus', '🎵', '<strong>BONO:</strong> TikTok Spy', 'valor $87'),
            ('bonus', '👻', '<strong>BONO:</strong> Snapchat Spy', 'valor $67'),
            ('bonus', '📍', '<strong>BONO:</strong> Rastreador GPS en Tiempo Real', 'valor $67'),
            ('bonus', '🔐', '<strong>BONO:</strong> Bóveda de evidencia encriptada'),
            ('bonus', '🏆', '<strong>BONO:</strong> Actualizaciones VIP de por vida'),
            ('bonus', '🔔', '<strong>BONO:</strong> Alertas Instantáneas', 'valor $47'),
            ('neutral', '<strong>Garantía de 60 días "Encuentra pruebas o 100% reembolso"</strong>'),
        ],
        'badge': '★ MEJOR OFERTA · 75% DESC',
        'stamp': 'Mejor valor',
        'tagline': 'Todo lo que necesitas — para siempre.',
        'warranty_days': 60,
    },
    'mtz-en': {
        'lang': 'en',
        'basic_code': 'DXY377517',
        'complete_code': 'DYW377745',
        'tiers_title': 'Get instant access',
        'tiers_sub': 'Everything you need to know — for life. <strong>One payment, lifetime access.</strong>',
        'cta_button': 'Unlock Full Access — $37 (save $110) →',
        'spots_text': '<span class="dot"></span>Limited offer · ends today',
        'currency': '$',
        'price': '37',
        'anchor': '147',
        'save_text': 'Save $110 · 75% off',
        'tier_tag': 'Lifetime · 1 number',
        'perday_text': '<strong>Just $37 once</strong> · Lifetime access',
        'features': [
            ('ok', 'Deleted messages <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', 'Photo & video history <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', 'Hear what they actually said in <strong>private voice notes</strong>'),
            ('ok', 'Real-time push alerts'),
            ('ok', 'GPS history <span class="dim">(<strong>Lifetime</strong>)</span>'),
            ('ok', '<strong>PDF Evidence Report — Notarized</strong>'),
            ('ok', 'Priority chat support <span class="dim">(&lt;4h)</span>'),
            ('ok', '1:1 call with case analyst'),
            ('ok', 'Lawyer-referral network access'),
            ('bonus', '🎁', '<strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)'),
            ('bonus', '📷', '<strong>BONUS:</strong> Instagram Spy', '$97 value'),
            ('bonus', '🎵', '<strong>BONUS:</strong> TikTok Spy', '$87 value'),
            ('bonus', '👻', '<strong>BONUS:</strong> Snapchat Spy', '$67 value'),
            ('bonus', '📍', '<strong>BONUS:</strong> Real-Time GPS Tracker', '$67 value'),
            ('bonus', '🔐', '<strong>BONUS:</strong> Encrypted evidence vault'),
            ('bonus', '🏆', '<strong>BONUS:</strong> VIP lifetime updates'),
            ('bonus', '🔔', '<strong>BONUS:</strong> Instant Alerts', '$47 value'),
            ('neutral', '<strong>60-day "Find proof or 100% refund" guarantee</strong>'),
        ],
        'badge': '★ BEST DEAL · 75% OFF',
        'stamp': 'Best value',
        'tagline': 'Everything you need — for life.',
        'warranty_days': 60,
    },
    'mtz-es': {
        'lang': 'es',
        'basic_code': 'DGU377523',
        'complete_code': 'DJC377747',
        'tiers_title': 'Acceso instantáneo',
        'tiers_sub': 'Todo lo que necesitas saber — para siempre. <strong>Un pago, acceso de por vida.</strong>',
        'cta_button': 'Desbloquear Acceso Total — $37 (ahorra $110) →',
        'spots_text': '<span class="dot"></span>Oferta limitada · termina hoy',
        'currency': '$',
        'price': '37',
        'anchor': '147',
        'save_text': 'Ahorra $110 · 75% de descuento',
        'tier_tag': 'De por vida · 1 número',
        'perday_text': '<strong>Solo $37 una vez</strong> · Acceso de por vida',
        'features': [
            ('ok', 'Mensajes eliminados <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', 'Historial de fotos y videos <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', 'Escucha lo que realmente dijeron en <strong>notas de voz privadas</strong>'),
            ('ok', 'Alertas push en tiempo real'),
            ('ok', 'Historial GPS <span class="dim">(<strong>De por vida</strong>)</span>'),
            ('ok', '<strong>Informe de Evidencia PDF — Certificado</strong>'),
            ('ok', 'Soporte prioritario por chat <span class="dim">(&lt;4h)</span>'),
            ('ok', 'Llamada 1:1 con analista de caso'),
            ('ok', 'Acceso a red de referidos legales'),
            ('bonus', '🎁', '<strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)'),
            ('bonus', '📷', '<strong>BONO:</strong> Instagram Spy', 'valor $97'),
            ('bonus', '🎵', '<strong>BONO:</strong> TikTok Spy', 'valor $87'),
            ('bonus', '👻', '<strong>BONO:</strong> Snapchat Spy', 'valor $67'),
            ('bonus', '📍', '<strong>BONO:</strong> Rastreador GPS en Tiempo Real', 'valor $67'),
            ('bonus', '🔐', '<strong>BONO:</strong> Bóveda de evidencia encriptada'),
            ('bonus', '🏆', '<strong>BONO:</strong> Actualizaciones VIP de por vida'),
            ('bonus', '🔔', '<strong>BONO:</strong> Alertas Instantáneas', 'valor $47'),
            ('neutral', '<strong>Garantía de 60 días "Encuentra pruebas o 100% reembolso"</strong>'),
        ],
        'badge': '★ MEJOR OFERTA · 75% DESC',
        'stamp': 'Mejor valor',
        'tagline': 'Todo lo que necesitas — para siempre.',
        'warranty_days': 60,
    },
}


def render_features_html(features):
    out = []
    for f in features:
        kind = f[0]
        if kind == 'ok':
            text = f[1]
            out.append(f'                        <li><span class="ico ico-ok">✅</span><span>{text}</span></li>')
        elif kind == 'neutral':
            text = f[1]
            out.append(f'                        <li><span class="ico ico-neutral">🛡️</span><span>{text}</span></li>')
        elif kind == 'bonus':
            icon = f[1]
            text = f[2]
            value_tag = ''
            if len(f) >= 4:
                value_tag = f' <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">({f[3]})</span>'
            out.append(f'                        <li class="bonus"><span class="ico">{icon}</span><span>{text}{value_tag}</span></li>')
    return '\n'.join(out)


def build_single_card(cfg):
    features_html = render_features_html(cfg['features'])
    return f"""                <!-- SINGLE_PLAN_V1: single $37 card with all Complete bonuses -->
                <div class="tier-card recommended selected" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0" style="max-width:480px;margin:0 auto;">
                    <div class="tier-badge">{cfg['badge']}</div>
                    <span class="tier-stamp popular">{cfg['stamp']}</span>
                    <div class="tier-icon-wrap">⚡</div>
                    <h3 class="tier-name">VIP Access</h3>
                    <p class="tier-tagline">{cfg['tagline']}</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">{cfg['currency']}{cfg['anchor']}</span>
                        <div class="tier-price"><span class="tier-currency">{cfg['currency']}</span>{cfg['price']}</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">{cfg['save_text']}</span></div>
                    <div class="tier-tag">{cfg['tier_tag']}</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;">{cfg['perday_text']}</p>
                    <ul class="tier-features">
{features_html}
                    </ul>
                    <p class="tier-spots">{cfg['spots_text']}</p>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">{cfg['cta_button']}</button>
                </div>"""


# Match the entire <div class="tier-grid" data-tier-grid>...</div> closing the grid
TIER_GRID_RE = re.compile(
    r'(<div class="tier-grid" data-tier-grid>)([\s\S]*?)(\n\s*</div>\s*\n\s*<div class="payment-methods")',
    re.MULTILINE,
)

# Match the <h2 class="tiers-title"> + sub + tier-trust-bar block
TITLE_BLOCK_RE = re.compile(
    r'<h2 class="tiers-title">[^<]*</h2>\s*\n\s*<p class="tiers-sub">[\s\S]*?</p>\s*\n\s*\n?\s*<div class="tier-trust-bar">[\s\S]*?</div>\s*\n',
    re.MULTILINE,
)

# JS configuration patterns
CHECKOUT_MAP_RE = re.compile(
    r"window\.checkoutCodeMap = \{ basic: '([^']+)', complete: '([^']+)' \};"
)
PRICE_MAP_RE = re.compile(r"window\.priceMap = \{ basic: 37, complete: 97 \};")
SELECTED_TIER_RE = re.compile(r"window\.selectedTier = 'complete';")
PRODUCT_VALUE_RE = re.compile(r"window\.productValue = 97;")
CHECKOUT_DEFAULT_RE = re.compile(r"window\.checkoutCode = window\.checkoutCodeMap\.complete;")
TIER_META_RE = re.compile(
    r"window\.tierMeta = \{[\s\S]*?complete: \{[^}]*\}\s*\};",
    re.MULTILINE,
)
SYNCFLOATING_DEFAULT_RE = re.compile(
    r"document\.addEventListener\('DOMContentLoaded', function\(\) \{ try \{ syncFloatingCta\(window\.selectedTier \|\| 'complete'\); \} catch\(e\)\{\} \}\);"
)
TOP_CHECKOUT_RE = re.compile(r"window\.checkoutCode = '(PPU38CQAMBB|PPU38CQAMBD|DYW377745|DJC377747)';")
TOP_PRODUCT_VALUE_RE = re.compile(r"window\.productValue = 97;")
FALLBACK_CODE_RE = re.compile(
    r"window\.checkoutCode \|\| '(PPU38CQAMBB|PPU38CQAMBD|DYW377745|DJC377747)'"
)
FALLBACK_VALUE_RE = re.compile(r"window\.productValue \|\| 97")


def patch_cta(path: Path, cfg: dict) -> str:
    text = path.read_text(encoding='utf-8')

    if 'SINGLE_PLAN_V1' in text:
        return "skip (already patched)"
    if 'data-tier="complete"' not in text:
        return "skip (no complete tier — wrong file)"

    changes = []

    # 1) Replace title + tier-trust-bar block
    new_title = (
        f'<h2 class="tiers-title">{cfg["tiers_title"]}</h2>\n'
        f'            <p class="tiers-sub">{cfg["tiers_sub"]}</p>\n\n'
    )
    new, n = TITLE_BLOCK_RE.subn(new_title + '            ', text, count=1)
    if n:
        text = new
        changes.append('title_replaced')

    # 2) Replace tier-grid contents with single card
    new_card = build_single_card(cfg)
    def grid_repl(m):
        return f'{m.group(1)}\n{new_card}\n            {m.group(3).lstrip()}'
    new, n = TIER_GRID_RE.subn(grid_repl, text, count=1)
    if n:
        text = new
        changes.append('grid_replaced')

    # 3) Update JS - top of file checkoutCode
    new, n = TOP_CHECKOUT_RE.subn(f"window.checkoutCode = '{cfg['basic_code']}';", text, count=1)
    if n:
        text = new
        changes.append('top_checkout')

    new, n = TOP_PRODUCT_VALUE_RE.subn("window.productValue = 37;", text)
    if n:
        text = new
        changes.append(f'top_value*{n}')

    # 4) Update checkoutCodeMap (drop complete)
    new, n = CHECKOUT_MAP_RE.subn(
        f"window.checkoutCodeMap = {{ basic: '{cfg['basic_code']}' }};", text, count=1
    )
    if n:
        text = new
        changes.append('checkoutMap_singled')

    new, n = PRICE_MAP_RE.subn("window.priceMap = { basic: 37 };", text, count=1)
    if n:
        text = new
        changes.append('priceMap_singled')

    new, n = SELECTED_TIER_RE.subn("window.selectedTier = 'basic';", text, count=1)
    if n:
        text = new
        changes.append('selectedTier_basic')

    new, n = CHECKOUT_DEFAULT_RE.subn(
        "window.checkoutCode = window.checkoutCodeMap.basic;", text, count=1
    )
    if n:
        text = new
        changes.append('checkout_default_basic')

    # 5) Replace tierMeta with single basic entry
    new_meta = (
        "window.tierMeta = {\n"
        f"            basic: {{ label: 'VIP Access', anchor: {cfg['anchor']}, price: 37, warranty: {cfg['warranty_days']}, color: '#22c55e', grad: 'linear-gradient(135deg,#22c55e,#16a34a)' }}\n"
        "        };"
    )
    new, n = TIER_META_RE.subn(new_meta, text, count=1)
    if n:
        text = new
        changes.append('tierMeta_singled')

    # 6) Update DOMContentLoaded fallback
    new, n = SYNCFLOATING_DEFAULT_RE.subn(
        "document.addEventListener('DOMContentLoaded', function() { try { syncFloatingCta(window.selectedTier || 'basic'); } catch(e){} });",
        text,
        count=1,
    )
    if n:
        text = new
        changes.append('syncFloating_basic')

    # 7) Update fallback codes/values
    new, n = FALLBACK_CODE_RE.subn(f"window.checkoutCode || '{cfg['basic_code']}'", text)
    if n:
        text = new
        changes.append(f'fallback_code*{n}')

    new, n = FALLBACK_VALUE_RE.subn("window.productValue || 37", text)
    if n:
        text = new
        changes.append(f'fallback_value*{n}')

    # 8) Insert SINGLE_PLAN_V1 marker at top
    if not text.startswith('<!-- SINGLE_PLAN_V1 -->'):
        text = '<!-- SINGLE_PLAN_V1 -->\n' + text
        changes.append('marker_added')

    if not changes:
        return "skip (no changes applied)"

    path.write_text(text, encoding='utf-8')
    return f"patched [{', '.join(changes)}]"


def main(base: Path):
    print(f"\n=== SINGLE_PLAN_V1 in {base} ===\n")

    targets = [
        ('ingles/cta-unified.html', 'ingles'),
        ('ingles/light/cta-unified.html', 'ingles'),
        ('mtz-en/cta-unified.html', 'mtz-en'),
        ('mtz-en/light/cta-unified.html', 'mtz-en'),
        ('espanhol/cta-unified.html', 'espanhol'),
        ('espanhol/light/cta-unified.html', 'espanhol'),
        ('mtz-es/cta-unified.html', 'mtz-es'),
        ('mtz-es/light/cta-unified.html', 'mtz-es'),
    ]

    counts = {'patched': 0, 'skip': 0, 'missing': 0}
    for rel, key in targets:
        p = base / rel
        if not p.exists():
            print(f"  X {rel}: file missing")
            counts['missing'] += 1
            continue
        cfg = FUNNEL_CONFIG[key]
        result = patch_cta(p, cfg)
        marker = "OK" if result.startswith("patched") else " ."
        print(f"  [{marker}] {rel}: {result}")
        if result.startswith("patched"):
            counts['patched'] += 1
        else:
            counts['skip'] += 1
    print(f"\nSummary: {counts['patched']} patched / {counts['skip']} skipped / {counts['missing']} missing\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: single_plan_v1.py <perfectpay_base_dir>")
        sys.exit(1)
    main(Path(sys.argv[1]).resolve())
