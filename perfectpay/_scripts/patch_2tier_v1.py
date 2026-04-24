#!/usr/bin/env python3
"""
patch_2tier_v1.py — TIER_MIGRATION_V1

Reformula o CTA de 3 planos (Basic, Complete, Forensic) para 2 planos (Basic, Complete).

DECISOES (pre-aprovadas pelo user):
- Forensic ($147) eh REMOVIDO completamente
- Complete ($97) absorve TODAS as features e bonus do Forensic
- Anchor do Complete continua $197 (50% off)
- Scarcity migrada pro Complete: "Only 47 Complete spots left this week"
- Basic ganha 1 bonus extra: "Truth Toolkit" (migrado do Complete)
- HIDDEN_PROFILE_CTA_V1 redireciona pra Complete em vez de Forensic
- Preserva o preco atual do Basic em cada funil ($37 ou $47)

IDEMPOTENTE: marker `TIER_MIGRATION_V1` no topo previne reaplicacao.
"""

import re
import sys
from pathlib import Path

MARKER = "<!-- TIER_MIGRATION_V1: 3 planos -> 2 planos (Forensic absorvido pelo Complete) -->"

# ===============================================================================
# DICIONARIOS DE TRADUCAO POR IDIOMA
# ===============================================================================
LANG = {
    'en': {
        'basic_currency': '$',
        'tiers_sub': '<p class="tiers-sub">2 plans, 1 result: <strong>the truth</strong>. Pick what fits you.</p>',
        'trust_bar': '<span><strong>73%</strong> of users picked <strong>Complete</strong> this week — best balance of price &amp; answers</span>',
        # Basic: bonus extra (Truth Toolkit) — inserido ANTES da garantia
        'basic_bonus_extra': '                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)</span></li>',
        # Complete: features (substitui o <ul> inteiro). Inclui tudo do Forensic.
        'complete_features_html': """                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Everything in Basic, <strong>plus:</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Deleted messages <span class="dim">(<strong>Lifetime</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Voice notes recovery</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Real-time push alerts</span></li>
                        <li><span class="ico ico-ok">✅</span><span>GPS history <span class="dim">(<strong>Lifetime</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>PDF Evidence Report — Notarized</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Unlimited numbers</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Priority chat support <span class="dim">(&lt;4h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>1:1 call with case analyst</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Lawyer-referral network access</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS:</strong> Truth Toolkit (templates &amp; scripts)</span></li>
                        <li class="bonus"><span class="ico">📷</span><span><strong>BONUS:</strong> Instagram Spy <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($97 value)</span></span></li>
                        <li class="bonus"><span class="ico">🎵</span><span><strong>BONUS:</strong> TikTok Spy <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($87 value)</span></span></li>
                        <li class="bonus"><span class="ico">👻</span><span><strong>BONUS:</strong> Snapchat Spy <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 value)</span></span></li>
                        <li class="bonus"><span class="ico">📍</span><span><strong>BONUS:</strong> Real-Time GPS Tracker <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 value)</span></span></li>
                        <li class="bonus"><span class="ico">🔐</span><span><strong>BONUS:</strong> Encrypted evidence vault</span></li>
                        <li class="bonus"><span class="ico">🏆</span><span><strong>BONUS:</strong> VIP lifetime updates</span></li>
                        <li class="bonus"><span class="ico">🔔</span><span><strong>BONUS:</strong> Instant Alerts <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($47 value)</span></span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>60-day money-back guarantee</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Only 47 Complete spots left this week</p>""",
        # Tabela comparativa — header com 2 colunas (Basic, Complete)
        'compare_title': 'Compare both plans',
        'compare_basic_th': 'Basic',
        'compare_complete_th': 'Complete',
        # Valores do Complete na tabela (atualizar pra refletir as features absorvidas)
        'compare_complete_gps': '<strong>Lifetime</strong>',
        'compare_complete_pdf': '<strong>Notarized</strong>',
        'compare_complete_numbers': '<strong>Unlimited</strong>',
        'compare_complete_support': '1:1 analyst',
        # FAQ money-back
        'faq_moneyback_old': '<strong>7 days for Basic</strong>, <strong>60 days for Complete &amp; Forensic</strong>',
        'faq_moneyback_new': '<strong>7 days for Basic</strong>, <strong>60 days for Complete</strong>',
        # HIDDEN_PROFILE: textos que recomendam Complete (em vez de Forensic)
        'hpn_title': '\\u{1F512} Hidden profile detected',
        'hpn_body': 'This number is keeping the profile photo private. Hidden profiles are <strong>3.4x more likely</strong> to be hiding active conversations. Complete is the plan that recovers <em>deleted</em> messages and runs deep audits for cases like this.',
        'hpn_cta': 'See why Complete fits this case \\u2192',
        'hpn_trust': '<strong>91%</strong> of users with HIDDEN target profiles upgrade to <strong>Complete</strong> \\u2014 the only tier with deleted-msg recovery',
        # Closure & guarantee
        'closure_dg_old': '* 30 days for Basic, 60 days for Complete & Forensic.',
        'closure_dg_new': '* 7 days for Basic, 60 days for Complete.',
    },
    'es': {
        'basic_currency': '$',
        'tiers_sub': '<p class="tiers-sub">2 planes, 1 resultado: <strong>la verdad</strong>. Elige el que te convenga.</p>',
        'trust_bar': '<span><strong>73%</strong> de los usuarios eligió <strong>Completo</strong> esta semana — el mejor equilibrio entre precio y respuestas</span>',
        'basic_bonus_extra': '                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)</span></li>',
        'complete_features_html': """                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Todo del Básico, <strong>más:</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Mensajes eliminados <span class="dim">(<strong>Vitalicio</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Recuperación de notas de voz</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Alertas push en tiempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Historial GPS <span class="dim">(<strong>Vitalicio</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Informe PDF de evidencias — Notarizado</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Números ilimitados</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Soporte prioritario por chat <span class="dim">(&lt;4h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Llamada 1:1 con analista de caso</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Acceso a red de abogados</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONO:</strong> Kit de la Verdad (plantillas y guiones)</span></li>
                        <li class="bonus"><span class="ico">📷</span><span><strong>BONO:</strong> Espía de Instagram <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($97 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🎵</span><span><strong>BONO:</strong> Espía de TikTok <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($87 valor)</span></span></li>
                        <li class="bonus"><span class="ico">👻</span><span><strong>BONO:</strong> Espía de Snapchat <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valor)</span></span></li>
                        <li class="bonus"><span class="ico">📍</span><span><strong>BONO:</strong> Rastreador GPS en Tiempo Real <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🔐</span><span><strong>BONO:</strong> Bóveda cifrada de evidencias</span></li>
                        <li class="bonus"><span class="ico">🏆</span><span><strong>BONO:</strong> Actualizaciones VIP de por vida</span></li>
                        <li class="bonus"><span class="ico">🔔</span><span><strong>BONO:</strong> Alertas Instantáneas <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($47 valor)</span></span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>Garantía de 60 días</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Solo quedan 47 cupos Completo esta semana</p>""",
        'compare_title': 'Compara los dos planes',
        'compare_basic_th': 'Básico',
        'compare_complete_th': 'Completo',
        'compare_complete_gps': '<strong>Vitalicio</strong>',
        'compare_complete_pdf': '<strong>Notarizado</strong>',
        'compare_complete_numbers': '<strong>Ilimitado</strong>',
        'compare_complete_support': 'Analista 1:1',
        'faq_moneyback_old': '<strong>7 días para Básico</strong>, <strong>60 días para Completo y Forense</strong>',
        'faq_moneyback_new': '<strong>7 días para Básico</strong>, <strong>60 días para Completo</strong>',
        'hpn_title': '\\u{1F512} Perfil oculto detectado',
        'hpn_body': 'Este número mantiene la foto de perfil privada. Los perfiles ocultos tienen <strong>3.4x más probabilidad</strong> de estar escondiendo conversaciones activas. Completo es el plan que recupera mensajes <em>eliminados</em> y hace auditoría profunda para casos así.',
        'hpn_cta': 'Ver por qué Completo encaja \\u2192',
        'hpn_trust': '<strong>91%</strong> de los usuarios con perfiles OCULTOS eligen <strong>Completo</strong> \\u2014 el único nivel con recuperación de mensajes borrados',
        'closure_dg_old': '* 30 días para Básico, 60 días para Completo y Forense.',
        'closure_dg_new': '* 7 días para Básico, 60 días para Completo.',
    },
    'pt': {
        'basic_currency': '$',
        'tiers_sub': '<p class="tiers-sub">2 planos, 1 resultado: <strong>a verdade</strong>. Escolha o que te encaixa.</p>',
        'trust_bar': '<span><strong>73%</strong> dos usuários escolheram <strong>Completo</strong> esta semana — melhor equilíbrio entre preço e respostas</span>',
        'basic_bonus_extra': '                        <li class="bonus"><span class="ico">🎁</span><span><strong>BÔNUS:</strong> Kit da Verdade (templates e scripts)</span></li>',
        'complete_features_html': """                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Tudo do Básico, <strong>mais:</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Mensagens apagadas <span class="dim">(<strong>Vitalício</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Recuperação de áudios</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Alertas push em tempo real</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Histórico de GPS <span class="dim">(<strong>Vitalício</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Relatório PDF de evidências — Notarizado</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Números ilimitados</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Suporte prioritário por chat <span class="dim">(&lt;4h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Ligação 1:1 com analista de caso</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Acesso a rede de advogados</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BÔNUS:</strong> Kit da Verdade (templates e scripts)</span></li>
                        <li class="bonus"><span class="ico">📷</span><span><strong>BÔNUS:</strong> Espião do Instagram <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($97 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🎵</span><span><strong>BÔNUS:</strong> Espião do TikTok <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($87 valor)</span></span></li>
                        <li class="bonus"><span class="ico">👻</span><span><strong>BÔNUS:</strong> Espião do Snapchat <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valor)</span></span></li>
                        <li class="bonus"><span class="ico">📍</span><span><strong>BÔNUS:</strong> Rastreador GPS em Tempo Real <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valor)</span></span></li>
                        <li class="bonus"><span class="ico">🔐</span><span><strong>BÔNUS:</strong> Cofre criptografado de evidências</span></li>
                        <li class="bonus"><span class="ico">🏆</span><span><strong>BÔNUS:</strong> Atualizações VIP vitalícias</span></li>
                        <li class="bonus"><span class="ico">🔔</span><span><strong>BÔNUS:</strong> Alertas Instantâneos <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($47 valor)</span></span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>Garantia de 60 dias</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Só restam 47 vagas Completo esta semana</p>""",
        'compare_title': 'Compare os dois planos',
        'compare_basic_th': 'Básico',
        'compare_complete_th': 'Completo',
        'compare_complete_gps': '<strong>Vitalício</strong>',
        'compare_complete_pdf': '<strong>Notarizado</strong>',
        'compare_complete_numbers': '<strong>Ilimitado</strong>',
        'compare_complete_support': 'Analista 1:1',
        'faq_moneyback_old': '<strong>7 dias para Básico</strong>, <strong>60 dias para Completo e Forense</strong>',
        'faq_moneyback_new': '<strong>7 dias para Básico</strong>, <strong>60 dias para Completo</strong>',
        'hpn_title': '\\u{1F512} Perfil escondido detectado',
        'hpn_body': 'Este número está mantendo a foto privada. Perfis escondidos tem <strong>3.4x mais chance</strong> de estarem escondendo conversas ativas. Completo é o plano que recupera mensagens <em>apagadas</em> e faz auditoria profunda nesses casos.',
        'hpn_cta': 'Ver por que Completo combina com esse caso \\u2192',
        'hpn_trust': '<strong>91%</strong> dos usuários com perfis OCULTOS escolhem <strong>Completo</strong> \\u2014 único tier com recuperação de mensagens apagadas',
        'closure_dg_old': '* 30 dias para Básico, 60 dias para Completo e Forense.',
        'closure_dg_new': '* 7 dias para Básico, 60 dias para Completo.',
    },
    'fr': {
        'basic_currency': '$',
        'tiers_sub': '<p class="tiers-sub">2 plans, 1 résultat : <strong>la vérité</strong>. Choisissez ce qui vous convient.</p>',
        'trust_bar': '<span><strong>73 %</strong> des utilisateurs ont choisi <strong>Complet</strong> cette semaine — le meilleur équilibre entre prix et réponses</span>',
        'basic_bonus_extra': '                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS :</strong> Kit Vérité (modèles et scripts)</span></li>',
        'complete_features_html': """                    <ul class="tier-features">
                        <li><span class="ico ico-ok">✅</span><span>Tout de Basique, <strong>plus :</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Messages supprimés <span class="dim">(<strong>À vie</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Récupération des notes vocales</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Alertes push en temps réel</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Historique GPS <span class="dim">(<strong>À vie</strong>)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Rapport PDF d'évidence — Certifié</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span><strong>Numéros illimités</strong></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Support chat prioritaire <span class="dim">(&lt;4 h)</span></span></li>
                        <li><span class="ico ico-ok">✅</span><span>Appel 1:1 avec analyste de cas</span></li>
                        <li><span class="ico ico-ok">✅</span><span>Accès réseau d'avocats</span></li>
                        <li class="bonus"><span class="ico">🎁</span><span><strong>BONUS :</strong> Kit Vérité (modèles et scripts)</span></li>
                        <li class="bonus"><span class="ico">📷</span><span><strong>BONUS :</strong> Espion Instagram <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($97 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">🎵</span><span><strong>BONUS :</strong> Espion TikTok <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($87 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">👻</span><span><strong>BONUS :</strong> Espion Snapchat <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">📍</span><span><strong>BONUS :</strong> Tracker GPS en temps réel <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($67 valeur)</span></span></li>
                        <li class="bonus"><span class="ico">🔐</span><span><strong>BONUS :</strong> Coffre-fort chiffré de preuves</span></li>
                        <li class="bonus"><span class="ico">🏆</span><span><strong>BONUS :</strong> Mises à jour VIP à vie</span></li>
                        <li class="bonus"><span class="ico">🔔</span><span><strong>BONUS :</strong> Alertes instantanées <span style="color:#22c55e;font-weight:700;font-size:11px;white-space:nowrap;">($47 valeur)</span></span></li>
                        <li><span class="ico ico-neutral">🛡️</span><span><strong>Garantie 60 jours</strong></span></li>
                    </ul>
                    <p class="tier-spots"><span class="dot"></span>Plus que 47 places Complet cette semaine</p>""",
        'compare_title': 'Comparez les deux plans',
        'compare_basic_th': 'Basique',
        'compare_complete_th': 'Complet',
        'compare_complete_gps': '<strong>À vie</strong>',
        'compare_complete_pdf': '<strong>Certifié</strong>',
        'compare_complete_numbers': '<strong>Illimité</strong>',
        'compare_complete_support': 'Analyste 1:1',
        'faq_moneyback_old': '<strong>7 jours pour Basique</strong>, <strong>60 jours pour Complet et Forensique</strong>',
        'faq_moneyback_new': '<strong>7 jours pour Basique</strong>, <strong>60 jours pour Complet</strong>',
        'hpn_title': '\\u{1F512} Profil caché détecté',
        'hpn_body': 'Ce numéro garde la photo de profil privée. Les profils cachés ont <strong>3,4x plus de chances</strong> de cacher des conversations actives. Complet est le plan qui récupère les messages <em>supprimés</em> et fait un audit approfondi pour ces cas.',
        'hpn_cta': 'Voir pourquoi Complet convient \\u2192',
        'hpn_trust': '<strong>91%</strong> des utilisateurs avec un profil CACHÉ choisissent <strong>Complet</strong> \\u2014 le seul niveau qui récupère les messages supprimés',
        'closure_dg_old': '* 30 jours pour Basique, 60 jours pour Complet et Forensique.',
        'closure_dg_new': '* 7 jours pour Basique, 60 jours pour Complet.',
    },
}


def detect_lang(filepath: Path) -> str:
    """Detecta o idioma a partir do path. Suporta /lang/cta-unified.html e /lang/light/cta-unified.html"""
    parts = filepath.parts
    folder = parts[-2]
    if folder == 'light':
        folder = parts[-3]
    mapping = {
        'ingles': 'en', 'mtz-en': 'en',
        'espanhol': 'es', 'mtz-es': 'es',
        'portugues': 'pt',
        'frances': 'fr',
    }
    if folder not in mapping:
        raise ValueError(f"Unknown folder: {folder} in path {filepath}")
    return mapping[folder]


# ===============================================================================
# TRANSFORMACOES
# ===============================================================================

def remove_forensic_card(html: str) -> tuple[str, bool]:
    """Remove o card forensic inteiro (do <div class="tier-card" data-tier="forensic" ate o </div> que fecha o card)."""
    # O card termina com </div> seguido de outro </div> (que fecha o tier-grid) ou outra abertura.
    # Pattern: comeca em '<div class="tier-card" data-tier="forensic"' e captura ate fechar o card.
    # O card tem estrutura: div > [icon, h3, p, anchor-wrap, save-wrap, tag, perday, ul, p?, button] > /div
    # Vou usar contagem de </div> implicita: comeca com a div externa e captura ate o </div> que fecha
    # essa div (que vem antes do </div> do tier-grid).
    # Como o HTML eh bem formatado com indentacao, uso isso a favor: o </div> que fecha o card
    # tem indentacao de 16 espacos no original.
    pattern = re.compile(
        r'\n\s*<div class="tier-card"[^>]*data-tier="forensic"[^>]*>.*?\n\s{16}</div>\n',
        re.DOTALL
    )
    new_html, n = pattern.subn('\n', html, count=1)
    return new_html, n > 0


def replace_complete_features(html: str, lang: str) -> tuple[str, bool]:
    """Substitui o <ul class="tier-features"> do card Complete pelo novo (com features absorvidas do Forensic)."""
    L = LANG[lang]

    # Encontra o card Complete e substitui o bloco features+button
    # Padrao: '<div class="tier-card recommended selected" data-tier="complete"' ... <ul class="tier-features">...</ul> ... <button>
    # Vou capturar do '<ul class="tier-features">' ate '</ul>' DENTRO do card complete.
    pattern = re.compile(
        r'(<div class="tier-card recommended selected" data-tier="complete"[^>]*>.*?)'
        r'<ul class="tier-features">.*?</ul>',
        re.DOTALL
    )

    def _repl(m):
        return m.group(1) + L['complete_features_html'].lstrip().rstrip()

    new_html, n = pattern.subn(_repl, html, count=1)
    return new_html, n > 0


def add_basic_bonus(html: str, lang: str) -> tuple[str, bool]:
    """Adiciona 1 bonus extra (Truth Toolkit) no card Basic, ANTES da garantia."""
    L = LANG[lang]
    bonus_line = L['basic_bonus_extra'] + '\n'

    # Encontra o card Basic e insere ANTES do <li ico-neutral>
    # Padrao: dentro do card data-tier="basic", encontra o item de garantia e insere ANTES dele
    # Captura: o conteudo do card basic ate o item da garantia
    pattern = re.compile(
        r'(<div class="tier-card" data-tier="basic"[^>]*>.*?<ul class="tier-features">.*?)'
        r'(\n\s*<li><span class="ico ico-neutral">🛡️</span>)',
        re.DOTALL
    )

    def _repl(m):
        return m.group(1) + '\n' + bonus_line.rstrip('\n') + m.group(2)

    new_html, n = pattern.subn(_repl, html, count=1)
    return new_html, n > 0


def update_compare_table(html: str, lang: str) -> tuple[str, bool]:
    """
    Atualiza a tabela "Compare the X plans":
    1. Titulo: "Compare the three plans" -> "Compare both plans"
    2. Remove a coluna Forensic (3 cols -> 2 cols, do <th>Forensic ao </tr> + cada linha tem 4 <td>: feature + basic + complete + forensic; remover o ultimo <td>)
    3. Atualiza valores do Complete: GPS Lifetime, Unlimited numbers, PDF Notarized
    """
    L = LANG[lang]
    changes = 0

    # 1. Titulo
    title_patterns = [
        ('Compare the three plans', L['compare_title']),
        ('Compara los tres planes', L['compare_title']),
        ('Compare os três planos', L['compare_title']),
        ('Comparez les trois plans', L['compare_title']),
        ('Comparez les 3 plans', L['compare_title']),
        ('Comparativa de los tres planes', L['compare_title']),
    ]
    for old, new in title_patterns:
        if old in html:
            html = html.replace(old, new, 1)
            changes += 1
            break

    # 2. Remove a coluna Forensic do <thead>
    # Pattern: <th ... >Forensic<br>...$147</span></th>
    th_pattern = re.compile(
        r'\s*<th[^>]*>\s*(?:Forensic|Forense|Forensique)\s*<br>\s*<span[^>]*>\s*\$147\s*</span>\s*</th>',
        re.DOTALL
    )
    new_html, n = th_pattern.subn('', html, count=1)
    if n > 0:
        html = new_html
        changes += 1

    # 3. Para cada <tr> do <tbody>, remove o ultimo <td> (que era a coluna Forensic).
    # Estrategia: localizar o <tbody>...</tbody> e em cada <tr>, remover o ultimo <td>
    tbody_match = re.search(r'(<tbody>)(.*?)(</tbody>)', html, re.DOTALL)
    if tbody_match:
        tbody_inner = tbody_match.group(2)
        # Para cada <tr>, removo o ultimo <td>...</td> antes de </tr>
        new_tbody = re.sub(
            r'<td[^>]*>[^<]*(?:<[^>]*>[^<]*</[^>]*>[^<]*)*</td>\s*</tr>',
            lambda m: '</tr>',
            tbody_inner,
            flags=re.DOTALL
        )
        # A regex acima eh agressiva. Vou usar abordagem mais segura:
        # Para cada <tr>...</tr>, encontrar todas as <td> e remover a ultima
        def strip_last_td(tr_match):
            tr_html = tr_match.group(0)
            # Acha todos os <td>...</td>
            tds = list(re.finditer(r'<td[^>]*>.*?</td>', tr_html, re.DOTALL))
            if len(tds) >= 2:
                last_td = tds[-1]
                # Remove o ultimo <td> + qualquer whitespace antes dele
                start = last_td.start()
                # Recua pra capturar whitespace
                while start > 0 and tr_html[start-1] in ' \t':
                    start -= 1
                return tr_html[:start] + tr_html[last_td.end():]
            return tr_html

        new_tbody = re.sub(r'<tr[^>]*>.*?</tr>', strip_last_td, tbody_match.group(2), flags=re.DOTALL)
        html = html[:tbody_match.start()] + tbody_match.group(1) + new_tbody + tbody_match.group(3) + html[tbody_match.end():]
        changes += 1

    # 4. Atualiza valores do Complete na tabela: GPS, PDF, Numbers
    # Pra cada linha relevante, o Complete agora tem o valor que era do Forensic.
    # Como ja removemos a coluna Forensic, agora o Complete eh a ULTIMA coluna.
    # Mas o conteudo dele ainda eh o antigo. Vou substituir os valores especificos:
    #   "30 days" (na linha GPS) do Complete -> "Lifetime"
    #   "3" (na linha Numbers) do Complete -> "Unlimited"
    #   "✓" (na linha PDF) do Complete -> "Notarized"

    # Usando contexto: a linha tem feature label + 2 <td> (Basic + Complete agora).
    # Padroes especificos por feature:
    # GPS history: <td ... background:rgba(34,197,94 ...)>30 days</td> ou similar
    # Pra ser robusto, vou usar substituicao no Complete column especificamente.
    # As linhas atualizadas mantem a celula Complete com background verde rgba(34,197,94,0.04)

    gps_patterns = [
        (r'(GPS history</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)30 days(</td>)',
         r'\1' + L['compare_complete_gps'] + r'\2'),
        (r'(Historial GPS</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)30 días(</td>)',
         r'\1' + L['compare_complete_gps'] + r'\2'),
        (r'(Histórico de GPS</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)30 dias(</td>)',
         r'\1' + L['compare_complete_gps'] + r'\2'),
        (r'(Historique GPS</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)30 jours(</td>)',
         r'\1' + L['compare_complete_gps'] + r'\2'),
    ]
    for pat, rep in gps_patterns:
        new_html = re.sub(pat, rep, html)
        if new_html != html:
            html = new_html
            changes += 1
            break

    # Numbers tracked: Complete = 3 -> Unlimited
    num_patterns = [
        (r'(Numbers tracked</td><td[^>]*>1</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)3(</td>)',
         r'\1' + L['compare_complete_numbers'] + r'\2'),
        (r'(Números rastreados</td><td[^>]*>1</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)3(</td>)',
         r'\1' + L['compare_complete_numbers'] + r'\2'),
        (r'(Números monitorados</td><td[^>]*>1</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)3(</td>)',
         r'\1' + L['compare_complete_numbers'] + r'\2'),
        (r'(Numéros suivis</td><td[^>]*>1</td><td[^>]*background:rgba\(34,197,94,0\.04\)[^>]*>)3(</td>)',
         r'\1' + L['compare_complete_numbers'] + r'\2'),
    ]
    for pat, rep in num_patterns:
        new_html = re.sub(pat, rep, html)
        if new_html != html:
            html = new_html
            changes += 1
            break

    # PDF Evidence Report: Complete = ✓ -> Notarized
    pdf_patterns = [
        (r'(PDF Evidence Report</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\);color:#22c55e;[^>]*>)✓(</td>)',
         r'\1' + L['compare_complete_pdf'] + r'\2'),
        (r'(Informe PDF[^<]*</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\);color:#22c55e;[^>]*>)✓(</td>)',
         r'\1' + L['compare_complete_pdf'] + r'\2'),
        (r'(Relatório PDF[^<]*</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\);color:#22c55e;[^>]*>)✓(</td>)',
         r'\1' + L['compare_complete_pdf'] + r'\2'),
        (r'(Rapport PDF[^<]*</td><td[^>]*>—</td><td[^>]*background:rgba\(34,197,94,0\.04\);color:#22c55e;[^>]*>)✓(</td>)',
         r'\1' + L['compare_complete_pdf'] + r'\2'),
    ]
    for pat, rep in pdf_patterns:
        new_html = re.sub(pat, rep, html)
        if new_html != html:
            html = new_html
            changes += 1
            break

    return html, changes > 0


def update_plan_locator(html: str) -> tuple[str, bool]:
    """Remove o <span> Forensic do plan-locator e ajusta o JS pra nao tentar atualizar plForensic."""
    changes = 0

    # 1. Remove o <span class="pl-tier"><span class="pl-tier-name">Forensic</span> <span id="plForensic">—</span></span>
    pat = re.compile(r'\s*<span class="pl-tier"><span class="pl-tier-name">Forensic</span> <span id="plForensic">—</span></span>\n')
    new_html, n = pat.subn('\n', html, count=1)
    if n > 0:
        html = new_html
        changes += 1

    # 2. JS: remover var f = document.getElementById('plForensic');
    pat2 = re.compile(r"\s*var f = document\.getElementById\('plForensic'\);\n")
    new_html, n = pat2.subn('\n', html, count=1)
    if n > 0:
        html = new_html
        changes += 1

    # 3. JS: remover ' || !f' do if (!b || !c || !f || !banner)
    new_html = html.replace('if (!b || !c || !f || !banner) return;', 'if (!b || !c || !banner) return;')
    if new_html != html:
        html = new_html
        changes += 1

    # 4. JS: remover f.textContent = fmt(147 * rate, ccy);
    pat4 = re.compile(r"\s*f\.textContent = fmt\(147 \* rate, ccy\);\n")
    new_html, n = pat4.subn('\n', html, count=1)
    if n > 0:
        html = new_html
        changes += 1

    return html, changes > 0


def update_js_maps(html: str) -> tuple[str, bool]:
    """Remove forensic dos JS maps: checkoutCodeMap, priceMap, tierMeta."""
    changes = 0

    # checkoutCodeMap: { basic: '...', complete: '...', forensic: '...' }
    new_html = re.sub(
        r"(window\.checkoutCodeMap = \{[^}]*?),\s*forensic:\s*'[^']*'(\s*\};)",
        r'\1\2',
        html
    )
    if new_html != html:
        html = new_html
        changes += 1

    # priceMap: { basic: 37, complete: 97, forensic: 147 }
    new_html = re.sub(
        r"(window\.priceMap = \{[^}]*?),\s*forensic:\s*\d+(\s*\};)",
        r'\1\2',
        html
    )
    if new_html != html:
        html = new_html
        changes += 1

    # tierMeta: ... forensic: { ... },\n        };
    new_html = re.sub(
        r",\s*\n\s*forensic:\s*\{[^}]*\}\s*(\n\s*\};)",
        r'\1',
        html
    )
    if new_html != html:
        html = new_html
        changes += 1

    return html, changes > 0


def update_hidden_popup(html: str, lang: str) -> tuple[str, bool]:
    """
    Atualiza HIDDEN_PROFILE_CTA_V1 pra recommendar Complete em vez de Forensic.
    Substitui:
    - Texto do dict[lang] (title, body, cta, trust) - troca Forensic por Complete
    - var forensicCard = ... -> var completeCard ja existe, removemos a logica do forensic
    - selectTier('forensic') -> selectTier('complete')
    """
    L = LANG[lang]
    changes = 0

    # 1. Substitui o trecho do dict que contem este idioma pra usar Complete
    # Pattern: en:{title:'...Forensic...',body:'...Forensic...',cta:'...Forensic...',trust:'...Forensic...'}
    # Vou substituir o objeto inteiro do idioma especifico
    lang_objs = {
        'en': r"en:\{[^}]*Forensic[^}]*\}",
        'es': r"es:\{[^}]*Forensic[^}]*\}",
        'pt': r"pt:\{[^}]*Forensic[^}]*\}",
        'fr': r"fr:\{[^}]*Forensic[^}]*\}",
    }

    new_objects = {
        'en': "en:{title:'%s',body:'%s',cta:'%s',trust:'%s'}" % (
            L['hpn_title'], L['hpn_body'], L['hpn_cta'], L['hpn_trust']
        ),
        'es': "es:{title:'%s',body:'%s',cta:'%s',trust:'%s'}" % (
            L['hpn_title'], L['hpn_body'], L['hpn_cta'], L['hpn_trust']
        ),
        'pt': "pt:{title:'%s',body:'%s',cta:'%s',trust:'%s'}" % (
            L['hpn_title'], L['hpn_body'], L['hpn_cta'], L['hpn_trust']
        ),
        'fr': "fr:{title:'%s',body:'%s',cta:'%s',trust:'%s'}" % (
            L['hpn_title'], L['hpn_body'], L['hpn_cta'], L['hpn_trust']
        ),
    }

    # Substitui TODAS as 4 entradas (en/es/pt/fr) pelo conteudo do idioma corrente
    # Pra simplificar, atualiza so a entrada do idioma corrente; outras ficam mas
    # nao serao usadas (o codigo le dict[lang] pelo lang do html).
    # Mas pra evitar texto orfao com "Forensic" nas outras linhas, atualizo todas
    # com a traducao apropriada.
    for ln in ['en', 'es', 'pt', 'fr']:
        L_ln = LANG[ln]
        new_obj = "%s:{title:'%s',body:'%s',cta:'%s',trust:'%s'}" % (
            ln, L_ln['hpn_title'], L_ln['hpn_body'], L_ln['hpn_cta'], L_ln['hpn_trust']
        )
        # Encontra a entrada antiga
        old_pat = re.compile(r"%s:\{title:'[^']*'[^}]*\}" % ln)
        m = old_pat.search(html)
        if m and 'Forensic' in m.group(0):
            html = html[:m.start()] + new_obj + html[m.end():]
            changes += 1

    # 2. Patch incremental do JS do popup (mais robusto que regex enorme):
    #    a) `if(completeCard){completeCard.classList.remove(...)...}` ->
    #       fortalece o Complete (add classes recommended-hidden, muda badge)
    #    b) Remove a linha do `var forensicCard=...` e seu bloco `if(forensicCard){...}`
    #    c) Troca `selectTier('forensic')` por `selectTier('complete')`
    #    d) Troca `recommended:'forensic'` por `recommended:'complete'`

    # (a) Substitui o bloco que ENFRAQUECIA o Complete por um que o FORTALECE
    weak_complete = (
        "if(completeCard){completeCard.classList.remove('recommended');"
        "completeCard.classList.remove('selected');}"
    )
    strong_complete = (
        "if(completeCard){completeCard.classList.add('recommended','selected','recommended-hidden');"
        "var b=completeCard.querySelector('.tier-badge');"
        "if(b){b.textContent='\\u2605 RECOMMENDED FOR YOU';b.classList.remove('pro');}}"
    )
    if weak_complete in html:
        html = html.replace(weak_complete, strong_complete)
        changes += 1

    # (b) Remove TUDO da linha do forensicCard — incluindo a linha inteira ate o final do `}}`
    forensic_block_pat = re.compile(
        r"\s*var forensicCard=pricing\.querySelector\('\[data-tier=\"forensic\"\]'\);"
        r"\s*if\(forensicCard\)\{forensicCard\.classList\.add\('recommended','selected','recommended-hidden'\);"
        r"var b=forensicCard\.querySelector\('\.tier-badge'\);"
        r"if\(b\)\{b\.textContent='[^']*';b\.classList\.remove\('pro'\);\}\}",
        re.DOTALL
    )
    new_html = forensic_block_pat.sub('', html, count=1)
    if new_html != html:
        html = new_html
        changes += 1

    # (c) selectTier('forensic') -> selectTier('complete')
    if "selectTier('forensic')" in html:
        html = html.replace("selectTier('forensic')", "selectTier('complete')")
        changes += 1

    # (d) recommended:'forensic' -> recommended:'complete'
    if "recommended:'forensic'" in html:
        html = html.replace("recommended:'forensic'", "recommended:'complete'")
        changes += 1

    return html, changes > 0


def update_faq_moneyback(html: str, lang: str) -> tuple[str, bool]:
    """Atualiza FAQ 'What if I'm not satisfied?' removendo mencao a Forensic."""
    L = LANG[lang]
    changes = 0

    if L['faq_moneyback_old'] in html:
        html = html.replace(L['faq_moneyback_old'], L['faq_moneyback_new'])
        changes += 1

    # Variantes possiveis com '&amp;' vs '&'
    if L['faq_moneyback_old'].replace('&amp;', '&') in html:
        html = html.replace(L['faq_moneyback_old'].replace('&amp;', '&'), L['faq_moneyback_new'])
        changes += 1

    # Closure guarantee dg-foot
    if L['closure_dg_old'] in html:
        html = html.replace(L['closure_dg_old'], L['closure_dg_new'])
        changes += 1

    return html, changes > 0


def update_tiers_sub_and_trust(html: str, lang: str) -> tuple[str, bool]:
    """Atualiza tiers-sub ('3 plans' -> '2 plans') e trust-bar."""
    L = LANG[lang]
    changes = 0

    # tiers-sub: substitui a linha inteira
    new_html = re.sub(
        r'<p class="tiers-sub">[^<]*<strong>[^<]*</strong>[^<]*</p>',
        L['tiers_sub'],
        html,
        count=1
    )
    if new_html != html:
        html = new_html
        changes += 1

    # trust-bar: substitui o <span> de dentro
    new_html = re.sub(
        r'(<div class="tier-trust-bar">\s*<span class="ttb-dot"></span>\s*)<span>.*?</span>(\s*</div>)',
        r'\1' + L['trust_bar'] + r'\2',
        html,
        count=1,
        flags=re.DOTALL
    )
    if new_html != html:
        html = new_html
        changes += 1

    return html, changes > 0


def update_css_grid(html: str) -> tuple[str, bool]:
    """Atualiza CSS .tier-grid pra usar 2 colunas no desktop em vez de 3."""
    changes = 0
    # Substitui repeat(3, 1fr) por repeat(2, 1fr)
    new_html = html.replace('grid-template-columns: repeat(3, 1fr)', 'grid-template-columns: repeat(2, 1fr)')
    if new_html != html:
        html = new_html
        changes += 1

    # Reduz max-width pra ficar bem com 2 cards
    new_html = html.replace(
        'grid-template-columns: repeat(2, 1fr);\n                align-items: stretch;\n                max-width: 1100px;',
        'grid-template-columns: repeat(2, 1fr);\n                align-items: stretch;\n                max-width: 820px;'
    )
    if new_html != html:
        html = new_html
        changes += 1

    return html, changes > 0


# ===============================================================================
# DRIVER
# ===============================================================================

def patch_file(filepath: Path) -> dict:
    """Aplica todas as transformacoes a um arquivo. Retorna dict com status."""
    text = filepath.read_text(encoding='utf-8')

    if MARKER in text:
        return {'path': str(filepath), 'status': 'skipped (already patched)', 'changes': []}

    lang = detect_lang(filepath)
    changes = []

    text, ok = remove_forensic_card(text);                changes.append(('remove_forensic_card', ok))
    text, ok = replace_complete_features(text, lang);     changes.append(('replace_complete_features', ok))
    text, ok = add_basic_bonus(text, lang);               changes.append(('add_basic_bonus', ok))
    text, ok = update_compare_table(text, lang);          changes.append(('update_compare_table', ok))
    text, ok = update_plan_locator(text);                 changes.append(('update_plan_locator', ok))
    text, ok = update_js_maps(text);                      changes.append(('update_js_maps', ok))
    text, ok = update_hidden_popup(text, lang);           changes.append(('update_hidden_popup', ok))
    text, ok = update_faq_moneyback(text, lang);          changes.append(('update_faq_moneyback', ok))
    text, ok = update_tiers_sub_and_trust(text, lang);    changes.append(('update_tiers_sub_and_trust', ok))
    text, ok = update_css_grid(text);                     changes.append(('update_css_grid', ok))

    # Adiciona marker no topo (linha 1)
    text = MARKER + '\n' + text

    filepath.write_text(text, encoding='utf-8')

    return {
        'path': str(filepath),
        'status': 'patched',
        'lang': lang,
        'changes': changes,
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: patch_2tier_v1.py <base_dir>")
        sys.exit(1)

    base = Path(sys.argv[1]).resolve()
    if not base.is_dir():
        print(f"ERROR: {base} is not a directory")
        sys.exit(1)

    files = sorted(list(base.glob('*/cta-unified.html')) + list(base.glob('*/light/cta-unified.html')))
    if not files:
        print(f"No cta-unified.html files found under {base}")
        sys.exit(1)

    print(f"\n=== Patching {len(files)} files under {base} ===\n")
    summary = {'patched': 0, 'skipped': 0, 'errors': 0}
    for f in files:
        try:
            res = patch_file(f)
            if res['status'].startswith('skipped'):
                print(f"  ⊘ {f.relative_to(base)}  -> {res['status']}")
                summary['skipped'] += 1
            else:
                applied = sum(1 for _, ok in res['changes'] if ok)
                total = len(res['changes'])
                print(f"  ✅ {f.relative_to(base)}  [lang={res['lang']}]  {applied}/{total} steps applied")
                for step, ok in res['changes']:
                    icon = '✓' if ok else '✗'
                    print(f"       {icon} {step}")
                summary['patched'] += 1
        except Exception as e:
            print(f"  ❌ {f.relative_to(base)}  -> ERROR: {e}")
            import traceback
            traceback.print_exc()
            summary['errors'] += 1

    print(f"\nSummary: {summary['patched']} patched, {summary['skipped']} skipped, {summary['errors']} errors")
    return 0 if summary['errors'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
