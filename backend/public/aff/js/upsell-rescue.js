/**
 * Upsell Rescue (client) — v2
 *
 * Roda na página de obrigado e em todas as páginas upN/cuN dos funis Paggins.
 * Consulta /api/upsell/state?vid=… (mesma origem) e, quando o Paggins
 * "encerrou" o funil cedo demais (corrida da autorização) ou mandou o
 * comprador de volta pra um step já pago, leva ele pro PRÓXIMO step por conta
 * própria. O botão do próximo step usa o link fixo do Paggins, que cobra e
 * avança com o cookie de sessão (verificado 09/11).
 *
 * v2 — POLLING na thankyou: a autorização do cartão estrangeiro (Worldpay)
 * chega 2–6s DEPOIS de o Paggins jogar o comprador na thankyou. Uma consulta
 * única no load pegava `next:null` (webhook ainda não caiu) e o comprador
 * ficava preso. Agora, na thankyou, consultamos a cada POLL_MS por até
 * POLL_MAX_MS e avançamos no instante em que o webhook confirma. Nas páginas
 * upN/cuN (já-pago) uma checagem única basta — ali não há corrida.
 *
 * Regras:
 *  - thankyou: poll; assim que state.next existe → vai pro step next.
 *  - upN:      se N já está em state.paid → vai pro max(paid)+1 (ou thankyou).
 *  - Nunca redireciona sem vid, sem resposta OK, fora da janela, ou após
 *    8 saltos na mesma sessão (anti-loop). Qualquer erro → não faz nada.
 */
(function () {
    'use strict';
    var MAX_HOPS = 8, LAST = 7, TIMEOUT_MS = 4500;
    var POLL_MS = 1200, POLL_MAX_MS = 16000;

    var q; try { q = new URLSearchParams(location.search); } catch (e) { return; }
    var vid = q.get('vid') || q.get('sck') || '';
    if (!vid) { try { vid = localStorage.getItem('zs_vid') || localStorage.getItem('vid') || ''; } catch (e) {} }
    if (!/^[A-Za-z0-9_.-]{6,80}$/.test(vid)) return;

    var m = /\/upsell\/(up|cu)(\d)\/?/i.exec(location.pathname);
    var isThank = /\/upsell\/thankyou\/?/i.test(location.pathname);
    if (!m && !isThank) return;
    var curPrefix = m ? m[1].toLowerCase() : null;
    var curStep = m ? +m[2] : null;

    var hops = 0;
    try { hops = +(sessionStorage.getItem('zs_rescue_hops') || 0); } catch (e) {}
    if (hops >= MAX_HOPS) return;

    function track(ev, data) {
        try {
            var payload = JSON.stringify({ visitorId: vid, event: ev, page: location.pathname,
                metadata: Object.assign({ url: location.href, source: 'upsell-rescue' }, data || {}) });
            if (navigator.sendBeacon) navigator.sendBeacon(location.origin + '/api/track', new Blob([payload], { type: 'application/json' }));
            else fetch(location.origin + '/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true });
        } catch (e) {}
    }

    function targetUrl(prefix, step) {
        var base = location.pathname.replace(/\/upsell\/[^\/]+\/?.*$/, '/upsell/');
        var p = new URLSearchParams();
        q.forEach(function (v, k) {
            // acceptUrl/declineUrl são do step anterior — não podem ir junto.
            if (k === 'acceptUrl' || k === 'declineUrl' || k === 'cb' || k === 'rescue' || k === 'fbclid' || k === 'fbc' || k === 'fbp' || k === 'zs_fbc' || k === 'zs_fbp') return;
            p.append(k, v);
        });
        p.set('rescue', (isThank ? 'thankyou' : curPrefix + curStep) + '>' + prefix + step);
        var dest = step > LAST ? 'thankyou/' : prefix + step + '/';
        return location.origin + base + dest + '?' + p.toString().replace(/%7C/gi, '|');
    }

    function go(prefix, step, why) {
        try { sessionStorage.setItem('zs_rescue_hops', String(hops + 1)); } catch (e) {}
        var url = targetUrl(prefix, step);
        track('upsell_rescue', { from: isThank ? 'thankyou' : curPrefix + curStep, to: prefix + (step > LAST ? 'thankyou' : step), why: why });
        setTimeout(function () { location.replace(url); }, 60);
    }

    function fetchState() {
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timer = setTimeout(function () { try { ctrl && ctrl.abort(); } catch (e) {} }, TIMEOUT_MS);
        return fetch(location.origin + '/api/upsell/state?vid=' + encodeURIComponent(vid) + '&_=' + Date.now(),
              { credentials: 'omit', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
            .then(function (r) { clearTimeout(timer); return r.json(); })
            .catch(function () { clearTimeout(timer); return null; });
    }

    if (isThank) {
        // POLL: o webhook da cobrança pode chegar segundos depois do load.
        var started = Date.now(), polling = false;
        var poll = function () {
            if (polling) return; polling = true;
            fetchState().then(function (s) {
                polling = false;
                if (s && s.ok && s.enabled && s.next && s.next >= 1 && s.next <= LAST) {
                    go(s.prefix || 'up', s.next, 'thankyou_early');
                    return;
                }
                if (Date.now() - started < POLL_MAX_MS) setTimeout(poll, POLL_MS);
            });
        };
        poll();
        return;
    }

    // Página upN/cuN: checagem única — se este step já foi pago, pula o re-oferecimento.
    fetchState().then(function (s) {
        if (!s || !s.ok || !s.enabled) return;
        var paid = Array.isArray(s.paid) ? s.paid : [];
        var maxPaid = paid.length ? Math.max.apply(null, paid) : 0;
        if (curStep && paid.indexOf(curStep) !== -1) {
            var nxt = maxPaid + 1;
            // Só pula se o próximo ainda não foi visto (evita ping-pong).
            if (nxt > LAST || (Array.isArray(s.viewed) && s.viewed.indexOf(nxt) === -1)) go(curPrefix, nxt, 'already_paid');
        }
    });
})();
