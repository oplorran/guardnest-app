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
        'Kevin', 'Megan', 'Justin', 'Nicole', 'Brandon', 'Rachel', 'Tyler', 'Lauren',
        'Daniel', 'Sofia', 'Lucas', 'Emma', 'Mateo', 'Olivia', 'Liam', 'Mia'];
    // Fallback global: o funil é acessado no mundo todo. A cidade real do IP é
    // usada quando resolve; este pool só entra quando o IP não resolve.
    var CITIES = ['Dallas', 'Miami', 'Chicago', 'London', 'Toronto', 'Sydney',
        'Madrid', 'Berlin', 'Paris', 'Dublin', 'Manchester', 'Melbourne',
        'Amsterdam', 'Lisbon', 'Auckland', 'Phoenix', 'Seattle', 'Denver'];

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

    // ───────────────────────── atividade ao vivo do alvo ─────────────────────────
    /**
     * Ticker fixo no topo que "pinga" eventos do alvo durante a sessão. Transforma
     * urgência abstrata ("compre logo") em urgência viva ("está acontecendo agora,
     * enquanto você hesita"). Os eventos são coerentes com o dossiê (mesmos números
     * do resto do funil) e nunca afirmam nada contestável.
     */
    function startLiveActivity(opts) {
        opts = opts || {};
        if (!w.SnapCore) return;
        var C = w.SnapCore;
        var D = C.dossier();
        var pers = C.persona();

        var EVENTS = pers.isSafety ? [
            '🟢 @{u} is active on Snapchat right now',
            '📸 {n} new snaps exchanged in the last hour',
            '💬 a new contact was just added',
            '📍 location shared with a contact moments ago',
            '🌙 late-night activity detected'
        ] : [
            '🟢 @{u} came online just now',
            '📸 {n} new snaps sent in the last hour',
            '🔥 streak updated with a hidden contact',
            '💬 a new contact was just added',
            '📍 location shared moments ago',
            '👻 Ghost Mode was toggled on'
        ];

        var bar = document.createElement('div');
        bar.className = 'live-activity';
        bar.style.cssText = 'position:fixed;left:0;right:0;bottom:64px;z-index:60;display:flex;justify-content:center;pointer-events:none;padding:0 12px';
        document.body.appendChild(bar);

        var u = C.target();
        var i = 0;
        function ping() {
            var line = EVENTS[i % EVENTS.length]
                .replace('{u}', u || 'them')
                .replace('{n}', 2 + Math.floor(Math.random() * 7));
            i++;
            var pill = document.createElement('div');
            pill.style.cssText = 'max-width:420px;width:100%;background:rgba(20,20,28,.94);border:1px solid rgba(255,59,92,.4);' +
                'border-radius:12px;padding:9px 13px;font-size:12.5px;font-weight:600;color:#fff;' +
                'box-shadow:0 8px 26px rgba(0,0,0,.5);opacity:0;transform:translateY(8px);transition:opacity .35s,transform .35s;' +
                'display:flex;align-items:center;gap:8px';
            pill.innerHTML = '<i style="width:7px;height:7px;border-radius:50%;background:#ff3b5c;flex-shrink:0;box-shadow:0 0 0 0 rgba(255,59,92,.6);animation:lpulse 1.4s infinite"></i>' +
                '<span>' + line + '</span>';
            bar.innerHTML = '';
            bar.appendChild(pill);
            requestAnimationFrame(function () { pill.style.opacity = '1'; pill.style.transform = 'translateY(0)'; });
            setTimeout(function () { pill.style.opacity = '0'; pill.style.transform = 'translateY(8px)'; }, 4600);
        }

        if (!document.getElementById('lpulseKf')) {
            var st = document.createElement('style');
            st.id = 'lpulseKf';
            st.textContent = '@keyframes lpulse{0%{box-shadow:0 0 0 0 rgba(255,59,92,.55)}70%{box-shadow:0 0 0 7px rgba(255,59,92,0)}100%{box-shadow:0 0 0 0 rgba(255,59,92,0)}}';
            document.head.appendChild(st);
        }

        setTimeout(ping, opts.firstDelay || 3500);
        setInterval(ping, opts.interval || 11000);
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
        if (cfg.liveActivity) startLiveActivity(typeof cfg.liveActivity === 'object' ? cfg.liveActivity : {});
        if (cfg.urgency) startUrgency(cfg.urgency);
        if (cfg.exit) startExitIntent(cfg.exit);
    }

    w.SnapWidgets = {
        init: init,
        toast: showToast,
        viewers: startViewers,
        liveActivity: startLiveActivity,
        urgency: startUrgency,
        exitIntent: startExitIntent
    };
})(window);
