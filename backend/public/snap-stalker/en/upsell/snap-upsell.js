/**
 * Snap Detect — motor compartilhado dos upsells.
 *
 * Cada upN/index.html só declara window.SNAP_OFFER e chama SnapUpsell.init().
 * Link e preço vêm de /api/snap/config (SNAP_UPSELL_URL_N / _PRICE_N), então
 * trocar oferta não exige mexer no HTML.
 */
(function (w, d) {
    'use strict';

    var API = (w.SNAP_API_URL || '') + '/api/snap';
    var TRACK_API = w.SNAP_API_URL || '';

    // ───────────────────────── util ─────────────────────────
    function qs(k) { return new URLSearchParams(w.location.search).get(k); }

    /**
     * Leitura tolerante do localStorage. O snap-core grava com JSON.stringify
     * (o e-mail fica como "\"a@b.com\""), enquanto chaves herdadas de outros
     * funis (_fbc, userEmail) são cruas. Ler sem desserializar mandaria aspas
     * literais para a URL do checkout.
     */
    function ls(k, fb) {
        try {
            var v = localStorage.getItem(k);
            if (v === null || v === '') return fb;
            try {
                var p = JSON.parse(v);
                return (typeof p === 'string' || typeof p === 'number') ? String(p) : v;
            } catch (e) { return v; }
        } catch (e) { return fb; }
    }

    function money(v) { return '$' + (Math.round(v * 100) / 100).toString().replace(/\.00$/, ''); }

    /**
     * Identidade do comprador. O 1-click da PerfectPay redireciona para uma URL
     * estática, então email/vid precisam viajar na query — sem isso a próxima
     * página perde o comprador quando o localStorage não sobrevive (navegador
     * in-app, ITP do iOS).
     */
    function identity() {
        return {
            email: qs('email') || qs('e') || ls('snap_email', '') || ls('userEmail', ''),
            vid: qs('vid') || qs('visitorId') || ls('snap_visitor_id', ''),
            // Código do afiliado da jornada. O upsell é outra cobrança no mesmo
            // checkout: sem propagar, a comissão morre no front.
            aff: qs('aff') || qs('afiliado') || qs('afil') || qs('ref') || qs('src') || affDaSessao(),
        };
    }

    /** Código do afiliado guardado pela página do funil (mesma aba). */
    function affDaSessao() {
        try {
            var raw = w.sessionStorage.getItem('aff_ref_session');
            if (raw) {
                var p = JSON.parse(raw);
                if (p && p.value) return p.value;
            }
        } catch (e) {}
        return ls('affiliateRef', '') || '';
    }

    function withParams(url, extra) {
        if (!url) return url;
        var hashIdx = url.indexOf('#');
        var hash = hashIdx > -1 ? url.slice(hashIdx) : '';
        var base = hashIdx > -1 ? url.slice(0, hashIdx) : url;
        var qIdx = base.indexOf('?');
        var path = qIdx > -1 ? base.slice(0, qIdx) : base;
        var p = new URLSearchParams(qIdx > -1 ? base.slice(qIdx + 1) : '');
        Object.keys(extra).forEach(function (k) {
            if (extra[k] && !p.has(k)) p.set(k, extra[k]);
        });
        var out = p.toString();
        return path + (out ? '?' + out : '') + hash;
    }

    /** Dossiê do funil principal, para os números do upsell casarem com o relatório. */
    function dossier() {
        try {
            var raw = localStorage.getItem('snap_dossier');
            if (raw) return JSON.parse(raw);
        } catch (e) { /* segue com fallback */ }
        return null;
    }

    function num(key, fallback) {
        var dz = dossier();
        var v = dz && dz[key];
        return (typeof v === 'number' && isFinite(v)) ? v : fallback;
    }

    function target() {
        return qs('username') || ls('snap_username', '') || '';
    }

    // ───────────────────────── tracking ─────────────────────────
    var loadedAt = Date.now();

    function trackEvent(event, meta) {
        var id = identity();
        var body = {
            visitorId: id.vid || 'snap_anon',
            event: event,
            page: w.location.pathname,
            funnelLanguage: 'en',
            funnelSource: 'snap',
            fbc: ls('_fbc', null),
            fbp: ls('_fbp', null),
            metadata: Object.assign({
                url: w.location.href,
                referrer: d.referrer,
                timeOnPage: Math.round((Date.now() - loadedAt) / 1000),
                upsellFlow: true,
                email: id.email || null,
            }, meta || {}),
        };
        try {
            fetch(TRACK_API + '/api/track', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                keepalive: true,
            }).catch(function () { });
        } catch (e) { /* tracking nunca deve quebrar a página */ }
    }

    function initPixel(pixelId) {
        if (!pixelId || pixelId.indexOf('YOUR_') === 0 || w.fbq) return;
        /* eslint-disable */
        !function (f, b, e, v, n, t, s) {
            if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) };
            if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
            t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t, s)
        }(w, d, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
        /* eslint-enable */
        var id = identity();
        var am = {};
        if (id.email) am.em = id.email.toLowerCase().trim();
        w.fbq('init', pixelId, am);
        w.fbq('track', 'PageView');
    }

    // ───────────────────────── overlay de varredura ─────────────────────────
    function runScan(scan, done) {
        var overlay = d.getElementById('upScan');
        var page = d.getElementById('upPage');
        if (!overlay || !scan || !scan.rows || !scan.rows.length) {
            if (overlay) overlay.style.display = 'none';
            if (page) page.classList.remove('veiled');
            done();
            return;
        }

        var fill = d.getElementById('upScanFill');
        var pct = d.getElementById('upScanPct');
        var host = d.getElementById('upScanRows');

        host.innerHTML = scan.rows.map(function (r) {
            return '<div class="up-scan-row"><span class="ic">' + r.icon + '</span>' +
                '<span class="nm">' + r.name + '</span><span class="st">—</span></div>';
        }).join('');
        var rows = host.querySelectorAll('.up-scan-row');

        var per = 900;
        var total = scan.rows.length * per + 500;
        var start = Date.now();

        (function tick() {
            var el = Date.now() - start;
            var p = Math.min(100, Math.round((el / total) * 100));
            fill.style.width = p + '%';
            pct.textContent = p + '%';

            scan.rows.forEach(function (r, i) {
                var openAt = i * per;
                var closeAt = openAt + per - 150;
                if (el >= openAt && el < closeAt && !rows[i].classList.contains('on') && !rows[i].classList.contains('done')) {
                    rows[i].classList.add('on');
                    rows[i].querySelector('.st').textContent = 'Scanning';
                }
                if (el >= closeAt && !rows[i].classList.contains('done')) {
                    rows[i].classList.remove('on');
                    rows[i].classList.add('done');
                    rows[i].querySelector('.st').textContent = r.result;
                }
            });

            if (el >= total) {
                overlay.classList.add('gone');
                if (page) page.classList.remove('veiled');
                setTimeout(function () { overlay.style.display = 'none'; }, 700);
                done();
                return;
            }
            requestAnimationFrame(tick);
        })();
    }

    // ───────────────────────── render ─────────────────────────
    function render(offer, cfg) {
        var meta = (cfg.upsells || []).filter(function (u) { return u.n === offer.n; })[0] || {};
        var price = meta.price || offer.price || 47;
        var anchor = offer.anchor || price * 3;

        d.getElementById('upPriceAnchor').textContent = money(anchor);
        d.getElementById('upPriceNow').textContent = money(price);

        var buy = d.getElementById('upBuy');
        var decline = d.getElementById('upDecline');
        var id = identity();

        // Decline sempre segue para a próxima etapa do funil. Nunca aponta para
        // o link de cobrança: "no thanks" não pode gerar venda.
        var nextHref = withParams(offer.next, { email: id.email, vid: id.vid, username: qs('username') || '' });
        // O código sobrevive ao "não obrigado" até a próxima etapa.
        if (id.aff) nextHref = withParams(nextHref, { aff: id.aff });
        decline.setAttribute('href', nextHref);
        decline.addEventListener('click', function () {
            trackEvent('snap_upsell_' + offer.n + '_declined');
        });

        if (!meta.url) {
            var warn = d.getElementById('upPending');
            warn.style.display = '';
            warn.innerHTML = '<b>⚙️ Checkout pending</b><div class="tiny mt6">Set ' +
                '<span class="mono">SNAP_UPSELL_URL_' + offer.n + '</span> to activate this offer.</div>';
            buy.disabled = true;
            buy.textContent = 'Offer not configured yet';
            return;
        }

        var buyHref = withParams(meta.url, { email: id.email, vid: id.vid });
        // Atribuição: `aff` na Paggins; `ref`+`src` na PerfectPay.
        if (id.aff) {
            try {
                var host = new URL(meta.url).hostname;
                if (/paggins\.com$/i.test(host)) {
                    buyHref = withParams(buyHref, { aff: id.aff });
                } else if (/(centerpag\.com|perfectpay\.com\.br)$/i.test(host)) {
                    buyHref = withParams(buyHref, { ref: id.aff, src: id.aff });
                }
            } catch (e) {}
        }
        buy.addEventListener('click', function () {
            buy.disabled = true;
            buy.textContent = 'Adding to your account…';
            trackEvent('snap_upsell_' + offer.n + '_accepted', { value: price });
            if (w.fbq) w.fbq('track', 'InitiateCheckout', { value: price, currency: cfg.currency || 'USD' });
            w.location.href = buyHref;
        });
    }

    // ───────────────────────── init ─────────────────────────
    function init() {
        var offer = w.SNAP_OFFER || {};

        // Números vindos do dossiê para o upsell falar do MESMO caso investigado.
        var slots = d.querySelectorAll('[data-dossier]');
        for (var i = 0; i < slots.length; i++) {
            var parts = slots[i].getAttribute('data-dossier').split('|');
            slots[i].textContent = num(parts[0], parseInt(parts[1], 10) || 0);
        }
        var handle = target();
        var handles = d.querySelectorAll('[data-target]');
        for (var j = 0; j < handles.length; j++) {
            handles[j].textContent = handle ? '@' + handle : 'Your target account';
        }

        fetch(API + '/config')
            .then(function (r) { return r.json(); })
            .then(function (cfg) {
                initPixel(cfg.pixel_id_en);
                render(offer, cfg);
                trackEvent('snap_upsell_' + offer.n + '_view');
            })
            .catch(function () {
                render(offer, { upsells: [] });
            });

        runScan(offer.scan, function () {
            trackEvent('snap_upsell_' + offer.n + '_ready');
        });
    }

    w.SnapUpsell = { init: init, track: trackEvent, identity: identity, dossierNum: num };
})(window, document);
