/**
 * Liga o botão de 1-click ao produto da PerfectPay deste upsell
 * (TINDER_UPSELL_URL_N / TINDER_PPU_UP_N). O cloaker decide se o preço aparece;
 * o link só entra quando o produto existe.
 */
(function () {
    var n = window.TINDER_UP_N;
    if (!n) return;

    function paint(url, price) {
        var buys = document.querySelectorAll('.btn-mega');
        if (!url) {
            for (var i = 0; i < buys.length; i++) {
                buys[i].removeAttribute('href');
                buys[i].textContent = 'Checkout not configured yet';
            }
            return;
        }
        if (url.indexOf('upsell=true') === -1) {
            url += (url.indexOf('?') === -1 ? '?' : '&') + 'upsell=true';
        }
        window.__tdUpsellUrl = url;
        for (var b = 0; b < buys.length; b++) buys[b].href = url;
        var box = document.getElementById('qbx');
        if (box && price) {
            var spans = box.querySelectorAll('span');
            for (var s = 0; s < spans.length; s++) {
                var st = spans[s].getAttribute('style') || '';
                if (st.indexOf('42px') !== -1) spans[s].textContent = '$' + Math.round(price);
            }
        }
        if (document.body.getAttribute('data-up-customer') === '1') {
            var links = document.querySelectorAll('.decline-link');
            for (var d = 0; d < links.length; d++) links[d].href = url;
        }
    }

    var api = (window.TINDER_API_URL || '') + '/api/tinder/config';
    fetch(api, { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (cfg) {
            var list = (cfg && cfg.upsells) || [];
            var u = null;
            for (var i = 0; i < list.length; i++) if (list[i].n === n) u = list[i];
            paint(u && u.url, u && u.price);
        })
        .catch(function () { paint('', 0); });
})();
