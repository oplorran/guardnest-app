/**
 * zspy-live.js — beacon de presença ("quem está no funil agora").
 * Injetado em TODA página de funil pelo live-inject (server). Não depende de
 * nada: manda { visitor_id, page_url, referrer, funnel? } pra /api/t/p no load,
 * a cada 15s enquanto a aba está visível, e avisa quando a pessoa sai
 * (pagehide / aba oculta). O servidor resolve host → funil, IP → cidade.
 *
 * O visitor_id segue a MESMA prioridade do zspy-stage.js, pra casar com os
 * eventos de etapa no feed do painel.
 */
(function () {
    'use strict';
    if (window.__zspyLive) return;
    window.__zspyLive = 1;

    var EP = '/api/t/p';
    var EVERY = 15000;

    function vid() {
        try {
            var v = localStorage.getItem('visitor_id') || localStorage.getItem('zap_visitor_id') || localStorage.getItem('zspy_vid');
            if (!v) { v = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9); localStorage.setItem('zspy_vid', v); }
            return v;
        } catch (e) {
            if (!window.__zspyLiveVid) window.__zspyLiveVid = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 9);
            return window.__zspyLiveVid;
        }
    }

    function send(extra) {
        try {
            var p = { visitor_id: vid(), page_url: location.href, referrer: document.referrer || '' };
            try { if (window.zspyStage && window.zspyStage.key) p.funnel = window.zspyStage.key; } catch (e) {}
            if (extra) for (var k in extra) p[k] = extra[k];
            var body = JSON.stringify(p);
            if (navigator.sendBeacon) {
                navigator.sendBeacon(EP, new Blob([body], { type: 'application/json' }));
            } else {
                fetch(EP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
            }
        } catch (e) {}
    }

    send({ enter: 1 });

    setInterval(function () {
        if (document.visibilityState !== 'hidden') send();
    }, EVERY);

    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') send(); else send({ hidden: 1 });
    });

    window.addEventListener('pagehide', function () { send({ leave: 1 }); });
})();
