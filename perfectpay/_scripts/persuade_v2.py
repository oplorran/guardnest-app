#!/usr/bin/env python3
"""
Apply Level-2 persuasion changes to all CTA pages (heavy + light) across all funnels.

Changes per language:
  Basic
    - Remove 3 paid bonuses, keep only Truth Toolkit (no $ value)
    - "Photos & media history" -> ❌ "No photo or video history"
    - Loss-aversion line on PDF: "(can't be used in court/divorce)"
    - Tagline: "Quick scan only"
    - Greyer CTA color, hint "Most users return to upgrade within 48h"
    - Keep 7-day money-back guarantee

  Complete
    - Drop intermediate $197 anchor (keep only $497 -> $97)
    - Voice notes line becomes visceral
    - Guarantee text becomes "Find proof or 100% refund"
    - CTA: "Unlock Full Truth — $97 (save $400) →"

  Trust bar
    - "73% pick Complete because Basic isn't enough for proof"

Idempotent: if patched markers are present, skips that file.
"""
import pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
TARGETS = [
    ('en',  'perfectpay/mtz-en/cta-unified.html'),
    ('en',  'perfectpay/mtz-en/light/cta-unified.html'),
    ('en',  'perfectpay/ingles/cta-unified.html'),
    ('en',  'perfectpay/ingles/light/cta-unified.html'),
    ('es',  'perfectpay/mtz-es/cta-unified.html'),
    ('es',  'perfectpay/mtz-es/light/cta-unified.html'),
    ('es',  'perfectpay/espanhol/cta-unified.html'),
    ('es',  'perfectpay/espanhol/light/cta-unified.html'),
    ('pt',  'perfectpay/portugues/cta-unified.html'),
    ('pt',  'perfectpay/portugues/light/cta-unified.html'),
    ('fr',  'perfectpay/frances/cta-unified.html'),
    ('fr',  'perfectpay/frances/light/cta-unified.html'),
]

# Marker added to detect re-runs and skip them
PATCH_MARKER = 'data-persuade-v2="1"'

# ---------------- ENGLISH ----------------
EN_BASIC_OLD = '''<div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Starter</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Basic</h3>
                    <p class="tier-tagline">For peace of mind.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>37</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Save $110 · 75% off</span></div>
                    <div class="tier-tag">Lifetime · 1 number</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Just $37 once</strong> · Lifetime access</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Deleted messages <span class="dim">(last 30 days)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Photos &amp; media history</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Email support <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Voice notes</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Real-time alerts</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">GPS history</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">PDF Evidence Report</span></li>
                        <li class="bonus"><span class="ico">📸</span><span><strong>BONUS:</strong> Photo History Backup <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($19 value)</span></span></li>
                        <li class="bonus"><span class="ico">📧</span><span><strong>BONUS:</strong> Daily Summary Email <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($15 value)</span></span></li>
                        <li class="bonus"><span class="ico">⏱</span><span><strong>BONUS:</strong> Online Monitor 24/7 <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($29 value)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>7-day money-back guarantee</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Get Basic — $37 →</button>
                </div>'''

EN_BASIC_NEW = '''<div class="tier-card" data-tier="basic" data-persuade-v2="1" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Starter</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Basic</h3>
                    <p class="tier-tagline">Quick scan only.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>37</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Save $110 · 75% off</span></div>
                    <div class="tier-tag">Lifetime · 1 number</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Just $37 once</strong> · Lifetime access</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Deleted text messages <span class="dim">(last 30 days only)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Email support <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">No photo or video history</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">No voice notes</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">No real-time alerts</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">No GPS history</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">No PDF Evidence Report <strong style="color:#ef4444;">— can't be used in court or divorce</strong></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>7-day money-back guarantee</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)" style="background:linear-gradient(135deg,#4b5563,#374151);color:#e5e7eb;box-shadow:none;">Get Basic — $37</button>
                    <p style="text-align:center;font-size:11px;color:#f59e0b;margin:8px 0 0;font-weight:600;">⚠️ Most Basic buyers upgrade within 48h</p>
                </div>'''

EN_COMPLETE_OLD_ANCHOR = '''<div class="tier-anchor-wrap">
                        <div class="tier-anchor-stack" style="display:flex;flex-direction:column;align-items:center;gap:2px;margin-bottom:6px;">
                            <span class="tier-anchor-big" style="text-decoration:line-through;color:#9ca3af;font-size:18px;font-weight:700;opacity:0.85;">$497</span>
                            <span class="tier-anchor" style="font-size:14px;">$197</span>
                        </div>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>'''
EN_COMPLETE_NEW_ANCHOR = '''<div class="tier-anchor-wrap">
                        <span class="tier-anchor">$497</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>'''

EN_VOICE_OLD = '<li><span class="ico ico-ok">✅</span><span>Voice notes recovery</span></li>'
EN_VOICE_NEW = '<li><span class="ico ico-ok">✅</span><span>Hear what they actually said in <strong>private voice notes</strong></span></li>'

EN_GUARANTEE_OLD = '<li><span class="ico ico-neutral">🛡️</span><span><strong>60-day money-back guarantee</strong></span></li>'
EN_GUARANTEE_NEW = '<li><span class="ico ico-neutral">🛡️</span><span><strong>60-day "Find proof or 100% refund" guarantee</strong></span></li>'

EN_CTA_OLD = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Get Complete — $97 →</button>'
EN_CTA_NEW = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Unlock Full Truth — $97 (save $400) →</button>'

EN_TRUSTBAR_OLD = '<span><strong>73%</strong> of users picked <strong>Complete</strong> this week — best balance of price &amp; answers</span>'
EN_TRUSTBAR_NEW = '<span><strong>73%</strong> pick <strong>Complete</strong> — Basic alone isn\'t enough to confirm the truth</span>'

# ---------------- SPANISH ----------------
ES_BASIC_OLD = '''<div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Inicial</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Básico</h3>
                    <p class="tier-tagline">Para tu tranquilidad.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>37</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Ahorra 75%</span></div>
                    <div class="tier-tag">Acceso Vitalicio · 1 número</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Solo $37 una vez</strong> · Acceso vitalicio</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Mensajes eliminados <span class="dim">(últimos 30 días)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Fotos e historial de medios</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Soporte por email <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Notas de voz</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Alertas en tiempo real</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Historial GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Informe PDF de evidencias</span></li>
                        <li class="bonus"><span class="ico">📸</span><span><strong>BONO:</strong> Respaldo del Historial de Fotos <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($19 valor)</span></span></li>
                        <li class="bonus"><span class="ico">📧</span><span><strong>BONO:</strong> Resumen Diario por Email <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($15 valor)</span></span></li>
                        <li class="bonus"><span class="ico">⏱</span><span><strong>BONO:</strong> Monitor Online 24/7 <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($29 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantía de 7 días</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Quiero el Básico — $37 →</button>
                </div>'''

ES_BASIC_NEW = '''<div class="tier-card" data-tier="basic" data-persuade-v2="1" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Inicial</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Básico</h3>
                    <p class="tier-tagline">Solo un vistazo rápido.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>37</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Ahorra 75%</span></div>
                    <div class="tier-tag">Acceso Vitalicio · 1 número</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Solo $37 una vez</strong> · Acceso vitalicio</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Mensajes de texto eliminados <span class="dim">(solo últimos 30 días)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Soporte por email <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sin historial de fotos ni videos</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sin notas de voz</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sin alertas en tiempo real</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sin historial GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sin Informe PDF <strong style="color:#ef4444;">— no sirve para juicio ni divorcio</strong></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantía de 7 días</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)" style="background:linear-gradient(135deg,#4b5563,#374151);color:#e5e7eb;box-shadow:none;">Quiero el Básico — $37</button>
                    <p style="text-align:center;font-size:11px;color:#f59e0b;margin:8px 0 0;font-weight:600;">⚠️ La mayoría que compra Básico hace upgrade en 48h</p>
                </div>'''

ES_COMPLETE_OLD_ANCHOR = EN_COMPLETE_OLD_ANCHOR  # same anchor block
ES_COMPLETE_NEW_ANCHOR = EN_COMPLETE_NEW_ANCHOR

ES_VOICE_OLD = '<li><span class="ico ico-ok">✅</span><span>Recuperación de notas de voz</span></li>'
ES_VOICE_NEW = '<li><span class="ico ico-ok">✅</span><span>Escucha lo que realmente dijo en sus <strong>notas de voz privadas</strong></span></li>'

ES_GUARANTEE_OLD = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantía de 60 días</strong></span></li>'
ES_GUARANTEE_NEW = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantía 60 días "Encuentra pruebas o reembolso 100%"</strong></span></li>'

ES_CTA_OLD = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Quiero el Completo — $97 →</button>'
ES_CTA_NEW = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Descubre la Verdad — $97 (ahorra $400) →</button>'

ES_TRUSTBAR_OLD = '<span><strong>73%</strong> de los usuarios eligió <strong>Completo</strong> esta semana — el mejor equilibrio entre precio y respuestas</span>'
ES_TRUSTBAR_NEW = '<span><strong>73%</strong> elige <strong>Completo</strong> — el Básico solo no alcanza para confirmar la verdad</span>'

# ---------------- PORTUGUESE ----------------
PT_BASIC_OLD = '''<div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Inicial</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Básico</h3>
                    <p class="tier-tagline">Para sua tranquilidade.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>47</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Economize 68%</span></div>
                    <div class="tier-tag">Acesso Vitalício · 1 número</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Apenas R$47 uma vez</strong> · Acesso vitalício</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Mensagens apagadas <span class="dim">(últimos 30 dias)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Fotos e histórico de mídia</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Suporte por email <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Áudios</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Alertas em tempo real</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Histórico de GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Relatório PDF de evidências</span></li>
                        <li class="bonus"><span class="ico">📸</span><span><strong>BÔNUS:</strong> Backup de Histórico de Fotos <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($19 valor)</span></span></li>
                        <li class="bonus"><span class="ico">📧</span><span><strong>BÔNUS:</strong> Resumo Diário por Email <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($15 valor)</span></span></li>
                        <li class="bonus"><span class="ico">⏱</span><span><strong>BÔNUS:</strong> Monitor Online 24/7 <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($29 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BÔNUS:</strong> Kit da Verdade (templates e scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantia de 7 dias</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Quero o Básico — $47 →</button>
                </div>'''

PT_BASIC_NEW = '''<div class="tier-card" data-tier="basic" data-persuade-v2="1" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Inicial</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Básico</h3>
                    <p class="tier-tagline">Só uma olhada rápida.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>47</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">Economize 68%</span></div>
                    <div class="tier-tag">Acesso Vitalício · 1 número</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Apenas R$47 uma vez</strong> · Acesso vitalício</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Mensagens de texto apagadas <span class="dim">(só últimos 30 dias)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Suporte por email <span class="dim">(24-48h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sem histórico de fotos ou vídeos</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sem áudios</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sem alertas em tempo real</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sem histórico de GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Sem Relatório PDF <strong style="color:#ef4444;">— não serve para processo nem divórcio</strong></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BÔNUS:</strong> Kit da Verdade (templates e scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantia de 7 dias</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)" style="background:linear-gradient(135deg,#4b5563,#374151);color:#e5e7eb;box-shadow:none;">Quero o Básico — $47</button>
                    <p style="text-align:center;font-size:11px;color:#f59e0b;margin:8px 0 0;font-weight:600;">⚠️ A maioria que compra o Básico volta para fazer upgrade em 48h</p>
                </div>'''

PT_COMPLETE_OLD_ANCHOR = '''<div class="tier-anchor-wrap">
                        <span class="tier-anchor">$197</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>'''
PT_COMPLETE_NEW_ANCHOR = '''<div class="tier-anchor-wrap">
                        <span class="tier-anchor">$497</span>
                        <div class="tier-price"><span class="tier-currency">$</span>97</div>
                    </div>'''

PT_VOICE_OLD = '<li><span class="ico ico-ok">✅</span><span>Recuperação de áudios</span></li>'
PT_VOICE_NEW = '<li><span class="ico ico-ok">✅</span><span>Ouça o que ele(a) realmente disse nos <strong>áudios privados</strong></span></li>'

PT_GUARANTEE_OLD = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantia de 60 dias</strong></span></li>'
PT_GUARANTEE_NEW = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantia 60 dias "Encontre as provas ou 100% do dinheiro de volta"</strong></span></li>'

PT_CTA_OLD = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Quero o Completo — $97 →</button>'
PT_CTA_NEW = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Descobrir a Verdade — $97 (economize $400) →</button>'

PT_TRUSTBAR_OLD = '<span><strong>73%</strong> dos usuários escolheram <strong>Completo</strong> esta semana — melhor equilíbrio entre preço e respostas</span>'
PT_TRUSTBAR_NEW = '<span><strong>73%</strong> escolhe <strong>Completo</strong> — o Básico sozinho não basta para confirmar a verdade</span>'

# ---------------- FRENCH ----------------
FR_BASIC_OLD = '''<div class="tier-card" data-tier="basic" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Découverte</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Basique</h3>
                    <p class="tier-tagline">Pour votre tranquillité.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>47</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">-68 %</span></div>
                    <div class="tier-tag">Accès à Vie · 1 numéro</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Seulement $47 une fois</strong> · Accès à vie</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Messages supprimés <span class="dim">(30 derniers jours)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Photos et historique médias</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Support par email <span class="dim">(24-48 h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Notes vocales</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Alertes en temps réel</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Historique GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Rapport PDF d'évidence</span></li>
                        <li class="bonus"><span class="ico">📸</span><span><strong>BONUS:</strong> Sauvegarde de l'historique des photos <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($19 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">📧</span><span><strong>BONUS:</strong> Résumé Quotidien par Email <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($15 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">⏱</span><span><strong>BONUS:</strong> Moniteur en ligne 24/7 <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($29 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS :</strong> Kit Vérité (modèles et scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantie 7 jours</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)">Obtenir Basique — $47 →</button>
                </div>'''

FR_BASIC_NEW = '''<div class="tier-card" data-tier="basic" data-persuade-v2="1" onclick="selectTier('basic')" role="button" tabindex="0">
                    <span class="tier-stamp starter">Découverte</span>
                    <div class="tier-icon-wrap">🔍</div>
                    <h3 class="tier-name">Basique</h3>
                    <p class="tier-tagline">Juste un aperçu rapide.</p>
                    <div class="tier-anchor-wrap">
                        <span class="tier-anchor">$147</span>
                        <div class="tier-price"><span class="tier-currency">$</span>47</div>
                    </div>
                    <div style="text-align:center;"><span class="tier-save">-68 %</span></div>
                    <div class="tier-tag">Accès à Vie · 1 numéro</div>
                    <p class="tier-perday" style="text-align:center;font-size:11px;color:rgba(34,197,94,0.85);margin:6px 0 0;"><strong>Seulement $47 une fois</strong> · Accès à vie</p>
                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Messages texte supprimés <span class="dim">(uniquement 30 derniers jours)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Support par email <span class="dim">(24-48 h)</span></span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Aucun historique photos ou vidéos</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Aucune note vocale</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Aucune alerte en temps réel</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Aucun historique GPS</span></li>
                        <li><span class="ico ico-no">❌</span><span class="dim">Aucun Rapport PDF <strong style="color:#ef4444;">— inutilisable au tribunal ou pour divorce</strong></span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS :</strong> Kit Vérité (modèles et scripts)</span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span>Garantie 7 jours</span></li>
                    </ul>
                    <button class="tier-cta" onclick="purchaseTier('basic', event)" style="background:linear-gradient(135deg,#4b5563,#374151);color:#e5e7eb;box-shadow:none;">Obtenir Basique — $47</button>
                    <p style="text-align:center;font-size:11px;color:#f59e0b;margin:8px 0 0;font-weight:600;">⚠️ La plupart des acheteurs Basique passent au Complet en 48 h</p>
                </div>'''

FR_COMPLETE_OLD_ANCHOR = PT_COMPLETE_OLD_ANCHOR
FR_COMPLETE_NEW_ANCHOR = PT_COMPLETE_NEW_ANCHOR

FR_VOICE_OLD = '<li><span class="ico ico-ok">✅</span><span>Récupération des notes vocales</span></li>'
FR_VOICE_NEW = '<li><span class="ico ico-ok">✅</span><span>Écoutez ce qu\'il(elle) a vraiment dit dans ses <strong>messages vocaux privés</strong></span></li>'

FR_GUARANTEE_OLD = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantie 60 jours</strong></span></li>'
FR_GUARANTEE_NEW = '<li><span class="ico ico-neutral">🛡️</span><span><strong>Garantie 60 jours « Trouvez les preuves ou 100 % remboursé »</strong></span></li>'

FR_CTA_OLD = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Obtenir Complet — $97 →</button>'
FR_CTA_NEW = '<button class="tier-cta" onclick="purchaseTier(\'complete\', event)">Découvrir la Vérité — $97 (économisez $400) →</button>'

FR_TRUSTBAR_OLD = '<span><strong>73 %</strong> des utilisateurs ont choisi <strong>Complet</strong> cette semaine — le meilleur équilibre entre prix et réponses</span>'
FR_TRUSTBAR_NEW = '<span><strong>73 %</strong> choisissent <strong>Complet</strong> — le Basique seul ne suffit pas pour confirmer la vérité</span>'


PATCHES = {
    'en': [
        (EN_BASIC_OLD, EN_BASIC_NEW),
        (EN_COMPLETE_OLD_ANCHOR, EN_COMPLETE_NEW_ANCHOR),
        (EN_VOICE_OLD, EN_VOICE_NEW),
        (EN_GUARANTEE_OLD, EN_GUARANTEE_NEW),
        (EN_CTA_OLD, EN_CTA_NEW),
        (EN_TRUSTBAR_OLD, EN_TRUSTBAR_NEW),
    ],
    'es': [
        (ES_BASIC_OLD, ES_BASIC_NEW),
        (ES_COMPLETE_OLD_ANCHOR, ES_COMPLETE_NEW_ANCHOR),
        (ES_VOICE_OLD, ES_VOICE_NEW),
        (ES_GUARANTEE_OLD, ES_GUARANTEE_NEW),
        (ES_CTA_OLD, ES_CTA_NEW),
        (ES_TRUSTBAR_OLD, ES_TRUSTBAR_NEW),
    ],
    'pt': [
        (PT_BASIC_OLD, PT_BASIC_NEW),
        (PT_COMPLETE_OLD_ANCHOR, PT_COMPLETE_NEW_ANCHOR),
        (PT_VOICE_OLD, PT_VOICE_NEW),
        (PT_GUARANTEE_OLD, PT_GUARANTEE_NEW),
        (PT_CTA_OLD, PT_CTA_NEW),
        (PT_TRUSTBAR_OLD, PT_TRUSTBAR_NEW),
    ],
    'fr': [
        (FR_BASIC_OLD, FR_BASIC_NEW),
        (FR_COMPLETE_OLD_ANCHOR, FR_COMPLETE_NEW_ANCHOR),
        (FR_VOICE_OLD, FR_VOICE_NEW),
        (FR_GUARANTEE_OLD, FR_GUARANTEE_NEW),
        (FR_CTA_OLD, FR_CTA_NEW),
        (FR_TRUSTBAR_OLD, FR_TRUSTBAR_NEW),
    ],
}

def main():
    failures = []
    for lang, rel in TARGETS:
        p = ROOT / rel
        s = p.read_text()
        if PATCH_MARKER in s:
            print(f'SKIP (already patched): {rel}')
            continue
        original = s
        report = []
        for old, new in PATCHES[lang]:
            count = s.count(old)
            if count == 0:
                report.append(f'  MISS: {old[:60]!r}...')
                continue
            if count > 1:
                report.append(f'  MULTI ({count}x): {old[:60]!r}...')
            s = s.replace(old, new)
        if s == original:
            failures.append(rel)
            print(f'FAIL: {rel}')
            for r in report: print(r)
            continue
        p.write_text(s)
        print(f'OK:   {rel}')
        for r in report:
            if 'MISS' in r or 'MULTI' in r: print(r)
    if failures:
        sys.exit(1)

if __name__ == '__main__':
    main()
