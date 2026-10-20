/**
 * zspy-rec.js — GRAVAÇÃO DE SESSÃO (self-hosted, motor rrweb)
 * ==========================================================
 * Grava a jornada REAL do lead (DOM, scroll, cliques, tempo) e envia em lotes
 * pro nosso backend (/api/rec/chunk). Nada vai pra terceiros. Blindado:
 *  - SÓ roda no host do produtor (zapstalker.com) — igual ao painel de funil;
 *  - AMOSTRAGEM por sessão (padrão 30%; override window.ZSPY_REC_SAMPLE);
 *  - inputs MASCARADOS (não guarda telefone/e-mail digitados);
 *  - carrega o rrweb do CDN e desiste em silêncio se falhar.
 * Carregado pelo zspy-stage.js (que já está em todas as páginas dos funis).
 */
(function (w) {
    'use strict';
    if (w.__zspyRec) return; w.__zspyRec = true;

    try { if (!/(^|\.)zapstalker\.com$/i.test(location.host)) return; } catch (e) { return; }

    var SAMPLE = (typeof w.ZSPY_REC_SAMPLE === 'number') ? w.ZSPY_REC_SAMPLE : 0.3;

    function sid() {
        try {
            var s = sessionStorage.getItem('zspy_sid');
            if (!s) { s = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('zspy_sid', s); }
            return s;
        } catch (e) { return 's_' + Date.now().toString(36); }
    }
    function sampledIn() {
        try {
            var v = sessionStorage.getItem('zspy_rec_on');
            if (v === null) { v = (Math.random() < SAMPLE) ? '1' : '0'; sessionStorage.setItem('zspy_rec_on', v); }
            return v === '1';
        } catch (e) { return Math.random() < SAMPLE; }
    }
    if (!sampledIn()) return;

    var SID = sid();
    var VID = (function () { try { return localStorage.getItem('visitor_id') || localStorage.getItem('zap_visitor_id') || localStorage.getItem('zspy_vid') || ''; } catch (e) { return ''; } })();

    function detect() {
        var p = (location.pathname || '').toLowerCase();
        var ch = (p.indexOf('/instagram') >= 0 || p.indexOf('/insta') >= 0) ? 'insta' : 'whatsapp';
        var lang = 'en';
        if (p.indexOf('/espanhol') >= 0 || /\/es(\/|$)/.test(p)) lang = 'es';
        else if (p.indexOf('/portugues') >= 0 || /\/pt(\/|$)/.test(p)) lang = 'pt';
        else if (p.indexOf('/frances') >= 0 || /\/fr(\/|$)/.test(p)) lang = 'fr';
        else if (p.indexOf('/italiano') >= 0 || /\/it(\/|$)/.test(p)) lang = 'it';
        else if (p.indexOf('/alemao') >= 0 || /\/de(\/|$)/.test(p)) lang = 'de';
        return { funnel: ch + '-' + lang, lang: lang };
    }
    var D = detect();

    var buf = [], seq = 0;
    function flush(useBeacon) {
        if (!buf.length) return;
        var chunk = buf; buf = [];
        var body;
        try {
            body = JSON.stringify({ session_id: SID, visitor_id: VID, funnel: D.funnel, lang: D.lang, page_url: location.href, seq: seq++, events: chunk });
        } catch (e) { return; }
        try {
            if (useBeacon && navigator.sendBeacon) { navigator.sendBeacon('/api/rec/chunk', new Blob([body], { type: 'application/json' })); return; }
            fetch('/api/rec/chunk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
        } catch (e) {}
    }

    function start() {
        if (!w.rrweb || !w.rrweb.record) return;
        try {
            w.rrweb.record({
                emit: function (ev) { buf.push(ev); if (buf.length >= 80) flush(false); },
                maskAllInputs: true,
                sampling: { scroll: 150, media: 800, input: 'last', mousemove: true },
                recordCanvas: false,
                collectFonts: false,
                inlineStylesheet: true
            });
            setInterval(function () { flush(false); }, 5000);
            window.addEventListener('pagehide', function () { flush(true); });
            document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(true); });

            // Eventos custom viram MARCADORES na timeline do player.
            function custom(tag, payload) { try { if (w.rrweb && w.rrweb.record && w.rrweb.record.addCustomEvent) w.rrweb.record.addCustomEvent(tag, payload || {}); } catch (e) {} }
            // Erros de JS (explicam travadas que a tela não mostra)
            window.addEventListener('error', function (ev) { custom('js_error', { msg: (ev && ev.message) || '', src: (ev && ev.filename) || '' }); });
            window.addEventListener('unhandledrejection', function (ev) { custom('js_error', { msg: 'promise: ' + ((ev && ev.reason && ev.reason.message) || (ev && ev.reason) || '') }); });
            // Rage click (frustração): 3+ cliques rápidos no mesmo ponto
            var lt = 0, lx = 0, ly = 0, cc = 0;
            document.addEventListener('click', function (e) {
                var t = Date.now();
                if (t - lt < 700 && Math.abs(e.clientX - lx) < 40 && Math.abs(e.clientY - ly) < 40) { cc++; if (cc >= 3) { custom('rage_click', { x: e.clientX, y: e.clientY }); cc = 0; } }
                else cc = 1;
                lt = t; lx = e.clientX; ly = e.clientY;
            }, true);
        } catch (e) {}
    }

    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/rrweb@1.1.3/dist/rrweb.min.js';
    s.async = true;
    s.onload = start;
    s.onerror = function () {};
    (document.head || document.documentElement).appendChild(s);
})(window);
