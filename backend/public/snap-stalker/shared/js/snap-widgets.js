/* ==========================================================================
   Snap Detect — widgets de conversão
   Prova social, contador de espectadores, urgência com prazo COMPARTILHADO
   entre páginas (não reinicia a cada navegação) e exit-intent.

   Detalhe importante: os toasts usam a cidade REAL do visitante quando
   disponível ("someone in Dallas") — prova social local converte muito mais
   que nome de cidade genérica.
   ========================================================================== */
(function (w) {
    'use strict';

    var S = (w.SnapCore && w.SnapCore.state) || {
        get: function (k, d) { return d; }, set: function () {}
    };

    var NAMES = ['Michael', 'Jessica', 'David', 'Ashley', 'Chris', 'Amanda', 'Ryan', 'Sarah',
        'Kevin', 'Megan', 'Justin', 'Nicole', 'Brandon', 'Rachel', 'Tyler', 'Lauren'];
    var CITIES = ['Dallas', 'Phoenix', 'Miami', 'Chicago', 'Atlanta', 'Denver', 'Seattle',
        'Houston', 'Boston', 'Charlotte', 'Las Vegas', 'Portland'];

    function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

    // ───────────────────────── prova social (toasts) ─────────────────────────
    var TOAST_LINES = [
        '<b>{name}</b> from {city} just unlocked the full report',
        '<b>{name}</b> recovered <b>{n} deleted snaps</b>',
        '<b>{name}</b> from {city} found <b>{n} hidden locations</b>',
        'Someone in <b>{city}</b> is running a scan right now',
        '<b>{name}</b> unlocked the Snap Map history',
        '<b>{name}</b> from {city} found a <b>{n}-day streak</b> they didn\'t know about'
    ];

    // O endpoint de geo devolve um rótulo genérico ("Your area") quando não
    // consegue resolver o IP. Usar isso num toast ("Sarah from Your area")
    // destrói a prova social — nesse caso caímos numa cidade do pool.
    function localCity() {
        var g = S.get('geo_city', null);
        if (!g || /your area|tu ciudad|sua cidade/i.test(g)) return rnd(CITIES);
        return g;
    }

    function toastStack() {
        var el = document.getElementById('snapToasts');
        if (!el) {
            el = document.createElement('div');
            el.id = 'snapToasts';
            el.className = 'toast-stack';
            document.body.appendChild(el);
        }
        return el;
    }

    function showToast() {
        var stack = toastStack();
        if (stack.children.length > 1) stack.removeChild(stack.firstChild);

        var line = rnd(TOAST_LINES)
            .replace('{name}', rnd(NAMES))
            .replace('{city}', localCity())
            .replace('{n}', 20 + Math.floor(Math.random() * 260));

        var t = document.createElement('div');
        t.className = 'toast';
        t.innerHTML = '<div style="width:30px;height:30px;border-radius:50%;background:var(--snap-yellow);display:grid;place-items:center;font-size:15px;flex-shrink:0">👻</div>' +
            '<div class="tx">' + line + '<div class="tiny" style="margin-top:2px">' +
            (1 + Math.floor(Math.random() * 4)) + ' min ago · verified</div></div>';
        stack.appendChild(t);

        setTimeout(function () {
            t.style.transition = 'opacity .4s, transform .4s';
            t.style.opacity = '0';
            t.style.transform = 'translateY(10px)';
            setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 420);
        }, 5200);
    }

    function startToasts() {
        setTimeout(showToast, 6000);
        setInterval(showToast, 16000 + Math.floor(Math.random() * 9000));
    }

    // ───────────────────────── espectadores ao vivo ─────────────────────────
    function startViewers(elId) {
        var el = document.getElementById(elId || 'snapViewers');
        if (!el) return;
        var n = 280 + Math.floor(Math.random() * 190);
        el.textContent = n.toLocaleString('en-US');
        setInterval(function () {
            n += Math.floor(Math.random() * 11) - 5;
            if (n < 210) n = 210 + Math.floor(Math.random() * 20);
            if (n > 640) n = 620;
            el.textContent = n.toLocaleString('en-US');
        }, 4200);
    }

    // ───────────────────────── urgência (prazo compartilhado) ─────────────────────────
    /**
     * Countdown que sobrevive à navegação: o prazo fica no localStorage, então o
     * lead não "ganha" 10 minutos novos a cada página. Ao expirar, executa
     * onExpire (normalmente: mandar pro CTA).
     */
    function startUrgency(opts) {
        opts = opts || {};
        var minutes = opts.minutes || 10;
        var key = 'snap_deadline';
        var deadline = parseInt(localStorage.getItem(key) || '0', 10);
        if (!deadline || isNaN(deadline) || deadline < Date.now() - 3600000) {
            deadline = Date.now() + minutes * 60000;
            localStorage.setItem(key, String(deadline));
        }

        var els = document.querySelectorAll('[data-snap-timer]');
        function tick() {
            var left = Math.max(0, deadline - Date.now());
            var m = Math.floor(left / 60000);
            var s = Math.floor((left % 60000) / 1000);
            var txt = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
            for (var i = 0; i < els.length; i++) els[i].textContent = txt;
            if (left <= 0) {
                clearInterval(iv);
                if (typeof opts.onExpire === 'function') opts.onExpire();
            }
        }
        tick();
        var iv = setInterval(tick, 1000);
        return { stop: function () { clearInterval(iv); } };
    }

    // ───────────────────────── exit-intent ─────────────────────────
    /**
     * Dispara uma única vez por sessão. Desktop: mouse sai pelo topo.
     * Mobile: botão voltar (pushState trap) — o único gatilho confiável.
     */
    function startExitIntent(opts) {
        opts = opts || {};
        var fired = false;
        var modal = document.getElementById(opts.modalId || 'snapExitModal');
        if (!modal) return;

        function open() {
            if (fired) return;
            fired = true;
            modal.classList.add('on');
            if (w.SnapCore) w.SnapCore.track.fire('ViewContent', { content_name: 'exit_intent' });
        }

        document.addEventListener('mouseout', function (e) {
            if (!e.relatedTarget && e.clientY <= 6) open();
        });

        // Trap de voltar (mobile): empurra um estado extra e intercepta o popstate.
        try {
            history.pushState({ snapTrap: 1 }, '', w.location.href);
            w.addEventListener('popstate', function () {
                if (!fired) {
                    open();
                    history.pushState({ snapTrap: 1 }, '', w.location.href);
                }
            });
        } catch (e) {}

        // Inatividade longa também abre (sinal de hesitação).
        var idle = setTimeout(open, (opts.idleSeconds || 75) * 1000);
        ['click', 'scroll', 'keydown', 'touchstart'].forEach(function (ev) {
            w.addEventListener(ev, function () {
                clearTimeout(idle);
                idle = setTimeout(open, (opts.idleSeconds || 75) * 1000);
            }, { passive: true });
        });
    }

    // ───────────────────────── init ─────────────────────────
    function init(cfg) {
        cfg = cfg || {};
        // Guarda a cidade real (vinda do endpoint de geo) para os toasts.
        if (w.SnapCore && cfg.geo !== false) {
            w.SnapCore.api.geo(4).then(function (j) {
                if (j && j.geo && j.geo.city) S.set('geo_city', j.geo.city);
            });
        }
        if (cfg.toasts !== false) startToasts();
        if (cfg.viewers !== false) startViewers(cfg.viewersEl);
        if (cfg.urgency) startUrgency(cfg.urgency);
        if (cfg.exit) startExitIntent(cfg.exit);
    }

    w.SnapWidgets = {
        init: init,
        toast: showToast,
        viewers: startViewers,
        urgency: startUrgency,
        exitIntent: startExitIntent
    };
})(window);
