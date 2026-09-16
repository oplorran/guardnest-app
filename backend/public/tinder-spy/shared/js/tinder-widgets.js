/* ==========================================================================
   Tinder Detect — widgets de conversão
   Prova social, contador de espectadores, urgência com prazo COMPARTILHADO
   entre páginas, atividade ao vivo do alvo e exit-intent.

   Toasts usam a cidade REAL do visitante quando disponível ("someone in
   Dallas") — prova social local converte muito mais.
   ========================================================================== */
(function (w) {
    'use strict';

    var S = (w.TinderCore && w.TinderCore.state) || {
        get: function (k, d) { return d; }, set: function () {}
    };

    var NAMES = ['Michael', 'Jessica', 'David', 'Ashley', 'Chris', 'Amanda', 'Ryan', 'Sarah',
        'Kevin', 'Megan', 'Justin', 'Nicole', 'Brandon', 'Rachel', 'Tyler', 'Lauren',
        'Daniel', 'Sofia', 'Lucas', 'Emma', 'Mateo', 'Olivia', 'Liam', 'Mia'];
    var CITIES = ['Dallas', 'Miami', 'Chicago', 'London', 'Toronto', 'Sydney',
        'Madrid', 'Berlin', 'Paris', 'Dublin', 'Manchester', 'Melbourne',
        'Amsterdam', 'Lisbon', 'Auckland', 'Phoenix', 'Seattle', 'Denver'];

    function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

    // ───────────────────────── prova social (toasts) ─────────────────────────
    var TOAST_LINES = [
        '<b>{name}</b> from {city} just unlocked the full report',
        '<b>{name}</b> found <b>{n} active matches</b> they didn\'t know about',
        '<b>{name}</b> from {city} recovered <b>{n} deleted chats</b>',
        'Someone in <b>{city}</b> is running a Tinder scan right now',
        '<b>{name}</b> confirmed a hidden Tinder profile',
        '<b>{name}</b> from {city} caught <b>{n} late-night swipes</b>'
    ];

    function localCity() {
        var g = S.get('geo_city', null);
        if (!g || /your area|tu ciudad|sua cidade/i.test(g)) return rnd(CITIES);
        return g;
    }

    function toastStack() {
        var el = document.getElementById('tinderToasts');
        if (!el) {
            el = document.createElement('div');
            el.id = 'tinderToasts';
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
            .replace('{n}', 3 + Math.floor(Math.random() * 40));

        var t = document.createElement('div');
        t.className = 'toast';
        t.innerHTML = '<div style="width:30px;height:30px;border-radius:50%;background:var(--grad-135);display:grid;place-items:center;font-size:15px;flex-shrink:0">🔥</div>' +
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
        var el = document.getElementById(elId || 'tinderViewers');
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

    // ───────────────────────── atividade ao vivo do alvo ─────────────────────────
    function startLiveActivity(opts) {
        opts = opts || {};
        if (!w.TinderCore) return;
        var C = w.TinderCore;

        var EVENTS = [
            'It\u2019s a Match \u2014 someone new',
            '{n} people just liked you',
            'You Super Liked someone',
            'You have a new message',
            'Someone Super Liked you',
            'New right-swipes in the last hour'
        ];

        var bar = document.createElement('div');
        bar.className = 'live-activity';
        var host = document.querySelector('.phone') || document.body;
        var inPhone = !!(host && host.classList && host.classList.contains('phone'));
        bar.style.cssText = inPhone
            ? 'position:absolute;left:10px;right:10px;top:4px;bottom:auto;z-index:55;display:flex;justify-content:center;pointer-events:none'
            : 'position:fixed;left:0;right:0;bottom:64px;z-index:60;display:flex;justify-content:center;pointer-events:none;padding:0 12px';
        host.appendChild(bar);

        var u = C.target();
        var i = 0;
        function ping() {
            var line = EVENTS[i % EVENTS.length]
                .replace('{u}', u || 'them')
                .replace('{n}', 2 + Math.floor(Math.random() * 7));
            i++;
            var pill = document.createElement('div');
            pill.style.cssText = 'max-width:420px;width:100%;background:rgba(20,20,28,.94);border:1px solid rgba(255,88,100,.4);' +
                'border-radius:12px;padding:9px 13px;font-size:12.5px;font-weight:600;color:#fff;' +
                'box-shadow:0 8px 26px rgba(0,0,0,.5);opacity:0;transform:translateY(' + (inPhone ? '-8px' : '8px') + ');transition:opacity .35s,transform .35s;' +
                'display:flex;align-items:center;gap:8px';
            pill.innerHTML = '<i style="width:7px;height:7px;border-radius:50%;background:#ff5864;flex-shrink:0;animation:lpulse 1.4s infinite"></i>' +
                '<span>' + line + '</span>';
            bar.innerHTML = '';
            bar.appendChild(pill);
            requestAnimationFrame(function () { pill.style.opacity = '1'; pill.style.transform = 'translateY(0)'; });
            setTimeout(function () { pill.style.opacity = '0'; pill.style.transform = 'translateY(' + (inPhone ? '-8px' : '8px') + ')'; }, 4600);
        }

        if (!document.getElementById('lpulseKf')) {
            var st = document.createElement('style');
            st.id = 'lpulseKf';
            st.textContent = '@keyframes lpulse{0%{box-shadow:0 0 0 0 rgba(255,88,100,.55)}70%{box-shadow:0 0 0 7px rgba(255,88,100,0)}100%{box-shadow:0 0 0 0 rgba(255,88,100,0)}}';
            document.head.appendChild(st);
        }

        setTimeout(ping, opts.firstDelay || 3500);
        setInterval(ping, opts.interval || 11000);
    }

    // ───────────────────────── urgência (prazo compartilhado) ─────────────────────────
    function startUrgency(opts) {
        opts = opts || {};
        var minutes = opts.minutes || 10;
        var key = 'tinder_deadline';
        var deadline = parseInt(localStorage.getItem(key) || '0', 10);
        if (!deadline || isNaN(deadline) || deadline < Date.now() - 3600000) {
            deadline = Date.now() + minutes * 60000;
            localStorage.setItem(key, String(deadline));
        }

        var els = document.querySelectorAll('[data-tinder-timer]');
        function tick() {
            var left = Math.max(0, deadline - Date.now());
            var m = Math.floor(left / 60000);
            var s = Math.floor((left % 60000) / 1000);
            var txt = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
            for (var i = 0; i < els.length; i++) els[i].textContent = txt;
            if (left <= 0) {
                clearInterval(iv);
                // A copy promete que o relatório é apagado. Quando o contador
                // zera o grátis fecha de verdade: sem isso, quem esperava
                // descobria o blefe e a urgência perdia força na sessão toda.
                markFreeExpired();
                if (typeof opts.onExpire === 'function') opts.onExpire();
            }
        }
        tick();
        var iv = setInterval(tick, 1000);
        return { stop: function () { clearInterval(iv); } };
    }

    // ───────────────────────── prazo do conteúdo grátis ─────────────────────────
    // Espelha o que o funil de Instagram faz e que converte: o preview grátis
    // tem um prazo INVISÍVEL (nenhum contador na tela, pra não quebrar a
    // ilusão do app) e, quando ele estoura, o grátis fecha DE VERDADE — a flag
    // fica no localStorage e as telas grátis passam a jogar direto na oferta.
    var FREE_FLAG = 'tinder_free_expired';

    /** O preview grátis já foi encerrado neste aparelho? */
    function freeExpired() {
        try { return localStorage.getItem(FREE_FLAG) === '1'; } catch (e) { return false; }
    }

    function markFreeExpired() {
        try { localStorage.setItem(FREE_FLAG, '1'); } catch (e) {}
    }

    function clearFreePreview() {
        try {
            localStorage.removeItem('tinder_free_expired');
            localStorage.setItem('tinder_app_deadline', String(Date.now() + 10 * 60000));
        } catch (e) {}
    }

    /**
     * Prazo silencioso do preview grátis.
     * @param {{key?:string, minutes?:number, onExpire:Function}} opts
     */
    function startFreeBackstop(opts) {
        opts = opts || {};
        var key = opts.key || 'tinder_app_deadline';
        var minutes = opts.minutes || 10;
        var deadline;
        try {
            deadline = parseInt(localStorage.getItem(key) || '0', 10);
            if (!deadline || isNaN(deadline)) {
                deadline = Date.now() + minutes * 60000;
                localStorage.setItem(key, String(deadline));
            }
        } catch (e) { deadline = Date.now() + minutes * 60000; }

        var done = false;
        function tick() {
            if (done) return;
            if (deadline - Date.now() > 0) return;
            done = true;
            clearInterval(iv);
            markFreeExpired();
            if (typeof opts.onExpire === 'function') opts.onExpire();
        }
        tick();
        var iv = setInterval(tick, 1000);
    }

    /**
     * Trava do botão voltar: em vez de deixar sair do funil, empurra pra frente.
     * @param {string|Function} dest URL (ou função) pra onde mandar no voltar.
     */
    function startBackTrap(dest) {
        try {
            history.pushState({ tinderTrap: 1 }, '', w.location.href);
            w.addEventListener('popstate', function () {
                if (typeof dest === 'function') dest();
                else w.location.href = dest;
            });
        } catch (e) {}
    }

    // ───────────────────────── exit-intent ─────────────────────────
    function startExitIntent(opts) {
        opts = opts || {};
        var fired = false;
        var modal = document.getElementById(opts.modalId || 'tinderExitModal');
        if (!modal) return;

        function open() {
            if (fired) return;
            fired = true;
            modal.classList.add('on');
            if (w.TinderCore) w.TinderCore.track.fire('ViewContent', { content_name: 'exit_intent' });
        }

        document.addEventListener('mouseout', function (e) {
            if (!e.relatedTarget && e.clientY <= 6) open();
        });

        try {
            history.pushState({ tinderTrap: 1 }, '', w.location.href);
            w.addEventListener('popstate', function () {
                if (!fired) {
                    open();
                    history.pushState({ tinderTrap: 1 }, '', w.location.href);
                }
            });
        } catch (e) {}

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
        if (w.TinderCore && cfg.geo !== false) {
            w.TinderCore.api.geo(4).then(function (j) {
                if (j && j.geo && j.geo.city) S.set('geo_city', j.geo.city);
            });
        }
        if (cfg.toasts !== false) startToasts();
        if (cfg.viewers !== false) startViewers(cfg.viewersEl);
        if (cfg.liveActivity) startLiveActivity(typeof cfg.liveActivity === 'object' ? cfg.liveActivity : {});
        if (cfg.urgency) startUrgency(cfg.urgency);
        if (cfg.freeBackstop) startFreeBackstop(cfg.freeBackstop);
        if (cfg.backTrap) startBackTrap(cfg.backTrap);
        if (cfg.exit) startExitIntent(cfg.exit);
    }

    w.TinderWidgets = {
        init: init,
        toast: showToast,
        viewers: startViewers,
        liveActivity: startLiveActivity,
        urgency: startUrgency,
        exitIntent: startExitIntent,
        freeExpired: freeExpired,
        markFreeExpired: markFreeExpired,
        clearFreePreview: clearFreePreview,
        freeBackstop: startFreeBackstop,
        backTrap: startBackTrap
    };
})(window);
