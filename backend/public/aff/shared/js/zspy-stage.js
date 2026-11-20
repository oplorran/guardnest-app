/**
 * zspy-stage.js — TRACKING PADRONIZADO DE FUNIL (fonte única da verdade)
 * ======================================================================
 *
 * Um só módulo pros DOIS funis (Gram/Instagram e Zap/WhatsApp) e os 6 idiomas.
 * Substitui a colcha de retalhos (zapBeacon/_spyTrack/FunnelTracker/trackInstaStep)
 * por um ÚNICO beacon, com os MESMOS ids de estágio canônicos, gravando em
 * funnel_events via POST /api/t/event { event:<estagio>, funnel:"<insta|whatsapp>-<lang>" }.
 *
 * Estágios canônicos (aprovados): entrada, quiz_descobrir, quiz_genero,
 * quiz_invisivel, alvo, confirmacao, analise, previa, desbloqueio, captura,
 * oferta, plano, checkout. (compra vem do postback, não daqui.)
 *
 * Como dispara:
 *  - VIEW por página (no load), detectado pelo nome do arquivo — independe de idioma.
 *  - AÇÃO por ÂNCORA de código (id/função no onclick) — igual nos 6 idiomas.
 * Carregado via instagram-api.js (Gram) e funnel-tracker.js (Zap), que já estão
 * em todas as páginas. Idempotente (não dispara 2x o mesmo estágio por load).
 */
(function () {
    'use strict';
    if (window.__zspyStage) return; // guarda contra carga dupla
    window.__zspyStage = true;

    // Carrega o gravador de sessão (rrweb, self-hosted). Idempotente; ele mesmo
    // decide se grava (amostragem + só zapstalker). Não bloqueia nada.
    (function () {
        try {
            if (window.__zspyRecLoaded) return; window.__zspyRecLoaded = 1;
            var r = document.createElement('script');
            r.src = '/aff/shared/js/zspy-rec.js?v=zs1113'; r.async = true;
            (document.head || document.documentElement).appendChild(r);
        } catch (e) {}
    })();

    var EP = '/api/t/event';

    function path() { return ((window.__ZS_VPATH||location.pathname) || '').toLowerCase(); }

    function detectFunnel() {
        var p = path();
        if (p.indexOf('/instagram') !== -1 || p.indexOf('/insta-stalker') !== -1) return 'insta';
        return 'whatsapp';
    }

    function detectLang() {
        var p = path();
        if (p.indexOf('/ingles') !== -1 || p.indexOf('/en') !== -1) return 'en';
        if (p.indexOf('/espanhol') !== -1 || p.indexOf('/es') !== -1) return 'es';
        if (p.indexOf('/portugues') !== -1 || p.indexOf('/pt') !== -1) return 'pt';
        if (p.indexOf('/frances') !== -1 || p.indexOf('/fr') !== -1) return 'fr';
        if (p.indexOf('/italiano') !== -1 || p.indexOf('/it') !== -1) return 'it';
        if (p.indexOf('/alemao') !== -1 || p.indexOf('/de') !== -1) return 'de';
        return 'en';
    }

    var FUNNEL = detectFunnel();
    var LANG = detectLang();
    var KEY = FUNNEL + '-' + LANG;

    function vid() {
        try {
            var v = localStorage.getItem('visitor_id') || localStorage.getItem('zap_visitor_id') || localStorage.getItem('zspy_vid');
            if (!v) { v = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9); localStorage.setItem('zspy_vid', v); }
            return v;
        } catch (e) { return 'v_' + Date.now().toString(36); }
    }

    var fired = {};
    function fire(stage) {
        if (!stage || fired[stage]) return;
        fired[stage] = true;
        try {
            var body = JSON.stringify({
                event: stage, funnel: KEY, visitor_id: vid(),
                page_url: location.href, metadata: { std: 1, funnelChannel: FUNNEL, funnelLanguage: LANG }
            });
            if (navigator.sendBeacon) navigator.sendBeacon(EP, new Blob([body], { type: 'application/json' }));
            else fetch(EP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
        } catch (e) {}
    }

    // Nome do arquivo da página (sem .html). '/instagram/en/' => 'index'.
    function pageFile() {
        var seg = path().replace(/\/+$/, '').split('/').pop() || '';
        return seg.replace('.html', '') || 'index';
    }

    // ── VIEW por página (no load) ──
    function trackView() {
        var pg = pageFile();
        if (FUNNEL === 'insta') {
            if (pg === 'index' || pg === '') { fire('entrada'); fire('quiz_descobrir'); }
            else if (pg === 'analyzing') fire('analise');
            else if (pg === 'feed' || pg === 'direct') fire('previa');
            else if (pg === 'lead-capture') fire('captura_view');
            else if (pg === 'cta') fire('oferta');
        } else { // whatsapp
            if (pg === 'phone' || pg === 'index' || pg === '') fire('entrada');
            else if (pg === 'account') fire('captura_view');
            else if (pg === 'conversas') fire('previa');
            else if (pg === 'cta-unified' || pg === 'cta') fire('oferta');
        }
    }

    // ── AÇÃO por âncora (onclick/id) — delegação de clique ──
    // Mapas por funil: substring do onclick -> estágio; id do elemento -> estágio.
    var OC = (FUNNEL === 'insta') ? {
        quizNext: 'quiz_genero', pickGender: 'quiz_invisivel'
    } : {
        selectGender: 'quiz_genero', startSpy: 'alvo', startHacking: 'analise',
        handleLogin: 'captura', goToCTAPage: 'desbloqueio',
        selectTier: 'plano', purchaseTier: 'checkout'
    };
    var IDS = (FUNNEL === 'insta') ? {
        startBtn: 'alvo', confirmYes: 'confirmacao', lcUnlock: 'desbloqueio'
    } : {};

    function onClick(e) {
        try {
            var t = e.target && e.target.closest ? e.target.closest('button,[onclick],[data-plan],a') : null;
            if (!t) return;
            // id direto
            if (t.id && IDS[t.id]) fire(IDS[t.id]);
            // data-plan (Gram): botão de compra -> checkout
            if (FUNNEL === 'insta' && t.hasAttribute && t.hasAttribute('data-plan')) fire('checkout');
            // onclick por substring
            var oc = (t.getAttribute && t.getAttribute('onclick')) || '';
            if (oc) for (var k in OC) { if (oc.indexOf(k) !== -1) { fire(OC[k]); break; } }
        } catch (_e) {}
    }

    // Submit do form de captura do Gram (#lcForm) -> captura.
    function onSubmit(e) {
        try { if (FUNNEL === 'insta' && e.target && e.target.id === 'lcForm') fire('captura'); } catch (_e) {}
    }

    function boot() {
        // O index do Gram (quiz) tem tracker inline SÍNCRONO que dispara os
        // estágios de entrada no load (entrada, quiz_*, alvo, confirmacao) — o
        // zspy é async e perderia esses eventos de load. Para não duplicar, no
        // index do Gram o zspy não participa (o inline é a fonte única ali).
        if (FUNNEL === 'insta') {
            var pg0 = pageFile();
            if (pg0 === 'index' || pg0 === '') return;
        }
        trackView();
        document.addEventListener('click', onClick, true);
        document.addEventListener('submit', onSubmit, true);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();

    window.zspyStage = { fire: fire, key: KEY };
})();
