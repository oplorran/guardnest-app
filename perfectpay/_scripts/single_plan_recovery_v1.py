#!/usr/bin/env python3
"""single_plan_recovery_v1.py
Bring the recovery (cart-abandon) pages in line with the new single
$37 VIP Access plan rolled out across cta-unified.html.

Before: 3 tiers (Basic $47, Complete $97, Forensic $147).
After : 1 tier — Full VIP Access $37 with every Complete bonus included
        and a 60-day money-back guarantee.

Touches EN, ES, mtz-en, mtz-es heavy versions only (light & PT/FR
recovery pages are out of scope for this rollout — PT/FR use the older
multi-tier funnel).

Idempotent: skips files that already use the new section title.
"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LANG_MAP = {
    "ingles": {
        "lang": "en",
        "code": "PPU38CQ7KHI",
        "section_title": "Get instant access",
        "section_sub": "Everything we found, every bonus, one upfront price.",
        "tier_name": "Whats Spy VIP Access",
        "tier_label": "Full VIP Access",
        "tier_tag": "Lifetime · unlimited numbers",
        "save_label": "Save $110 · 75% off",
        "anchor": "147",
        "price": "37",
        "guarantee_days": 60,
        "trust_bar": "<strong>Most chosen by everyone</strong> who wants real answers — every bonus, every feature, one price.",
        "features": [
            "Deleted messages <strong>lifetime</strong> recovery",
            "Photos, videos & audio history (24/7)",
            "<strong>Real-time</strong> push alerts",
            "GPS history <strong>lifetime</strong>",
            "<strong>Voice note</strong> recovery",
            "<strong>Evidence PDF report</strong>",
            "Priority chat support <span style=\"color:var(--dim)\">(&lt;4h)</span>",
            "<strong>Unlimited numbers</strong> tracked",
            "1:1 call with case analyst",
            "Lawyer network access",
        ],
        "bonuses": [
            "🎁 BONUS: Truth Kit (templates &amp; scripts)",
            "📷 BONUS: Instagram Spy ($97 value)",
            "🎬 BONUS: TikTok Spy ($97 value)",
            "👻 BONUS: Snapchat Spy ($97 value)",
            "💬 BONUS: Telegram Spy ($97 value)",
            "📍 BONUS: Lifetime GPS tracker",
            "🔐 BONUS: Encrypted evidence vault",
            "🏆 BONUS: Lifetime VIP updates",
        ],
        "cta_label": "Unlock Full Access — $37 →",
        "sticky_label": "UNLOCK FULL VIP ACCESS — $37 →",
        "guarantee_block": "<strong>60-day unconditional money-back guarantee.</strong> If you're not satisfied, we refund 100%. No questions. No tricks.",
        "live_feed": "people unlocked full access today",
        "trust_pill_pay": "🛡️ Secure payment",
        "footer": (
            "Whats Spy · Secure Intelligence Platform<br>\n"
            "Payment securely processed by PerfectPay.<br>\n"
            "© 2026 Whats Spy. All rights reserved."
        ),
    },
    "espanhol": {
        "lang": "es",
        "code": "PPU38CQ82HJ",
        "section_title": "Acceso instantáneo",
        "section_sub": "Todo lo que encontramos, todos los bonos, un solo pago.",
        "tier_name": "Whats Spy VIP Access",
        "tier_label": "Acceso VIP Completo",
        "tier_tag": "Vitalicio · números ilimitados",
        "save_label": "Ahorras $110 · 75% off",
        "anchor": "147",
        "price": "37",
        "guarantee_days": 60,
        "trust_bar": "<strong>El más elegido</strong> por quienes quieren respuestas reales — todos los bonos, todas las funciones, un solo precio.",
        "features": [
            "Mensajes eliminados <strong>vitalicio</strong>",
            "Historial de fotos, videos y audios (24/7)",
            "<strong>Alertas push</strong> en tiempo real",
            "Historial GPS <strong>vitalicio</strong>",
            "Recuperación de <strong>notas de voz</strong>",
            "<strong>Informe PDF de evidencias</strong>",
            "Soporte prioritario chat <span style=\"color:var(--dim)\">(&lt;4h)</span>",
            "<strong>Números ilimitados</strong> rastreados",
            "Llamada 1:1 con analista del caso",
            "Acceso a red de abogados",
        ],
        "bonuses": [
            "🎁 BONO: Kit de la Verdad (plantillas y guiones)",
            "📷 BONO: Instagram Spy (valor $97)",
            "🎬 BONO: TikTok Spy (valor $97)",
            "👻 BONO: Snapchat Spy (valor $97)",
            "💬 BONO: Telegram Spy (valor $97)",
            "📍 BONO: Rastreador GPS vitalicio",
            "🔐 BONO: Bóveda cifrada de evidencias",
            "🏆 BONO: Actualizaciones VIP de por vida",
        ],
        "cta_label": "Acceso Total — $37 →",
        "sticky_label": "DESBLOQUEAR ACCESO TOTAL — $37 →",
        "guarantee_block": "<strong>Garantía de devolución incondicional de 60 días.</strong> Si no estás satisfecho, te devolvemos el 100%. Sin preguntas. Sin trampas.",
        "live_feed": "personas desbloquearon acceso completo hoy",
        "trust_pill_pay": "🛡️ Pago seguro",
        "footer": (
            "Whats Spy · Plataforma de Inteligencia Segura<br>\n"
            "Pago procesado de forma segura por PerfectPay.<br>\n"
            "© 2026 Whats Spy. Todos los derechos reservados."
        ),
    },
    "mtz-en": {
        "lang": "en",
        "code": "DXY377517",
        "section_title": "Get instant access",
        "section_sub": "Everything we found, every bonus, one upfront price.",
        "tier_name": "Whats Spy VIP Access",
        "tier_label": "Full VIP Access",
        "tier_tag": "Lifetime · unlimited numbers",
        "save_label": "Save $110 · 75% off",
        "anchor": "147",
        "price": "37",
        "guarantee_days": 60,
        "trust_bar": "<strong>Most chosen by everyone</strong> who wants real answers — every bonus, every feature, one price.",
        "features": [
            "Deleted messages <strong>lifetime</strong> recovery",
            "Photos, videos & audio history (24/7)",
            "<strong>Real-time</strong> push alerts",
            "GPS history <strong>lifetime</strong>",
            "<strong>Voice note</strong> recovery",
            "<strong>Evidence PDF report</strong>",
            "Priority chat support <span style=\"color:var(--dim)\">(&lt;4h)</span>",
            "<strong>Unlimited numbers</strong> tracked",
            "1:1 call with case analyst",
            "Lawyer network access",
        ],
        "bonuses": [
            "🎁 BONUS: Truth Kit (templates &amp; scripts)",
            "📷 BONUS: Instagram Spy ($97 value)",
            "🎬 BONUS: TikTok Spy ($97 value)",
            "👻 BONUS: Snapchat Spy ($97 value)",
            "💬 BONUS: Telegram Spy ($97 value)",
            "📍 BONUS: Lifetime GPS tracker",
            "🔐 BONUS: Encrypted evidence vault",
            "🏆 BONUS: Lifetime VIP updates",
        ],
        "cta_label": "Unlock Full Access — $37 →",
        "sticky_label": "UNLOCK FULL VIP ACCESS — $37 →",
        "guarantee_block": "<strong>60-day unconditional money-back guarantee.</strong> If you're not satisfied, we refund 100%. No questions. No tricks.",
        "live_feed": "people unlocked full access today",
        "trust_pill_pay": "🛡️ Secure payment",
        "footer": (
            "Whats Spy · Secure Intelligence Platform<br>\n"
            "Payment securely processed by Monetizze.<br>\n"
            "© 2026 Whats Spy. All rights reserved."
        ),
    },
    "mtz-es": {
        "lang": "es",
        "code": "DGU377523",
        "section_title": "Acceso instantáneo",
        "section_sub": "Todo lo que encontramos, todos los bonos, un solo pago.",
        "tier_name": "Whats Spy VIP Access",
        "tier_label": "Acceso VIP Completo",
        "tier_tag": "Vitalicio · números ilimitados",
        "save_label": "Ahorras $110 · 75% off",
        "anchor": "147",
        "price": "37",
        "guarantee_days": 60,
        "trust_bar": "<strong>El más elegido</strong> por quienes quieren respuestas reales — todos los bonos, todas las funciones, un solo precio.",
        "features": [
            "Mensajes eliminados <strong>vitalicio</strong>",
            "Historial de fotos, videos y audios (24/7)",
            "<strong>Alertas push</strong> en tiempo real",
            "Historial GPS <strong>vitalicio</strong>",
            "Recuperación de <strong>notas de voz</strong>",
            "<strong>Informe PDF de evidencias</strong>",
            "Soporte prioritario chat <span style=\"color:var(--dim)\">(&lt;4h)</span>",
            "<strong>Números ilimitados</strong> rastreados",
            "Llamada 1:1 con analista del caso",
            "Acceso a red de abogados",
        ],
        "bonuses": [
            "🎁 BONO: Kit de la Verdad (plantillas y guiones)",
            "📷 BONO: Instagram Spy (valor $97)",
            "🎬 BONO: TikTok Spy (valor $97)",
            "👻 BONO: Snapchat Spy (valor $97)",
            "💬 BONO: Telegram Spy (valor $97)",
            "📍 BONO: Rastreador GPS vitalicio",
            "🔐 BONO: Bóveda cifrada de evidencias",
            "🏆 BONO: Actualizaciones VIP de por vida",
        ],
        "cta_label": "Acceso Total — $37 →",
        "sticky_label": "DESBLOQUEAR ACCESO TOTAL — $37 →",
        "guarantee_block": "<strong>Garantía de devolución incondicional de 60 días.</strong> Si no estás satisfecho, te devolvemos el 100%. Sin preguntas. Sin trampas.",
        "live_feed": "personas desbloquearon acceso completo hoy",
        "trust_pill_pay": "🛡️ Pago seguro",
        "footer": (
            "Whats Spy · Plataforma de Inteligencia Segura<br>\n"
            "Pago procesado de forma segura por Monetizze.<br>\n"
            "© 2026 Whats Spy. Todos los derechos reservados."
        ),
    },
}


def render_features(items: list[str]) -> str:
    rows = []
    for it in items:
        rows.append(
            '                <li><span class="ok">✓</span><span>' + it + "</span></li>"
        )
    return "\n".join(rows)


def render_bonuses(items: list[str]) -> str:
    rows = []
    for it in items:
        emoji, _, label = it.partition(" ")
        rows.append(
            '                <li class="bonus"><span>'
            + emoji
            + "</span><span><strong>"
            + label.split(":", 1)[0]
            + ":</strong> "
            + label.split(":", 1)[1].strip()
            + "</span></li>"
        )
    return "\n".join(rows)


def build_tier_block(cfg: dict) -> str:
    feats = render_features(cfg["features"])
    boni = render_bonuses(cfg["bonuses"])
    guarantee_li = (
        '                <li><span class="ok">🛡️</span><span><strong>'
        + str(cfg["guarantee_days"])
        + "-day "
        + ("garantía de devolución" if cfg["lang"] == "es" else "money-back guarantee")
        + "</strong></span></li>"
    )
    return (
        '    <div class="tier-grid" style="grid-template-columns: minmax(0, 1fr); max-width: 480px; margin-left:auto; margin-right:auto;">\n\n'
        '        <div class="tier-card recommended selected" data-tier="basic">\n'
        '            <div class="tier-badge">★ ' + ("ACCESO COMPLETO" if cfg["lang"] == "es" else "FULL ACCESS") + "</div>\n"
        '            <div class="tier-icon">⚡</div>\n'
        '            <div class="tier-name">' + cfg["tier_label"] + "</div>\n"
        '            <div class="tier-tagline">'
        + (
            "Todo en uno. Una sola tarifa."
            if cfg["lang"] == "es"
            else "Everything you need. One single price."
        )
        + "</div>\n"
        '            <div class="tier-price-row">\n'
        '                <div class="tier-anchor">$' + cfg["anchor"] + "</div>\n"
        '                <div class="tier-price"><span class="cur">$</span>' + cfg["price"] + "</div>\n"
        '                <div><span class="tier-save">' + cfg["save_label"] + "</span></div>\n"
        "            </div>\n"
        '            <div class="tier-tag">' + cfg["tier_tag"] + "</div>\n"
        '            <ul class="tier-features">\n'
        + feats
        + "\n"
        + boni
        + "\n"
        + guarantee_li
        + "\n"
        "            </ul>\n"
        '            <button class="tier-cta" data-purchase="basic">' + cfg["cta_label"] + "</button>\n"
        "        </div>\n\n"
        "    </div>"
    )


# Match the section header through the closing </div> of .tier-grid
SECTION_RE = re.compile(
    r'    <div class="section-title">[^<]*</div>\s*'
    r'    <div class="section-sub">.*?</div>\s*'
    r'    <div class="tier-trust-bar">.*?</div>\s*'
    r'    <div class="tier-grid">.*?\n    </div>',
    re.DOTALL,
)

# Sticky footer button
STICKY_RE = re.compile(
    r'<div class="sticky-footer">\s*<button class="tier-cta" data-purchase="\w+">[^<]*</button>\s*</div>',
    re.DOTALL,
)

# Trust row (we replace the last pill with localized "Secure payment")
TRUST_PILL_RE = re.compile(
    r'(<div class="trust-row">.*?)<span class="trust-pill">[^<]*Pago seguro[^<]*</span>(\s*</div>)',
    re.DOTALL,
)

# Guarantee block text
GUAR_TEXT_RE = re.compile(
    r'(<div class="guarantee-text">\s*\n)(\s*)<strong>[^<]*</strong>[^<]*\n(\s*</div>)',
    re.DOTALL,
)

# TIER_CONFIG inside <script>
TIER_CFG_RE = re.compile(
    r"var TIER_CONFIG\s*=\s*\{[^}]*\};",
    re.DOTALL,
)

# Falls back to TIER_CONFIG.complete in default args; we want .basic now.
DEFAULT_FALLBACK_RE = re.compile(r"TIER_CONFIG\[tier\] \|\| TIER_CONFIG\.\w+")


def patch_recovery(path: Path, cfg: dict) -> bool:
    text = path.read_text(encoding="utf-8")
    original = text

    if cfg["section_title"] in text and "data-purchase=\"complete\"" not in text:
        # already migrated - skip
        print(f"no-op:   {path.relative_to(ROOT)}  (already single-plan)")
        return False

    new_section = (
        '    <div class="section-title">' + cfg["section_title"] + "</div>\n"
        '    <div class="section-sub">' + cfg["section_sub"] + "</div>\n\n"
        '    <div class="tier-trust-bar">\n'
        '        <span class="ttb-dot"></span>\n'
        "        <span>" + cfg["trust_bar"] + "</span>\n"
        "    </div>\n\n"
        + build_tier_block(cfg)
    )
    text, n_section = SECTION_RE.subn(new_section, text, count=1)

    new_sticky = (
        '<div class="sticky-footer">\n'
        '    <button class="tier-cta" data-purchase="basic">'
        + cfg["sticky_label"]
        + "</button>\n"
        "</div>"
    )
    text, n_sticky = STICKY_RE.subn(new_sticky, text, count=1)

    new_tier_cfg = (
        "var TIER_CONFIG = {\n"
        "        basic: { code: '" + cfg["code"] + "', value: " + cfg["price"] + ", name: '" + cfg["tier_name"] + "' }\n"
        "    };"
    )
    text, n_cfg = TIER_CFG_RE.subn(new_tier_cfg, text, count=1)

    text, n_fb = DEFAULT_FALLBACK_RE.subn("TIER_CONFIG[tier] || TIER_CONFIG.basic", text)

    text, n_guar = GUAR_TEXT_RE.subn(
        r"\1\2" + cfg["guarantee_block"] + r"\n\3", text, count=1
    )

    if path.read_text(encoding="utf-8") == text:
        print(f"no-op:   {path.relative_to(ROOT)}")
        return False

    path.write_text(text, encoding="utf-8")
    print(
        f"patched: {path.relative_to(ROOT)} "
        f"(section={n_section} sticky={n_sticky} tier_cfg={n_cfg} fb={n_fb} guar={n_guar})"
    )
    return text != original


def main() -> None:
    updated = 0
    for funnel, cfg in LANG_MAP.items():
        path = ROOT / funnel / "recovery" / "index.html"
        if not path.exists():
            print(f"skip (missing): {path.relative_to(ROOT)}")
            continue
        if patch_recovery(path, cfg):
            updated += 1
    print(f"\nDone. Files updated: {updated}")


if __name__ == "__main__":
    main()
