/**
 * Tinder Detect — motor compartilhado dos upsells.
 *
 * Cada upN/index.html só declara window.TINDER_OFFER e chama TinderUpsell.init().
 * Link e preço vêm de /api/tinder/config (TINDER_UPSELL_URL_N / _PRICE_N), então
 * trocar oferta não exige mexer no HTML.
 */
(function (w, d) {
    'use strict';

    var API = (w.TINDER_API_URL || '') + '/api/tinder';
    var TRACK_API = w.TINDER_API_URL || '';

    function qs(k) { return new URLSearchParams(w.location.search).get(k); }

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
     * Pronomes do alvo nos upsells.
     *
     * As páginas do funil já falam "his/her" desde o passo 1, mas os upsells
     * continuavam em "their/they" — as 7 telas onde o comprador acabou de pagar
     * e a linguagem deveria estar no auge. Os upsells não carregam o
     * tinder-core (66 KB por uma troca de palavra), então a versão enxuta mora
     * aqui: mesmo domínio, mesmo localStorage, mesma chave.
     */
    function pronomes() {
        var g = ls('tinder_target_gender', '');
        if (g === 'male') return { pron: 'he', poss: 'his', obj: 'him', be: 'is', contr: '\u2019s' };
        if (g === 'female') return { pron: 'she', poss: 'her', obj: 'her', be: 'is', contr: '\u2019s' };
        return null; // sem gênero declarado, "their" continua correto
    }

    function aplicaPronomes() {
        var p = pronomes();
        if (!p) return;
        function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
        var regras = [
            [/\btheir\b/g, p.poss], [/\bTheir\b/g, cap(p.poss)],
            [/\bthem\b/g, p.obj], [/\bThem\b/g, cap(p.obj)],
            [/\bthey[\u2019']re\b/g, p.pron + p.contr], [/\bThey[\u2019']re\b/g, cap(p.pron) + p.contr],
            [/\bthey are\b/g, p.pron + ' ' + p.be], [/\bThey are\b/g, cap(p.pron) + ' ' + p.be],
            [/\bthey\b/g, p.pron], [/\bThey\b/g, cap(p.pron)]
        ];
        var walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT, null);
        var no;
        while ((no = walker.nextNode())) {
            var t = no.nodeValue;
            if (!/\bthey|\btheir|\bthem/i.test(t)) continue;
            for (var r = 0; r < regras.length; r++) t = t.replace(regras[r][0], regras[r][1]);
            no.nodeValue = t;
        }
        // O <title> não é nó de texto do body, mas aparece na aba do navegador.
        for (var k = 0; k < regras.length; k++) d.title = d.title.replace(regras[k][0], regras[k][1]);
    }

    function identity() {
        return {
            email: qs('email') || qs('e') || ls('tinder_email', '') || ls('userEmail', ''),
            vid: qs('vid') || qs('visitorId') || ls('tinder_visitor_id', ''),
        };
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

    function dossier() {
        try {
            var raw = localStorage.getItem('tinder_dossier');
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
        return qs('ig') || qs('username') || ls('tinder_ig', '') || '';
    }

    var loadedAt = Date.now();

    function trackEvent(event, meta) {
        var id = identity();
        var body = {
            visitorId: id.vid || 'tinder_anon',
            event: event,
            page: w.location.pathname,
            funnelLanguage: 'en',
            funnelSource: 'tinder',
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

    function render(offer, cfg) {
        var meta = (cfg.upsells || []).filter(function (u) { return u.n === offer.n; })[0] || {};
        var price = meta.price || offer.price || 47;
        var anchor = offer.anchor || price * 3;

        d.getElementById('upPriceAnchor').textContent = money(anchor);
        d.getElementById('upPriceNow').textContent = money(price);

        var buy = d.getElementById('upBuy');
        var decline = d.getElementById('upDecline');
        var id = identity();

        var nextHref = withParams(offer.next, { email: id.email, vid: id.vid, ig: qs('ig') || target() || '' });
        decline.setAttribute('href', nextHref);
        decline.addEventListener('click', function () {
            trackEvent('tinder_upsell_' + offer.n + '_declined');
        });

        if (!meta.url) {
            var warn = d.getElementById('upPending');
            warn.style.display = '';
            warn.innerHTML = '<b>⚙️ Checkout pending</b><div class="tiny mt6">Set ' +
                '<span class="mono">TINDER_UPSELL_URL_' + offer.n + '</span> to activate this offer.</div>';
            buy.disabled = true;
            buy.textContent = 'Offer not configured yet';
            return;
        }

        var buyHref = withParams(meta.url, { email: id.email, vid: id.vid });
        buy.addEventListener('click', function () {
            buy.disabled = true;
            buy.textContent = 'Adding to your account…';
            trackEvent('tinder_upsell_' + offer.n + '_accepted', { value: price });
            if (w.fbq) w.fbq('track', 'InitiateCheckout', { value: price, currency: cfg.currency || 'USD' });
            w.location.href = buyHref;
        });
    }

    function init() {
        var offer = w.TINDER_OFFER || {};

        var slots = d.querySelectorAll('[data-dossier]');
        for (var i = 0; i < slots.length; i++) {
            var parts = slots[i].getAttribute('data-dossier').split('|');
            slots[i].textContent = num(parts[0], parseInt(parts[1], 10) || 0);
        }
        var handle = target();
        var handles = d.querySelectorAll('[data-target]');
        for (var j = 0; j < handles.length; j++) {
            handles[j].textContent = handle ? '@' + handle : 'Your target';
        }

        fetch(API + '/config')
            .then(function (r) { return r.json(); })
            .then(function (cfg) {
                initPixel(cfg.pixel_id_en);
                render(offer, cfg);
                trackEvent('tinder_upsell_' + offer.n + '_view');
            })
            .catch(function () {
                render(offer, { upsells: [] });
            });

        runScan(offer.scan, function () {
            trackEvent('tinder_upsell_' + offer.n + '_ready');
        });
    }

    w.TinderUpsell = { init: init, track: trackEvent, identity: identity, dossierNum: num };
})(window, document);
