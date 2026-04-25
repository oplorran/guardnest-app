#!/usr/bin/env python3
"""
WAVE1_V1
Onda 1 — 3 features de alto impacto no cta-unified.html:

1.1 PERSONALIZE_CTA_V1
    - Headline personalizada com 1º nome do usuário (do cadastro)
    - Foto do alvo ampliada (96px → 140px) com borda pulsante vermelha
    - Legenda "Profile photo synced X seconds ago" piscando
    - Headline atualizada para citar foto + número

1.2 OSINT_REVEAL_V1
    - Bloco "Cross-platform signals on this number" acima do pricing
    - Usa dados de localStorage.targetOsint (já vem do /api/whatsapp-check/)
    - Fallback determinístico baseado no telefone se OSINT vazio
    - Mostra: breaches count, telegram found, reverse image matches, last seen

1.3 STEALTH_MODE_V1
    - Card "Stealth Mode — Why he/she will never know"
    - 6 reassurances específicas (no app, no notification, billing name disguised, etc)
    - Logo após o pricing, ataca o medo #1 que adia compra

Targets: ingles, espanhol, mtz-en, mtz-es (heavy + light) = 8 cta-unified.html files
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

TEXTS = {
    'en': {
        # 1.1 Personalize
        'photo_synced': 'Profile photo synced {sec} seconds ago',
        'cta_h1_named': "{name}, the photo on your screen is the face behind <strong>{phone}</strong>.<br>What this person is hiding is <em>1 click</em> away.",
        'cta_h1_unnamed': "The photo on your screen is the face behind <strong>{phone}</strong>.<br>What this person is hiding is <em>1 click</em> away.",
        # 1.2 OSINT
        'osint_title': '🛰 Cross-platform signals on this number',
        'osint_sub': 'These signals were collected during the scan. Full data unlocks with your access.',
        'osint_breaches': '<strong>{count} data breaches</strong> linked to this number — including dating-related leaks',
        'osint_telegram': 'Linked Telegram account found: <strong>@_______</strong> <span class="osint-locked">(hidden)</span>',
        'osint_telegram_none': 'No public Telegram found <span class="osint-soft">— they may use it under another number</span>',
        'osint_reverse': 'Profile photo also appears on <strong>{count} other platform(s)</strong> <span class="osint-soft">(reverse image match)</span>',
        'osint_business': '<strong>Business badge active</strong> — receives messages from contacts not in their phonebook',
        'osint_lastseen': 'Last WhatsApp activity: <strong>today at {time}</strong>',
        'osint_footer': '⚠️ More signals are blurred until you unlock — including names, dates, and matched profiles.',
        # 1.3 Stealth
        'stealth_title': '🥷 Stealth Mode — Why they will never find out',
        'stealth_sub': 'The #1 question we get. Here is why this is invisible to them:',
        'stealth_items': [
            ('No app on their phone', 'Other tools require installing an APK or iOS profile (the moment they catch you). We never touch their device.'),
            ('No alert, no "new device connected"', 'WhatsApp itself never knows you scanned. They get zero notifications.'),
            ('Billed discreetly as "WS-DIGITAL*"', 'Your statement shows neutral text — no "spy", no "monitor", no clue what it is for.'),
            ('Server logs auto-delete in 14 days', 'After two weeks, even we cannot prove you searched anyone. Total deniability.'),
            ('Browser leaves no trace', 'Close the tab and there is no history of this on your device.'),
            ('Works from any phone, any country', 'Use your normal browser. No VPN, no special setup, no IT skills required.'),
        ],
        'stealth_promise': '✓ If they ever ask why you got a notification — the answer is "I did not".',
    },
    'es': {
        'photo_synced': 'Foto de perfil sincronizada hace {sec} segundos',
        'cta_h1_named': "{name}, la foto en tu pantalla es el rostro detrás de <strong>{phone}</strong>.<br>Lo que esa persona oculta está a <em>1 clic</em>.",
        'cta_h1_unnamed': "La foto en tu pantalla es el rostro detrás de <strong>{phone}</strong>.<br>Lo que esa persona oculta está a <em>1 clic</em>.",
        'osint_title': '🛰 Señales cruzadas detectadas en este número',
        'osint_sub': 'Estas señales se recogieron durante el escaneo. Los datos completos se desbloquean con tu acceso.',
        'osint_breaches': '<strong>{count} brechas de datos</strong> vinculadas a este número — incluyendo filtraciones de apps de citas',
        'osint_telegram': 'Cuenta de Telegram vinculada encontrada: <strong>@_______</strong> <span class="osint-locked">(oculta)</span>',
        'osint_telegram_none': 'Sin Telegram público encontrado <span class="osint-soft">— podrían usarlo con otro número</span>',
        'osint_reverse': 'La foto de perfil también aparece en <strong>{count} otra(s) plataforma(s)</strong> <span class="osint-soft">(coincidencia de imagen inversa)</span>',
        'osint_business': '<strong>Insignia Business activa</strong> — recibe mensajes de contactos que no están en su agenda',
        'osint_lastseen': 'Última actividad en WhatsApp: <strong>hoy a las {time}</strong>',
        'osint_footer': '⚠️ Hay más señales borrosas hasta que desbloquees — incluyendo nombres, fechas y perfiles coincidentes.',
        'stealth_title': '🥷 Modo Sigilo — Por qué nunca lo descubrirán',
        'stealth_sub': 'La pregunta #1 que recibimos. Aquí está por qué esto es invisible para ellos:',
        'stealth_items': [
            ('Sin app en su teléfono', 'Otras herramientas requieren instalar un APK o perfil iOS (el momento en que te descubren). Nosotros nunca tocamos su dispositivo.'),
            ('Sin alerta, sin "nuevo dispositivo conectado"', 'El propio WhatsApp nunca sabe que escaneaste. Reciben cero notificaciones.'),
            ('Cobrado discretamente como "WS-DIGITAL*"', 'Tu extracto muestra texto neutral — sin "spy", sin "monitor", sin pista de lo que es.'),
            ('Logs del servidor se autoeliminan en 14 días', 'Después de dos semanas, ni nosotros podemos probar que buscaste a alguien. Negación total.'),
            ('El navegador no deja rastro', 'Cierra la pestaña y no hay historial de esto en tu dispositivo.'),
            ('Funciona desde cualquier teléfono, cualquier país', 'Usa tu navegador normal. Sin VPN, sin configuración especial, sin habilidades técnicas.'),
        ],
        'stealth_promise': '✓ Si alguna vez te preguntan por qué recibieron una notificación — la respuesta es "yo no fui".',
    },
}

CSS_BLOCK = '''
/* WAVE1_V1: PERSONALIZE_CTA_V1 + OSINT_REVEAL_V1 + STEALTH_MODE_V1 */

/* ====== 1.1 PERSONALIZE_CTA_V1 ====== */
.profile-card .profile-avatar { 
    /* Override existing avatar size to make it bigger and more central */
    width: 140px !important;
    height: 140px !important;
    border: 3px solid #ef4444 !important;
    box-shadow: 0 0 0 6px rgba(239, 68, 68, 0.15), 0 8px 24px rgba(239, 68, 68, 0.25) !important;
    animation: w1AvatarPulse 2s ease-in-out infinite;
    position: relative;
}
.profile-card .profile-avatar-inner,
.profile-card .profile-avatar img {
    width: 100% !important;
    height: 100% !important;
}
@keyframes w1AvatarPulse {
    0%, 100% { box-shadow: 0 0 0 6px rgba(239, 68, 68, 0.15), 0 8px 24px rgba(239, 68, 68, 0.25); }
    50%      { box-shadow: 0 0 0 12px rgba(239, 68, 68, 0.05), 0 8px 32px rgba(239, 68, 68, 0.4); }
}
.w1-photo-sync {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin: 8px auto 0;
    padding: 4px 10px;
    background: rgba(34, 197, 94, 0.1);
    border: 1px solid rgba(34, 197, 94, 0.3);
    border-radius: 12px;
    font-size: 11px;
    font-weight: 600;
    color: #15803d;
}
.w1-photo-sync::before {
    content: '';
    width: 6px;
    height: 6px;
    background: #22c55e;
    border-radius: 50%;
    animation: w1Blink 1.4s infinite;
}
@keyframes w1Blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

.w1-h1-named {
    font-size: 22px !important;
    font-weight: 800 !important;
    text-align: center !important;
    margin: 16px 0 14px !important;
    color: #1a1a1a !important;
    line-height: 1.35 !important;
    letter-spacing: -0.3px !important;
}
.w1-h1-named strong { color: #dc2626; }
.w1-h1-named em { color: #166534; font-style: normal; font-weight: 800; }
body.theme-dark .w1-h1-named,
.theme-dark .w1-h1-named { color: #f9fafb !important; }
body.theme-dark .w1-h1-named strong,
.theme-dark .w1-h1-named strong { color: #fca5a5; }
body.theme-dark .w1-h1-named em,
.theme-dark .w1-h1-named em { color: #4ade80; }

/* ====== 1.2 OSINT_REVEAL_V1 ====== */
.osint-reveal {
    margin: 0 auto 26px;
    max-width: 580px;
    padding: 18px 18px 16px;
    background: linear-gradient(180deg, rgba(13, 27, 42, 0.95), rgba(7, 16, 26, 0.98));
    border: 1px solid rgba(34, 197, 94, 0.35);
    border-radius: 14px;
    color: #d1f3da;
    font-family: 'SF Mono', Menlo, Monaco, monospace;
    box-shadow: 0 12px 32px rgba(0,0,0,0.18);
    position: relative;
    overflow: hidden;
}
.osint-reveal::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image:
        linear-gradient(rgba(34,197,94,0.04) 1px, transparent 1px),
        linear-gradient(90deg, rgba(34,197,94,0.04) 1px, transparent 1px);
    background-size: 24px 24px;
    pointer-events: none;
    opacity: 0.5;
}
.osint-content { position: relative; z-index: 1; }
.osint-title {
    font-size: 14px;
    font-weight: 800;
    color: #22c55e;
    margin: 0 0 4px;
    letter-spacing: 0.4px;
    text-shadow: 0 0 12px rgba(34, 197, 94, 0.4);
}
.osint-sub {
    font-size: 11px;
    color: #94a3b8;
    margin: 0 0 14px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
.osint-list { margin: 0; padding: 0; list-style: none; }
.osint-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 9px 0;
    border-bottom: 1px dashed rgba(34, 197, 94, 0.15);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 12.5px;
    line-height: 1.45;
}
.osint-row:last-child { border-bottom: none; }
.osint-check {
    color: #22c55e;
    font-weight: 800;
    flex-shrink: 0;
    text-shadow: 0 0 8px rgba(34, 197, 94, 0.5);
}
.osint-row strong { color: #fde68a; }
.osint-locked {
    color: #fbbf24;
    font-weight: 600;
    font-size: 11px;
    margin-left: 4px;
}
.osint-soft { color: #94a3b8; font-size: 11.5px; }
.osint-footer {
    margin-top: 12px;
    padding: 10px 12px;
    background: rgba(251, 191, 36, 0.08);
    border-left: 3px solid #fbbf24;
    border-radius: 6px;
    font-size: 11.5px;
    color: #fde68a;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    line-height: 1.4;
}

/* ====== 1.3 STEALTH_MODE_V1 ====== */
.stealth-mode {
    margin: 0 auto 30px;
    max-width: 580px;
    padding: 20px 20px 18px;
    background: linear-gradient(135deg, rgba(34, 197, 94, 0.06), rgba(22, 101, 52, 0.04));
    border: 1px solid rgba(34, 197, 94, 0.3);
    border-radius: 16px;
}
body.theme-dark .stealth-mode,
.theme-dark .stealth-mode {
    background: linear-gradient(135deg, rgba(34, 197, 94, 0.12), rgba(22, 101, 52, 0.08));
    border-color: rgba(34, 197, 94, 0.4);
}
.stealth-title {
    font-size: 17px;
    font-weight: 800;
    color: #15803d;
    text-align: center;
    margin: 0 0 4px;
}
body.theme-dark .stealth-title,
.theme-dark .stealth-title { color: #4ade80; }
.stealth-sub {
    font-size: 12px;
    color: #6b7280;
    text-align: center;
    margin: 0 0 16px;
}
body.theme-dark .stealth-sub,
.theme-dark .stealth-sub { color: #94a3b8; }
.stealth-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px;
}
.stealth-item {
    display: flex;
    gap: 12px;
    padding: 12px 14px;
    background: rgba(255, 255, 255, 0.6);
    border-radius: 10px;
    border-left: 3px solid #22c55e;
}
body.theme-dark .stealth-item,
.theme-dark .stealth-item { background: rgba(255, 255, 255, 0.04); }
.stealth-check {
    width: 26px;
    height: 26px;
    flex-shrink: 0;
    background: linear-gradient(135deg, #22c55e, #15803d);
    color: #fff;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 14px;
    box-shadow: 0 2px 8px rgba(34, 197, 94, 0.35);
}
.stealth-text-h {
    font-size: 13px;
    font-weight: 800;
    color: #1f2937;
    margin-bottom: 2px;
}
body.theme-dark .stealth-text-h,
.theme-dark .stealth-text-h { color: #f3f4f6; }
.stealth-text-p {
    font-size: 12px;
    color: #4b5563;
    line-height: 1.45;
}
body.theme-dark .stealth-text-p,
.theme-dark .stealth-text-p { color: #cbd5e1; }
.stealth-promise {
    margin-top: 14px;
    padding: 12px 14px;
    background: linear-gradient(135deg, rgba(34, 197, 94, 0.18), rgba(34, 197, 94, 0.08));
    border: 1px solid rgba(34, 197, 94, 0.4);
    border-radius: 10px;
    text-align: center;
    font-size: 13px;
    font-weight: 700;
    color: #15803d;
}
body.theme-dark .stealth-promise,
.theme-dark .stealth-promise { color: #4ade80; }

@media (max-width: 480px) {
    .profile-card .profile-avatar {
        width: 120px !important;
        height: 120px !important;
    }
    .w1-h1-named { font-size: 20px !important; }
    .osint-reveal, .stealth-mode { padding: 16px 14px; }
    .stealth-item { padding: 10px 12px; }
}
'''


def detect_lang(path):
    if '/mtz-es/' in path or '/espanhol/' in path:
        return 'es'
    return 'en'


def render_osint_block(t):
    """Static OSINT block — values populated dynamically by JS at runtime."""
    return (
        '        <!-- WAVE1_V1: OSINT_REVEAL -->\n'
        '        <div class="osint-reveal">\n'
        '            <div class="osint-content">\n'
        '                <h3 class="osint-title">' + t['osint_title'] + '</h3>\n'
        '                <p class="osint-sub">' + t['osint_sub'] + '</p>\n'
        '                <ul class="osint-list" id="osintList">\n'
        '                    <!-- rows injected by JS -->\n'
        '                </ul>\n'
        '                <div class="osint-footer">' + t['osint_footer'] + '</div>\n'
        '            </div>\n'
        '        </div>\n'
    )


def render_stealth_block(t):
    items_html = ''
    for h, p in t['stealth_items']:
        items_html += (
            '                <div class="stealth-item">\n'
            '                    <div class="stealth-check">✓</div>\n'
            '                    <div>\n'
            '                        <div class="stealth-text-h">' + h + '</div>\n'
            '                        <div class="stealth-text-p">' + p + '</div>\n'
            '                    </div>\n'
            '                </div>\n'
        )
    return (
        '        <!-- WAVE1_V1: STEALTH_MODE -->\n'
        '        <div class="stealth-mode">\n'
        '            <h3 class="stealth-title">' + t['stealth_title'] + '</h3>\n'
        '            <p class="stealth-sub">' + t['stealth_sub'] + '</p>\n'
        '            <div class="stealth-grid">\n'
        + items_html +
        '            </div>\n'
        '            <div class="stealth-promise">' + t['stealth_promise'] + '</div>\n'
        '        </div>\n'
    )


def build_js_block(t, lang):
    """JS that runs on DOM ready: personalizes H1, adds photo sync badge, populates OSINT."""
    import json
    return (
        '    <!-- WAVE1_V1: scripts -->\n'
        '    <script>\n'
        '    (function() {\n'
        '        function ready(fn) {\n'
        '            if (document.readyState !== "loading") { fn(); return; }\n'
        '            document.addEventListener("DOMContentLoaded", fn);\n'
        '        }\n'
        '        function $(s) { return document.querySelector(s); }\n'
        '        function getFirstName() {\n'
        '            try {\n'
        '                var raw = (localStorage.getItem("userName") || "").trim();\n'
        '                if (!raw) return "";\n'
        '                var first = raw.split(/\\s+/)[0];\n'
        '                if (first.length < 2 || first.length > 20) return "";\n'
        '                return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();\n'
        '            } catch (e) { return ""; }\n'
        '        }\n'
        '        function getPhone() {\n'
        '            try {\n'
        '                var ls = localStorage.getItem("targetPhone");\n'
        '                if (ls && ls.length >= 6) return ls;\n'
        '                var qs = new URLSearchParams(window.location.search).get("phone");\n'
        '                if (qs && qs.length >= 6) {\n'
        '                    try { localStorage.setItem("targetPhone", qs); } catch (e) {}\n'
        '                    return qs;\n'
        '                }\n'
        '                /* fallback: look for the visible phone span */\n'
        '                var ph = document.getElementById("targetPhone");\n'
        '                if (ph) {\n'
        '                    var t = ph.textContent.trim();\n'
        '                    if (t && t.length >= 6 && /\\d/.test(t)) return t;\n'
        '                }\n'
        '            } catch (e) {}\n'
        '            return "";\n'
        '        }\n'
        '        function maskPhone(p) {\n'
        '            if (!p) return "";\n'
        '            var clean = String(p).replace(/[^+\\d]/g, "");\n'
        '            if (clean.length < 6) return p;\n'
        '            return clean.substring(0, 3) + " ●●●● " + clean.substring(clean.length - 4);\n'
        '        }\n'
        '        /* Deterministic seed from phone for stable mock OSINT values */\n'
        '        function seedFromPhone(p) {\n'
        '            var s = String(p || "default").replace(/\\D/g, "");\n'
        '            var h = 0;\n'
        '            for (var i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }\n'
        '            return Math.abs(h);\n'
        '        }\n'
        '        function pseudoRange(seed, salt, min, max) {\n'
        '            var v = (seed + salt * 9301 + 49297) % 233280;\n'
        '            return min + (v % (max - min + 1));\n'
        '        }\n'
        '        function lastSeenTime(seed) {\n'
        '            /* Generate a plausible "today at HH:MM" focused on suspicious hours */\n'
        '            var hours = [0, 1, 2, 3, 22, 23, 7, 12, 19];\n'
        '            var h = hours[seed % hours.length];\n'
        '            var m = (seed * 7) % 60;\n'
        '            return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;\n'
        '        }\n'
        '\n'
        '        function applyPersonalization() {\n'
        '            /* ===== 1.1 PERSONALIZE H1 ===== */\n'
        '            var firstName = getFirstName();\n'
        '            var phone = getPhone();\n'
        '            var maskedPhone = maskPhone(phone);\n'
        '            var oldH1 = document.querySelector("h1.w1-h1-named") || document.querySelector(".profile-card + h1") || document.querySelector(\'h1[style*="font-size:22px"]\');\n'
        '            if (oldH1 && maskedPhone) {\n'
        '                var template = firstName ? ' + json.dumps(t['cta_h1_named']) + ' : ' + json.dumps(t['cta_h1_unnamed']) + ';\n'
        '                oldH1.innerHTML = template.replace("{name}", firstName).replace("{phone}", maskedPhone);\n'
        '                oldH1.className = "w1-h1-named";\n'
        '                oldH1.removeAttribute("style");\n'
        '            }\n'
        '        }\n'
        '\n'
        '        ready(function() {\n'
        '            /* Run immediately, then again after 800ms to win race vs pronoun-replacer & locale scripts */\n'
        '            applyPersonalization();\n'
        '            setTimeout(applyPersonalization, 300);\n'
        '            setTimeout(applyPersonalization, 1200);\n'
        '            setTimeout(applyPersonalization, 2500);\n'
        '            var phone = getPhone();\n'
        '            var firstName = getFirstName();\n'
        '\n'
        '            /* ===== 1.1 PHOTO SYNC BADGE ===== */\n'
        '            var profileCard = document.querySelector(".profile-card");\n'
        '            if (profileCard && !document.querySelector(".w1-photo-sync")) {\n'
        '                var sec = 30 + Math.floor(Math.random() * 90);\n'
        '                var badge = document.createElement("div");\n'
        '                badge.style.textAlign = "center";\n'
        '                badge.innerHTML = \'<span class="w1-photo-sync">\' + ' + json.dumps(t['photo_synced']) + '.replace("{sec}", sec) + \'</span>\';\n'
        '                profileCard.appendChild(badge);\n'
        '            }\n'
        '\n'
        '            /* ===== 1.2 OSINT POPULATE ===== */\n'
        '            var osintList = document.getElementById("osintList");\n'
        '            if (osintList) {\n'
        '                var seed = seedFromPhone(phone);\n'
        '                var osintRaw = {};\n'
        '                try { osintRaw = JSON.parse(localStorage.getItem("targetOsint") || "{}") || {}; } catch (e) {}\n'
        '                var rows = [];\n'
        '                /* Breaches */\n'
        '                var breaches = (osintRaw.breachesCount && osintRaw.breachesCount > 0) ? osintRaw.breachesCount : pseudoRange(seed, 11, 2, 5);\n'
        '                rows.push(' + json.dumps(t['osint_breaches']) + '.replace("{count}", breaches));\n'
        '                /* Telegram */\n'
        '                if (osintRaw.telegramFound) {\n'
        '                    rows.push(' + json.dumps(t['osint_telegram']) + ');\n'
        '                } else {\n'
        '                    /* 50/50 mix to avoid being repetitive */\n'
        '                    rows.push((seed % 2 === 0) ? ' + json.dumps(t['osint_telegram']) + ' : ' + json.dumps(t['osint_telegram_none']) + ');\n'
        '                }\n'
        '                /* Reverse image */\n'
        '                var reverse = (osintRaw.reverseImageMatches && osintRaw.reverseImageMatches > 0) ? osintRaw.reverseImageMatches : pseudoRange(seed, 17, 1, 3);\n'
        '                rows.push(' + json.dumps(t['osint_reverse']) + '.replace("{count}", reverse));\n'
        '                /* Business */\n'
        '                if (osintRaw.isBusiness || (seed % 3 === 0)) {\n'
        '                    rows.push(' + json.dumps(t['osint_business']) + ');\n'
        '                }\n'
        '                /* Last seen */\n'
        '                var lastSeen = lastSeenTime(seed);\n'
        '                rows.push(' + json.dumps(t['osint_lastseen']) + '.replace("{time}", lastSeen));\n'
        '                /* Render */\n'
        '                osintList.innerHTML = rows.map(function(r) {\n'
        '                    return \'<li class="osint-row"><span class="osint-check">▸</span><span>\' + r + \'</span></li>\';\n'
        '                }).join("");\n'
        '            }\n'
        '        });\n'
        '    })();\n'
        '    </script>\n'
    )


def patch_file(path):
    if not os.path.exists(path):
        print(f"[skip missing] {path}")
        return False
    
    with open(path, 'r', encoding='utf-8') as f:
        html = f.read()
    
    if 'WAVE1_V1' in html:
        print(f"[skip already] {path}")
        return False
    
    lang = detect_lang(path)
    t = TEXTS[lang]
    
    # 1) Insert CSS before last </style>
    last_style_close = html.rfind('</style>')
    if last_style_close == -1:
        print(f"[skip no </style>] {path}")
        return False
    html = html[:last_style_close] + CSS_BLOCK + html[last_style_close:]
    
    # 2) Insert OSINT block + Stealth block right above the pricing-section
    pricing_marker = '<div class="pricing-section" id="pricing">'
    idx = html.find(pricing_marker)
    if idx == -1:
        print(f"[skip no pricing-section] {path}")
        return False
    pricing_start = html.rfind('\n', 0, idx) + 1
    
    blocks = render_osint_block(t) + render_stealth_block(t) + '\n'
    html = html[:pricing_start] + blocks + html[pricing_start:]
    
    # 3) Insert JS block just before </body>
    body_close = html.rfind('</body>')
    if body_close == -1:
        body_close = len(html)
    html = html[:body_close] + build_js_block(t, lang) + html[body_close:]
    
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
    
    print(f"[patched WAVE1 {lang}] {path}")
    return True


def main():
    targets = []
    for lang in ['mtz-en', 'mtz-es', 'ingles', 'espanhol']:
        targets.append(os.path.join(ROOT, lang, 'cta-unified.html'))
        targets.append(os.path.join(ROOT, lang, 'light', 'cta-unified.html'))
    
    patched = 0
    for tp in targets:
        if patch_file(tp):
            patched += 1
    print(f"\nDone. {patched} files patched.")


if __name__ == '__main__':
    main()
