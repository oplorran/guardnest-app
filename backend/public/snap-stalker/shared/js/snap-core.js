/* ==========================================================================
   Snap Detect — núcleo do funil
   Reúne: cliente da API, estado (localStorage), dossiê determinístico,
   pessoas (rostos reais do Spotlight) e tracking (Pixel + CAPI + etapas).

   DOSSIÊ DETERMINÍSTICO é a espinha dorsal da credibilidade: todos os números
   nascem de uma seed do @username. O lead vê "127 snaps apagados" na análise e
   os MESMOS 127 no mapa, nos chats e no relatório. Número que muda entre telas
   destrói a percepção de ferramenta real.
   ========================================================================== */
(function (w) {
    'use strict';

    var API = (w.SNAP_API_URL || '') + '/api/snap';
    var LANG = w.SNAP_LANG || 'en';

    // ───────────────────────── util ─────────────────────────
    function qs(name) {
        return new URLSearchParams(w.location.search).get(name);
    }

    /**
     * Propaga query string (UTMs, fbclid, username) entre páginas do funil.
     * Faz merge por chave: concatenar as querystrings cruas duplicaria os
     * params a cada salto de página (?username=x&username=x&...) até inflar a
     * URL e sujar os params enviados ao checkout.
     */
    function carry(url) {
        var cur = w.location.search;
        if (!cur) return url;

        var hashIdx = url.indexOf('#');
        var hash = hashIdx > -1 ? url.slice(hashIdx) : '';
        var base = hashIdx > -1 ? url.slice(0, hashIdx) : url;

        var qIdx = base.indexOf('?');
        var path = qIdx > -1 ? base.slice(0, qIdx) : base;
        var own = new URLSearchParams(qIdx > -1 ? base.slice(qIdx + 1) : '');

        // Params já presentes na URL de destino vencem os herdados.
        new URLSearchParams(cur).forEach(function (val, key) {
            if (!own.has(key) && val !== '') own.set(key, val);
        });

        var out = own.toString();
        return path + (out ? '?' + out : '') + hash;
    }

    function visitorId() {
        var v = localStorage.getItem('snap_visitor_id');
        if (!v) {
            v = 'sv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
            localStorage.setItem('snap_visitor_id', v);
        }
        return v;
    }

    function cookie(name) {
        var m = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return m ? m[2] : null;
    }

    function getUTMs() {
        var p = new URLSearchParams(w.location.search);
        var saved = {};
        try { saved = JSON.parse(localStorage.getItem('snap_utms') || '{}'); } catch (e) {}
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
            if (p.get(k)) saved[k] = p.get(k);
        });
        try { localStorage.setItem('snap_utms', JSON.stringify(saved)); } catch (e) {}
        return saved;
    }

    function nowHHMM(offsetMin) {
        var d = new Date(Date.now() - (offsetMin || 0) * 60000);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    /** "02:14" fixo para narrativa de madrugada (hora sem data — indefensável de contestar). */
    function lateNightClock(rng) {
        var h = Math.floor(rng() * 4);          // 00..03
        var m = Math.floor(rng() * 60);
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }

    // ───────────────────────── estado ─────────────────────────
    var S = {
        get: function (k, def) {
            try {
                var v = localStorage.getItem('snap_' + k);
                return v === null ? def : JSON.parse(v);
            } catch (e) { return def; }
        },
        set: function (k, v) {
            try { localStorage.setItem('snap_' + k, JSON.stringify(v)); } catch (e) {}
        },
        del: function (k) { try { localStorage.removeItem('snap_' + k); } catch (e) {} }
    };

    function target() {
        return (qs('username') || S.get('username', '') || '').replace(/^@+/, '').toLowerCase();
    }

    // ───────────────────────── PRNG determinístico ─────────────────────────
    function hash(str) {
        var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (var i = 0; i < str.length; i++) {
            var ch = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        return (h1 ^ (h1 >>> 16)) >>> 0;
    }

    function mulberry(seed) {
        return function () {
            seed = (seed + 0x6D2B79F5) >>> 0;
            var t = seed;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    var ri = function (rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); };

    // ───────────────────────── dossiê ─────────────────────────
    function buildDossier(username) {
        var rng = mulberry(hash(username || 'anon'));
        rng(); rng();

        var deletedSnaps = ri(rng, 84, 312);
        var deletedChats = ri(rng, 12, 47);
        var vaultItems = ri(rng, 9, 61);        // "My Eyes Only"
        var intimateMedia = ri(rng, 8, 41);     // fotos sensíveis recuperadas
        var viewOnce = ri(rng, 5, 29);          // "view once" abertos
        var lateNight = ri(rng, 18, 96);
        var ghostMode = ri(rng, 4, 22);
        var topStreak = ri(rng, 47, 366);
        var newContacts = ri(rng, 3, 14);
        var snapsPerDay = ri(rng, 30, 140);
        var locations = ri(rng, 5, 9);
        var screenshots = ri(rng, 2, 19);
        var peakHour = lateNightClock(rng);
        var mutedContact = rng() < 0.72;

        // Score cresce com o que mais dói: apagados + madrugada + ghost mode.
        var suspicion = Math.min(97, 71
            + Math.floor(deletedSnaps / 40)
            + Math.floor(lateNight / 14)
            + Math.floor(ghostMode / 6));

        return {
            username: username,
            deletedSnaps: deletedSnaps,
            deletedChats: deletedChats,
            vaultItems: vaultItems,
            intimateMedia: intimateMedia,
            viewOnce: viewOnce,
            lateNight: lateNight,
            ghostMode: ghostMode,
            topStreak: topStreak,
            newContacts: newContacts,
            snapsPerDay: snapsPerDay,
            locations: locations,
            screenshots: screenshots,
            peakHour: peakHour,
            mutedContact: mutedContact,
            suspicion: suspicion,
            builtAt: Date.now()
        };
    }

    function dossier() {
        var u = target();
        var d = S.get('dossier', null);
        if (d && d.username === u) return d;
        d = buildDossier(u);
        S.set('dossier', d);
        return d;
    }

    // ───────────────────────── pessoas (suspeitos) ─────────────────────────
    // Nomes por gênero: o "suspeito" é sempre do gênero OPOSTO ao alvo (é o que
    // dispara o ciúme). Os avatares vêm do Spotlight real MAS entram borrados —
    // isso mata o risco de rosto não bater com o nome/gênero e ainda reforça o
    // paywall ("desbloqueie para ver quem é").
    var NAMES = {
        female: ['Ashley', 'Megan', 'Bri', 'Jess', 'Kayla', 'Nicole', 'Sam', 'Taylor', 'Chloe', 'Madi', 'Alexis', 'Jordan', 'Riley', 'Sierra', 'Paige', 'Hannah'],
        male: ['Tyler', 'Jake', 'Chris', 'Ryan', 'Dylan', 'Austin', 'Brandon', 'Kyle', 'Nate', 'Cody', 'Trey', 'Marcus', 'Devin', 'Shane', 'Blake', 'Logan']
    };

    function suspectGender() {
        var g = S.get('target_gender', '');
        if (g === 'male') return 'female';
        if (g === 'female') return 'male';
        return 'female';
    }

    // ───────────────────────── persona (respostas do quiz) ─────────────────────────
    // Espelhar o medo específico da pessoa converte muito mais que copy genérica.
    // 'child' NÃO usa moldura romântica (ciúme) — é segurança (quem fala com ele).
    var PERSONA = {
        partner: { rel: 'your partner', poss: 'their', mode: 'romantic', pron: 'they' },
        dating: { rel: 'the person you\'re seeing', poss: 'their', mode: 'romantic', pron: 'they' },
        ex: { rel: 'your ex', poss: 'their', mode: 'romantic', pron: 'they' },
        child: { rel: 'your child', poss: 'their', mode: 'safety', pron: 'they' }
    };

    function persona() {
        var q = S.get('quiz', {}) || {};
        var p = PERSONA[q.who] || PERSONA.partner;
        return {
            who: q.who || 'partner',
            rel: p.rel,
            poss: p.poss,
            pron: p.pron,
            mode: p.mode,
            isSafety: p.mode === 'safety'
        };
    }

    // ───────────────────────── mídia recuperada (fotos) ─────────────────────────
    // Acervo íntimo (borrado) já servido pelo funil do Instagram — reaproveitado
    // para não duplicar assets. Sempre do gênero OPOSTO ao alvo. Snapchat é o app
    // de foto que some ("view once"), então "snaps recuperados" é o item mais
    // nativo e cri­ível do funil.
    var MEDIA_BASE = '/insta-stalker/shared/imagens/';
    var MEDIA_POOL = {
        female: ['1mulher.jpg', '2mulher.jpg', '3mulher.jpg', '4mulher.jpg', '5mulher.jpg', '6mulher.jpg', '7mulher.jpg', '8mulher.jpg', '9mulher.jpg', '10mulher.jpg'],
        male: ['men1.jpg', 'men2.jpg', 'men3.jpg', 'men4.jpg', 'men5.jpg', 'men6.jpg', 'men7.jpg', 'men8.jpg']
    };
    var MEDIA_TAGS = ['VIEW ONCE', 'SAVED', 'SCREENSHOT', 'DELETED', 'MY EYES ONLY'];

    /**
     * Lista estável de mídia recuperada para o alvo. Determinística (mesmas fotos
     * em todas as telas) e do gênero oposto ao alvo.
     * @param {number} n
     * @returns {Array<{src,tag,vault,type}>}
     */
    function media(n) {
        n = n || 6;
        var g = suspectGender();
        var pool = (MEDIA_POOL[g] || MEDIA_POOL.female).slice();
        var rng = mulberry(hash('media|' + target()));
        for (var i = pool.length - 1; i > 0; i--) {
            var j = Math.floor(rng() * (i + 1));
            var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
        }
        var out = [];
        for (var k = 0; k < n; k++) {
            var vault = k % 4 === 0;
            out.push({
                src: MEDIA_BASE + pool[k % pool.length],
                tag: vault ? 'MY EYES ONLY' : MEDIA_TAGS[Math.floor(rng() * (MEDIA_TAGS.length - 1))],
                vault: vault,
                type: rng() < 0.28 ? 'video' : 'photo'
            });
        }
        return out;
    }

    // ───────────────────────── rival (terceira pessoa) ─────────────────────────
    // O lead digita o @ de quem suspeita. É a pergunta que ele mais quer responder
    // — e o "match" no relatório é o gancho mais forte do funil.
    function rival() {
        return (S.get('rival', '') || '').replace(/^@+/, '').toLowerCase();
    }

    /** Cruzamento determinístico alvo×rival: sempre "positivo" mas coerente. */
    function crossMatch() {
        var r = rival();
        if (!r) return null;
        var u = target();
        var rng = mulberry(hash('cross|' + u + '|' + r));
        rng(); rng();
        var d = dossier();
        // Streak entre os dois nunca passa do topStreak do alvo (consistência).
        var streak = Math.max(11, Math.min(d.topStreak, ri(rng, 40, d.topStreak)));
        return {
            handle: r,
            interactions: ri(rng, 28, 180),
            streak: streak,
            lastSnap: lateNightClock(rng),
            deletedWith: ri(rng, 3, 21),
            locationShared: rng() < 0.7,
            savedToVault: ri(rng, 1, 9)
        };
    }

    var _faces = null;
    function loadFaces() {
        if (_faces) return Promise.resolve(_faces);
        var cached = S.get('faces_cache', null);
        if (cached && cached.list && cached.list.length && (Date.now() - cached.ts) < 6 * 3600 * 1000) {
            _faces = cached.list;
            return Promise.resolve(_faces);
        }
        return fetch(API + '/faces?count=40')
            .then(function (r) { return r.json(); })
            .then(function (j) {
                _faces = (j && j.faces) || [];
                if (_faces.length) S.set('faces_cache', { list: _faces, ts: Date.now() });
                return _faces;
            })
            .catch(function () { _faces = []; return _faces; });
    }

    /**
     * Lista estável de "suspeitos" para o alvo atual.
     * @param {number} n quantos
     * @returns {Promise<Array>} [{ name, handle, avatar, blurred, streak, ... }]
     */
    function suspects(n) {
        n = n || 14;
        return loadFaces().then(function (faces) {
            var u = target();
            var rng = mulberry(hash('suspects|' + u));
            var g = suspectGender();
            var pool = NAMES[g].slice();
            var out = [];
            for (var i = 0; i < n; i++) {
                var name = pool.length ? pool.splice(Math.floor(rng() * pool.length), 1)[0] : NAMES[g][i % NAMES[g].length];
                var f = faces.length ? faces[Math.floor(rng() * faces.length)] : null;
                // Handle censurado: 3 primeiras letras + asteriscos (padrão que o
                // lead reconhece de "dado protegido" e que aumenta a curiosidade).
                var raw = f ? f.username : (name.toLowerCase() + ri(rng, 10, 99));
                var handle = raw.slice(0, 3) + '*'.repeat(Math.max(3, Math.min(7, raw.length - 3)));
                out.push({
                    name: name,
                    handle: handle,
                    avatar: f ? f.avatar : null,
                    streak: rng() < 0.45 ? ri(rng, 12, 340) : 0,
                    lastSnap: lateNightClock(rng),
                    deleted: ri(rng, 0, 9),
                    unread: rng() < 0.5 ? ri(rng, 1, 6) : 0,
                    online: rng() < 0.28,
                    suspicious: i < 5 || rng() < 0.3
                });
            }

            // Consistência com o dossiê: o "top contact" (topStreak) é citado na
            // análise, no mapa, na captura e no relatório. Se algum suspeito da
            // lista aparecesse com streak MAIOR que o topStreak, o lead veria a
            // contradição na hora — e a ferramenta viraria mentira aos olhos dele.
            var d = dossier();
            out.forEach(function (p) {
                if (p.streak >= d.topStreak) p.streak = Math.max(8, d.topStreak - 1 - Math.floor(rng() * 40));
            });
            out[0].streak = d.topStreak;
            return out;
        });
    }

    // ───────────────────────── API ─────────────────────────
    var api = {
        config: function () {
            if (api._cfg) return Promise.resolve(api._cfg);
            // `aff` vai junto: o backend devolve `aff_en` já traduzido para o
            // gateway escolhido. Código Paggins não existe na PerfectPay e
            // vice-versa, então o cta precisa do código certo para o destino.
            // O `aff` só vai no /aff: é o único lugar de tráfego de afiliado, e é
            // o servidor que traduz o código. Fora do /aff o config devolve o
            // gateway do painel e o checkout do produtor fica como era.
            var qs = '';
            try {
                var p = new URLSearchParams(w.location.search);
                if (String(w.location.pathname || '').indexOf('/aff/') === 0) {
                    var k = ['aff', 'afiliado', 'afil', 'ref', 'src'];
                    for (var i = 0; i < k.length; i++) {
                        if (p.get(k[i])) { qs = '?aff=' + encodeURIComponent(p.get(k[i])); break; }
                    }
                }
                if (!qs && String(w.location.pathname || '').indexOf('/aff/') === 0) {
                    var s = w.sessionStorage.getItem('aff_ref_session');
                    if (s) {
                        var j = JSON.parse(s);
                        if (j && j.value) qs = '?aff=' + encodeURIComponent(j.value);
                    }
                }
            } catch (e) {}
            return fetch(API + '/config' + qs).then(function (r) { return r.json(); })
                .then(function (j) { api._cfg = j; return j; })
                .catch(function () { return {}; });
        },
        profile: function (username) {
            return fetch(API + '/profile?username=' + encodeURIComponent(username))
                .then(function (r) { return r.json(); })
                .catch(function () { return { success: false }; });
        },
        geo: function (count) {
            return fetch(API + '/geo-locations?target=' + encodeURIComponent(target()) +
                '&lang=' + LANG + '&count=' + (count || 7))
                .then(function (r) { return r.json(); })
                .catch(function () { return { success: false, locations: [] }; });
        },
        snapcode: function (username) {
            return API + '/snapcode?username=' + encodeURIComponent(username);
        }
    };

    // ───────────────────────── tracking ─────────────────────────
    function eventId(prefix) {
        return (prefix || 'ev') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    }

    var track = {
        /** Inicializa o Pixel com o ID vindo do backend (nunca hardcoded no HTML). */
        init: function () {
            return api.config().then(function (cfg) {
                var pid = cfg.pixel_id_en;
                if (!pid || String(pid).indexOf('YOUR_') === 0) return;
                if (w.fbq) return;
                /* eslint-disable */
                !function (f, b, e, v, n, t, s) {
                    if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) };
                    if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
                    t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0];
                    s.parentNode.insertBefore(t, s)
                }(w, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
                /* eslint-enable */
                var em = S.get('email', null);
                w.fbq('init', pid, em ? { em: em } : {});
                track.fire('PageView');
            });
        },

        /** Dispara no Pixel E no CAPI com o MESMO event_id (Meta deduplica). */
        fire: function (name, params, userData) {
            var id = eventId(name.toLowerCase().slice(0, 3));
            try { if (w.fbq) w.fbq('track', name, params || {}, { eventID: id }); } catch (e) {}
            var ud = userData || {};
            var body = {
                event_name: name,
                event_id: id,
                event_time: Math.floor(Date.now() / 1000),
                event_source_url: w.location.href,
                language: LANG,
                custom_data: params || {},
                user_data: {
                    email: ud.email || S.get('email', null),
                    name: ud.name || S.get('name', null),
                    fbc: cookie('_fbc'),
                    fbp: cookie('_fbp'),
                    external_id: visitorId()
                }
            };
            try {
                fetch(API + '/capi', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                    keepalive: true
                });
            } catch (e) {}
            return id;
        },

        /** Marca a etapa alcançada (para o relatório de funil do admin). */
        step: function (name, extra) {
            var body = Object.assign({ visitor_id: visitorId(), step: name }, extra || {});
            var payload = JSON.stringify(body);
            try {
                if (navigator.sendBeacon) {
                    navigator.sendBeacon(API + '/step', new Blob([payload], { type: 'application/json' }));
                    return;
                }
            } catch (e) {}
            try {
                fetch(API + '/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true });
            } catch (e) {}
        },

        /** Grava/atualiza o lead. Chamado na busca e na captura de e-mail. */
        lead: function (extra) {
            var utms = getUTMs();
            var body = Object.assign({
                username_searched: target() || 'unknown',
                visitor_id: visitorId(),
                language: LANG,
                fbc: cookie('_fbc'),
                fbp: cookie('_fbp'),
                target_gender: S.get('target_gender', null),
                utm_source: utms.utm_source || null,
                utm_medium: utms.utm_medium || null,
                utm_campaign: utms.utm_campaign || null,
                utm_content: utms.utm_content || null,
                utm_term: utms.utm_term || null
            }, extra || {});
            return fetch(API + '/lead', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                keepalive: true
            }).then(function (r) { return r.json(); }).catch(function () { return null; });
        }
    };

    // ───────────────────────── export ─────────────────────────
    w.SnapCore = {
        API: API,
        LANG: LANG,
        qs: qs,
        carry: carry,
        visitorId: visitorId,
        nowHHMM: nowHHMM,
        state: S,
        target: target,
        dossier: dossier,
        rebuildDossier: function () { S.del('dossier'); return dossier(); },
        suspects: suspects,
        suspectGender: suspectGender,
        persona: persona,
        media: media,
        rival: rival,
        crossMatch: crossMatch,
        api: api,
        track: track,
        hash: hash,
        rng: function (seedStr) { return mulberry(hash(seedStr)); }
    };
})(window);
