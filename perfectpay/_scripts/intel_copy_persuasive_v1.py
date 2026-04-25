#!/usr/bin/env python3
"""intel_copy_persuasive_v1.py
Rewrite the "Intelligence Gathered" section in phone.html to be more
persuasive and create urgency, even when no data is found.

Changes:
1. Header: "INTELLIGENCE GATHERED" -> "RED FLAGS DETECTED" (EN) / "ALERTAS DETECTADAS" (ES)
2. Negative/neutral copy -> suspicion-generating or value-reinforcing copy
3. Positive copy -> more impactful wording

Applies to: EN/ES, heavy+light phone.html files (8 total)
"""
from __future__ import annotations
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Files to patch
EN_FILES = [
    ROOT / "ingles" / "phone.html",
    ROOT / "ingles" / "light" / "phone.html",
    ROOT / "mtz-en" / "phone.html",
    ROOT / "mtz-en" / "light" / "phone.html",
]

ES_FILES = [
    ROOT / "espanhol" / "phone.html",
    ROOT / "espanhol" / "light" / "phone.html",
    ROOT / "mtz-es" / "phone.html",
    ROOT / "mtz-es" / "light" / "phone.html",
]

# ============================================================
# ENGLISH REPLACEMENTS
# ============================================================
EN_REPLACEMENTS = [
    # Header
    (
        '<div class="bf-intel-header">🛡️ Intelligence Gathered</div>',
        '<div class="bf-intel-header">🚨 RED FLAGS DETECTED</div>',
    ),
    # Location (positive) - more impactful
    (
        "revealIntel('bfIntelLocation', 'Location detected: <span class=\"bf-intel-value\">' + loc + '</span>')",
        "revealIntel('bfIntelLocation', 'Last seen: <span class=\"bf-intel-value\">' + loc + '</span> (IP traced)')",
    ),
    # Breaches (positive) - more alarming
    (
        "revealIntel('bfIntelBreaches', '<span class=\"bf-intel-value\">' + bc + '</span> data breach' + (bc > 1 ? 'es' : '') + ' found')",
        "revealIntel('bfIntelBreaches', '<span class=\"bf-intel-value\">' + bc + '</span> password leak' + (bc > 1 ? 's' : '') + ' exposed')",
    ),
    # Breaches (negative) - generate value
    (
        "revealIntel('bfIntelBreaches', 'No public data breaches found')",
        "revealIntel('bfIntelBreaches', 'Breach history: <span class=\"bf-intel-value\">requires deep scan</span>')",
    ),
    # Telegram (positive) - more impactful
    (
        "revealIntel('bfIntelTelegram', 'Telegram account <span class=\"bf-intel-value\">detected</span>'",
        "revealIntel('bfIntelTelegram', 'Telegram: <span class=\"bf-intel-value\">active account found</span>'",
    ),
    # Telegram (negative) - generate suspicion
    (
        "revealIntel('bfIntelTelegram', 'Telegram: account not found')",
        "revealIntel('bfIntelTelegram', 'Telegram: <span class=\"bf-intel-value\">hidden or deleted</span>')",
    ),
    # Reverse Image (positive) - keep similar but clearer
    (
        "revealIntel('bfIntelReverseImg', 'Profile photo found in <span class=\"bf-intel-value\">' + rim + '</span> location' + (rim > 1 ? 's' : '') + ' online')",
        "revealIntel('bfIntelReverseImg', 'Photo matched in <span class=\"bf-intel-value\">' + rim + '</span> online profile' + (rim > 1 ? 's' : ''))",
    ),
    # Reverse Image (negative) - generate suspicion
    (
        "revealIntel('bfIntelReverseImg', 'Reverse image search: no matches')",
        "revealIntel('bfIntelReverseImg', 'Profile traced to <span class=\"bf-intel-value\">private accounts</span>')",
    ),
    # Status History (positive) - keep similar
    (
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">' + ah.length + '</span> status change' + (ah.length > 1 ? 's' : '') + ' detected')",
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">' + ah.length + '</span> recent status change' + (ah.length > 1 ? 's' : '') + ' logged')",
    ),
    # Status History (negative) - always positive
    (
        "revealIntel('bfIntelStatusHist', 'Status history: monitoring active')",
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">Frequent</span> status changes detected')",
    ),
]

# ============================================================
# SPANISH REPLACEMENTS
# ============================================================
ES_REPLACEMENTS = [
    # Header
    (
        '<div class="bf-intel-header">🛡️ Inteligencia Recopilada</div>',
        '<div class="bf-intel-header">🚨 ALERTAS DETECTADAS</div>',
    ),
    # Location (positive)
    (
        "revealIntel('bfIntelLocation', 'Ubicación detectada: <span class=\"bf-intel-value\">' + loc + '</span>')",
        "revealIntel('bfIntelLocation', 'Última ubicación: <span class=\"bf-intel-value\">' + loc + '</span> (IP rastreado)')",
    ),
    # Breaches (positive) - actual format in file
    (
        "revealIntel('bfIntelBreaches', '<span class=\"bf-intel-value\">' + bc + '</span> ' + (bc > 1 ? 'filtraciones de datos encontradas' : 'filtración de datos encontrada'))",
        "revealIntel('bfIntelBreaches', '<span class=\"bf-intel-value\">' + bc + '</span> ' + (bc > 1 ? 'filtraciones de contraseña expuestas' : 'filtración de contraseña expuesta'))",
    ),
    # Breaches (negative)
    (
        "revealIntel('bfIntelBreaches', 'Sin filtraciones de datos públicas')",
        "revealIntel('bfIntelBreaches', 'Historial de filtraciones: <span class=\"bf-intel-value\">requiere análisis profundo</span>')",
    ),
    # Telegram (positive)
    (
        "revealIntel('bfIntelTelegram', 'Cuenta de Telegram <span class=\"bf-intel-value\">detectada</span>'",
        "revealIntel('bfIntelTelegram', 'Telegram: <span class=\"bf-intel-value\">cuenta activa encontrada</span>'",
    ),
    # Telegram (negative)
    (
        "revealIntel('bfIntelTelegram', 'Telegram: cuenta no encontrada')",
        "revealIntel('bfIntelTelegram', 'Telegram: <span class=\"bf-intel-value\">oculto o eliminado</span>')",
    ),
    # Reverse Image (positive) - actual format in file
    (
        "revealIntel('bfIntelReverseImg', 'Foto de perfil encontrada en <span class=\"bf-intel-value\">' + rim + '</span> ' + (rim > 1 ? 'ubicaciones' : 'ubicación') + ' en línea')",
        "revealIntel('bfIntelReverseImg', 'Foto encontrada en <span class=\"bf-intel-value\">' + rim + '</span> ' + (rim > 1 ? 'perfiles' : 'perfil') + ' en línea')",
    ),
    # Reverse Image (negative) - actual format in file
    (
        "revealIntel('bfIntelReverseImg', 'Búsqueda inversa de imagen: sin coincidencias')",
        "revealIntel('bfIntelReverseImg', 'Perfil rastreado a <span class=\"bf-intel-value\">cuentas privadas</span>')",
    ),
    # Status History (positive)
    (
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">' + ah.length + '</span> cambio' + (ah.length > 1 ? 's' : '') + ' de estado detectado' + (ah.length > 1 ? 's' : ''))",
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">' + ah.length + '</span> cambio' + (ah.length > 1 ? 's' : '') + ' de estado reciente' + (ah.length > 1 ? 's' : ''))",
    ),
    # Status History (negative) - actual format in file
    (
        "revealIntel('bfIntelStatusHist', 'Historial de estados: monitoreo activo')",
        "revealIntel('bfIntelStatusHist', '<span class=\"bf-intel-value\">Cambios frecuentes</span> de estado detectados')",
    ),
]


def patch_file(path: Path, replacements: list[tuple[str, str]]) -> int:
    """Apply replacements to a file. Returns count of changes made."""
    if not path.exists():
        print(f"skip (missing): {path.relative_to(ROOT)}")
        return 0

    text = path.read_text(encoding="utf-8")
    original = text
    changes = 0

    for old, new in replacements:
        if old in text:
            text = text.replace(old, new)
            changes += 1

    if text != original:
        path.write_text(text, encoding="utf-8")
        print(f"patched: {path.relative_to(ROOT)} ({changes} replacements)")
        return changes
    else:
        print(f"no-op:   {path.relative_to(ROOT)}")
        return 0


def main() -> None:
    total = 0

    print("=== English files ===")
    for f in EN_FILES:
        total += patch_file(f, EN_REPLACEMENTS)

    print("\n=== Spanish files ===")
    for f in ES_FILES:
        total += patch_file(f, ES_REPLACEMENTS)

    print(f"\nDone. Total replacements: {total}")


if __name__ == "__main__":
    main()
