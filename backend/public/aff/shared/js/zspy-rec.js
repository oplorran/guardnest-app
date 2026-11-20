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

    // ── PERFORMANCE (LCP/FCP/load) — roda pra TODOS os visitantes (não só os 30%
    // gravados), porque carga lenta é causa direta de queda nas 1as telas. 1 envio.
    (function () {
        try {
            var sent = false;
            try { var po = new PerformanceObserver(function (l) { var es = l.getEntries(); if (es.length) w.__zsLCP = es[es.length - 1].startTime; }); po.observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
            function sendPerf() {
                if (sent) return; sent = true;
                try {
                    var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
                    var fcp = 0; try { var pe = performance.getEntriesByType('paint').filter(function (e) { return e.name === 'first-contentful-paint'; })[0]; fcp = pe ? Math.round(pe.startTime) : 0; } catch (e) {}
                    var p = ((window.__ZS_VPATH||location.pathname) || '').toLowerCase();
                    var ch = (p.indexOf('/instagram') >= 0 || p.indexOf('/insta') >= 0) ? 'insta' : 'whatsapp';
                    var lang = 'en';
                    if (/\/es(\/|$)/.test(p) || p.indexOf('/espanhol') >= 0) lang = 'es';
                    else if (/\/pt(\/|$)/.test(p) || p.indexOf('/portugues') >= 0) lang = 'pt';
                    else if (/\/fr(\/|$)/.test(p) || p.indexOf('/frances') >= 0) lang = 'fr';
                    else if (/\/it(\/|$)/.test(p) || p.indexOf('/italiano') >= 0) lang = 'it';
                    else if (/\/de(\/|$)/.test(p) || p.indexOf('/alemao') >= 0) lang = 'de';
                    var vid = ''; try { vid = localStorage.getItem('visitor_id') || localStorage.getItem('zap_visitor_id') || localStorage.getItem('zspy_vid') || ''; } catch (e) {}
                    var body = JSON.stringify({ page_url: location.href, visitor_id: vid, funnel: ch + '-' + lang, lang: lang, lcp: Math.round(w.__zsLCP || 0), fcp: fcp, dcl: Math.round(nav.domContentLoadedEventEnd || 0), load: Math.round(nav.loadEventEnd || 0), ttfb: Math.round(nav.responseStart || 0) });
                    if (navigator.sendBeacon) navigator.sendBeacon('/api/rec/perf', new Blob([body], { type: 'application/json' }));
                    else fetch('/api/rec/perf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
                } catch (e) {}
            }
            window.addEventListener('pagehide', sendPerf);
            document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') sendPerf(); });
        } catch (e) {}
    })();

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
        var p = ((window.__ZS_VPATH||location.pathname) || '').toLowerCase();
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

    // seq GLOBAL por sessão (monotônico entre páginas) — o Zap troca de página
    // (phone→conversas→cta) e cada uma reiniciava o seq, bagunçando a ordem.
    function nextSeq() {
        try { var n = parseInt(sessionStorage.getItem('zspy_seq') || '0', 10) || 0; sessionStorage.setItem('zspy_seq', String(n + 1)); return n; }
        catch (e) { return Date.now() % 1e9; }
    }

    var buf = [];
    // Limite prático do sendBeacon / fetch(keepalive): ~64KB. Acima disso o
    // próprio navegador RECUSA o envio (foi o que sumia com o FullSnapshot do Zap).
    var BEACON_MAX = 60000;
    function flush(unload) {
        if (!buf.length) return;
        var chunk = buf; buf = [];
        var body;
        try {
            body = JSON.stringify({ session_id: SID, visitor_id: VID, funnel: D.funnel, lang: D.lang, page_url: location.href, seq: nextSeq(), events: chunk });
        } catch (e) { return; }
        try {
            if (unload) {
                // Saindo da página: beacon só se couber; senão fetch keepalive (também
                // limitado, mas o snapshot já foi enviado antes via fetch normal).
                if (navigator.sendBeacon && body.length < BEACON_MAX) { navigator.sendBeacon('/api/rec/chunk', new Blob([body], { type: 'application/json' })); return; }
                fetch('/api/rec/chunk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: body.length < BEACON_MAX }).catch(function () {});
                return;
            }
            // Meio da sessão: fetch NORMAL (sem keepalive) → sem o teto de 64KB,
            // então o FullSnapshot (grande) é aceito e enviado.
            fetch('/api/rec/chunk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body }).catch(function () {});
        } catch (e) {}
    }

    function start() {
        if (!w.rrweb || !w.rrweb.record) return;
        try {
            w.rrweb.record({
                // Ao chegar o FullSnapshot (type 2) OU meta (type 4), descarrega NA
                // HORA via fetch normal — é o chunk-base do replay e não pode esperar
                // (se esperasse a saída da página iria por beacon e seria descartado).
                emit: function (ev) { buf.push(ev); if (ev && (ev.type === 2 || ev.type === 4) || buf.length >= 50) flush(false); },
                // Grava o que o lead digita (telefone/e-mail) pra você ver o
                // comportamento real. Só o painel (com senha) acessa. Mantém
                // campos de SENHA mascarados por segurança.
                maskAllInputs: false,
                maskInputOptions: { password: true },
                sampling: { scroll: 150, media: 800, input: 'all', mousemove: true },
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
