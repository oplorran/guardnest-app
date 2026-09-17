/* ==========================================================================
   Tinder Detect — motor das páginas "dentro do Tinder do alvo"

   O funil deixou de ser um app único com 5 abas (app.html) e passou a seguir a
   sequência linear dos funis de WhatsApp e Instagram, que convertem:

       profile.html  →  lead-capture.html  →  matches.html  →  chat.html  →  cta.html
       (prova)          (e-mail)              (lista)           (conversa)     (oferta)

   Cada página é um HTML fino com a casca do app (faixa LIVE, appbar, tabbar) e
   UMA tela. Tudo que era comum ao app antigo mora aqui: cascata de fotos,
   bandeja de unlock, notificações do alvo, prazo invisível, trava de voltar,
   re-resolve do alvo e os renderizadores de perfil / matches / conversa.

   Depende de tinder-core.js e tinder-widgets.js (carregar antes).
   ========================================================================== */
(function (w) {
    'use strict';

    var C = w.TinderCore;
    var W = w.TinderWidgets;
    var $ = function (id) { return document.getElementById(id); };
    var cap = function (s) { return String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1); };
    var esc = function (s) { return String(s).replace(/[<>&"]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]; }); };

    // ───────────────────────── fluxo (pra onde cada porta leva) ─────────────
    function url(page, extra) {
        var t = C.target();
        return C.carry(page + '?ig=' + encodeURIComponent(t) + (extra ? '&' + extra : ''));
    }
    function leadCaptured() { return !!C.state.get('lead_captured', 0); }
    /** Lista de matches: exige e-mail antes (mesma ordem do funil de WhatsApp). */
    function matchesUrl() { return leadCaptured() ? url('matches.html') : url('lead-capture.html', 'next=matches'); }
    /** Qualquer "desbloquear": oferta — passando pelo e-mail se ainda não deu. */
    function unlockUrl() { return leadCaptured() ? url('cta.html') : url('lead-capture.html', 'next=cta'); }

    // ───────────────────────── fotos que nunca quebram ─────────────────────
    // Cascata de fontes (nosso proxy -> weserv -> URL crua -> wsrv) e, no fim, a
    // inicial do nome. Um hiccup de proxy não apaga o rosto.
    w.TIN_imgfail = function (img) {
        var cands = (img.getAttribute('data-cands') || '').split('|').filter(Boolean);
        var i = (parseInt(img.getAttribute('data-ci') || '0', 10) || 0) + 1;
        if (i < cands.length) { img.setAttribute('data-ci', String(i)); img.onerror = function () { w.TIN_imgfail(img); }; img.src = cands[i]; return; }
        img.onerror = null;
        img.src = C.fallbackAvatar(img.getAttribute('data-nm') || '');
    };
    function imgTag(urlFoto, name, cls) {
        var nm = String(name || '').replace(/"/g, '');
        var list = C.photoList(urlFoto);
        var first = list[0] || C.fallbackAvatar(name);
        return '<img class="' + (cls || '') + '" src="' + first + '"' +
            ' data-nm="' + nm + '" data-cands="' + list.join('|') + '" data-ci="0" onerror="TIN_imgfail(this)"' +
            ' referrerpolicy="no-referrer" alt="">';
    }

    // ───────────────────────── markup comum injetado ───────────────────────
    // Bandeja de unlock e notificação são iguais em toda página; injetar aqui
    // evita copiar 30 linhas de HTML em cada arquivo.
    function ensureSheet() {
        if ($('sheet')) return;
        var d = document.createElement('div');
        d.className = 'sheet'; d.id = 'sheet';
        d.innerHTML =
            '<div class="ov" onclick="TinderApp.closeSheet()"></div>' +
            '<div class="panel">' +
            '<div class="em">&#128274;</div>' +
            '<h3 id="sheetTitle">Unlock the full report</h3>' +
            '<p id="sheetMsg">Faces, names, every conversation and the recovered photos are one step away.</p>' +
            '<div class="sheetstats hidden" id="sheetStats">' +
            '<div class="ss"><b id="ssMatches">0</b><span>matches</span></div>' +
            '<div class="ss"><b id="ssChats">0</b><span>deleted chats</span></div>' +
            '<div class="ss"><b id="ssMedia">0</b><span>private photos</span></div>' +
            '</div>' +
            '<button class="btn pulse" onclick="TinderApp.goUnlock(\'sheet\')"><span id="sheetCta">Reveal everything now</span></button>' +
            '<div class="close" onclick="TinderApp.closeSheet()">Not now</div>' +
            '</div>';
        (document.querySelector('.phone') || document.body).appendChild(d);
    }
    function ensureNotif() {
        if ($('appNotif')) return;
        var d = document.createElement('div');
        d.className = 'appnotif'; d.id = 'appNotif';
        d.setAttribute('onclick', 'TinderApp.notifTap()');
        d.innerHTML =
            '<div class="nav"><img id="anAv" referrerpolicy="no-referrer" alt=""></div>' +
            '<div class="nbd"><div class="nt"><b id="anName">Match</b><span id="anWhen">now</span></div>' +
            '<div class="npv" id="anMsg"></div></div>' +
            '<span class="nlk">&#128274;</span>';
        (document.querySelector('.phone') || document.body).appendChild(d);
    }

    // ───────────────────────── estado da página ─────────────────────────────
    var ctx = null;

    function init(opts) {
        opts = opts || {};
        var handle = C.target();
        if (!handle) { location.replace('index.html'); return null; }

        // Grátis já fechou neste aparelho: nenhuma tela do app abre mais — cai
        // direto na oferta (ou no e-mail, se ainda não deu). Mesma regra do
        // funil de Instagram depois que o prazo estoura.
        if (W && W.freeExpired()) { location.replace(unlockUrl()); return null; }

        // Gate de e-mail (matches e chat): sem lead, volta pro lead-capture e
        // depois retoma exatamente esta página.
        if (opts.gate === 'lead' && !leadCaptured()) {
            location.replace(url('lead-capture.html', 'next=' + (opts.page || 'matches')));
            return null;
        }

        var D = C.dossier();
        var pers = C.persona();
        C.applyPronouns();
        var profile = C.targetProfile();

        ctx = {
            handle: handle, D: D, pers: pers, profile: profile, page: opts.page || 'app',
            photoCands: (profile.photoCandidates && profile.photoCandidates.length) ? profile.photoCandidates.slice() : [],
            wallHits: 0
        };

        ensureSheet();
        if (opts.notifs !== false) ensureNotif();

        // ── Tracking ──
        C.track.init();
        C.track.step(opts.step || ctx.page);
        C.track.fire('ViewContent', { content_name: 'tinder_' + ctx.page });
        try { C.track.lead(); } catch (e) {}

        paintIdentity();
        bindChrome(opts);

        // ── Máquina de pressão (espelha o funil de Insta) ──
        if (W) {
            W.init({
                toasts: false,
                viewers: false,
                // Pings de atividade do ALVO: reforça que a sessão é ao vivo.
                liveActivity: opts.liveActivity === false ? false : { firstDelay: 5000, interval: 13000 },
                // Prazo invisível compartilhado entre as páginas do app: quando
                // estoura, o grátis fecha de verdade e a pessoa cai na oferta.
                freeBackstop: {
                    key: 'tinder_app_deadline',
                    minutes: 10,
                    onExpire: function () { goUnlock('session_expired'); }
                },
                // Voltar não sai do funil: cada página decide pra onde empurra.
                backTrap: opts.backTrap || null
            });
        }

        if (opts.notifs !== false) agendaInterrupcoes(opts.notifDelays);

        // Robustez: sem foto do alvo ou sem os follows reais em cache, resolve de
        // novo (IG + WhatsApp + following) e avisa a página pra re-renderizar com
        // os dados reais. Cobre também recarregar direto numa página do meio.
        var hadSuspects = !!(((C.api.resolved() || {}).suspects) || []).length;
        if (!ctx.photoCands.length || !hadSuspects) {
            C.api.resolve(handle, C.phone()).then(function (r) {
                if (!r) return;
                ctx.profile = C.targetProfile();
                ctx.photoCands = (ctx.profile.photoCandidates && ctx.profile.photoCandidates.length) ? ctx.profile.photoCandidates.slice() : [];
                paintIdentity();
                if (typeof opts.onResolved === 'function') opts.onResolved(ctx);
            });
        }

        return ctx;
    }

    var FLAME = '/tinder-spy/shared/img/tinder-flame.svg';

    /** Zap/Gram: sem foto real o alvo não ganha rosto inventado — só shield/chama. */
    function setHasFace(ok) {
        if (!ctx) return;
        ctx.profile.hasPhoto = !!ok;
        var tag = document.querySelector('.foundtag');
        if (tag) {
            if (ok) {
                tag.classList.remove('warn');
                tag.innerHTML = '<i></i> TINDER ACCOUNT FOUND';
            } else {
                tag.classList.add('warn');
                tag.innerHTML = '<i></i> PROFILE HIDDEN';
            }
        }
        if ($('fbSub')) {
            $('fbSub').textContent = ok
                ? 'Same face. Hidden Tinder profile confirmed.'
                : 'Hidden profile \u00b7 higher suspicion detected.';
        }
        if ($('fbName')) $('fbName').textContent = ok ? ctx.profile.name + "'s" : cap(ctx.pers.poss);
        if ($('spyName')) $('spyName').textContent = ok ? ctx.profile.name + "'s" : ctx.pers.poss;
        if ($('profPhotoHead')) $('profPhotoHead').textContent = ok ? 'THEIR PHOTOS' : 'RECOVERED PHOTOS';
        if ($('paShareName')) $('paShareName').textContent = ok ? (ctx.profile.name + "'s") : ctx.pers.poss;
    }

    function hideTargetFace(img, shield) {
        if (img) {
            img.style.display = 'none';
            img.removeAttribute('src');
        }
        if (shield) shield.style.display = 'flex';
    }

    function paintTargetSlot(img, shield, flameIfEmpty) {
        if (!img) return;
        if (!ctx.photoCands.length) {
            if (flameIfEmpty) {
                img.style.display = '';
                img.classList.add('ph');
                img.src = FLAME;
                if (shield) shield.style.display = 'none';
            } else {
                hideTargetFace(img, shield);
            }
            return;
        }
        C.applyPhoto(img, ctx.photoCands, ctx.profile.name, function (ok) {
            if (ok) {
                img.style.display = '';
                img.classList.remove('ph');
                if (shield) shield.style.display = 'none';
                setHasFace(true);
            } else if (flameIfEmpty) {
                img.style.display = '';
                img.classList.add('ph');
                img.src = FLAME;
                if (shield) shield.style.display = 'none';
                setHasFace(false);
            } else {
                hideTargetFace(img, shield);
                setHasFace(false);
            }
        }, true);
    }

    /** Foto e nome do alvo em todos os pontos da casca (faixa LIVE, perfil, match). */
    function paintIdentity() {
        var p = ctx.profile;
        var hasCands = !!(ctx.photoCands && ctx.photoCands.length);
        setHasFace(hasCands);
        paintTargetSlot($('profPhoto'), $('profHidden'), false);
        paintTargetSlot($('matchMe'), null, true);
        var face = $('spyFace');
        if (face) {
            if (hasCands) {
                C.applyPhoto(face, ctx.photoCands, p.name, function (ok) { face.style.display = ok ? '' : 'none'; }, true);
            } else { face.style.display = 'none'; }
        }
        if ($('profName')) $('profName').textContent = p.name;
        if ($('profVerified')) $('profVerified').style.display = p.verified ? 'inline' : 'none';
    }

    // ───────────────────────── casca: appbar + tabbar ───────────────────────
    // As abas viraram LINKS entre páginas. "Chat" passa pelo gate de e-mail; o
    // deck (Swipe/Likes/Explore) segue vivo em app.html como aba secundária.
    var TAB_URLS = {
        discover: function () { return url('app.html'); },
        explore: function () { return url('app.html', 'tab=explore'); },
        likes: function () { return url('app.html', 'tab=likes'); },
        matches: function () { return matchesUrl(); },
        profile: function () { return url('profile.html'); }
    };
    function bindChrome(opts) {
        var tabs = document.querySelectorAll('.tabbar .tab');
        for (var i = 0; i < tabs.length; i++) {
            (function (t) {
                var k = t.getAttribute('data-tab');
                t.classList.toggle('on', k === (opts.tab || ctx.page));
                if (t.getAttribute('data-local') === '1') return; // a própria página trata
                t.addEventListener('click', function () {
                    if (k === (opts.tab || ctx.page)) return;
                    C.track.fire('ViewContent', { content_name: 'tab_' + k });
                    location.href = (TAB_URLS[k] || TAB_URLS.profile)();
                });
            })(tabs[i]);
        }
        var L = $('abLeft'), R = $('abRight');
        if (L && !L.getAttribute('data-local')) L.addEventListener('click', function () { location.href = TAB_URLS.profile(); });
        if (R && !R.getAttribute('data-local')) R.addEventListener('click', function () { location.href = TAB_URLS.likes(); });
        var ubar = $('unlockBtn');
        if (ubar && !ubar.getAttribute('onclick')) ubar.addEventListener('click', function () { goUnlock('ubar'); });
    }

    // ───────────────────────── unlock / bandeja ─────────────────────────────
    function goUnlock(reason) {
        C.track.fire('InitiateCheckout', { content_name: 'unlock_' + (reason || ctx.page) });
        location.href = unlockUrl();
    }
    function goMatches(reason) {
        C.track.fire('ViewContent', { content_name: 'to_matches_' + (reason || ctx.page) });
        location.href = matchesUrl();
    }
    // Cada batida na parede conta. A partir da terceira a bandeja para de
    // prometer e mostra o que já está recuperado — repetir a mesma frase em
    // toda recusa só ensinava a pessoa a ignorá-la.
    function openSheet(title, msg) {
        ctx.wallHits++;
        if (ctx.wallHits >= 3) {
            $('sheetTitle').textContent = 'You\u2019ve seen 12% of what we recovered';
            $('sheetMsg').textContent = 'Every face, name, message and photo is already sitting in '
                + ctx.pers.poss + ' report. Every door in this app leads to the same place.';
            $('sheetStats').classList.remove('hidden');
            $('ssMatches').textContent = ctx.D.matches;
            $('ssChats').textContent = ctx.D.deletedChats;
            $('ssMedia').textContent = ctx.D.intimateMedia;
            $('sheetCta').textContent = '\uD83D\uDD13 Open the full report';
        } else {
            if (title) $('sheetTitle').textContent = title;
            if (msg) $('sheetMsg').textContent = msg;
        }
        $('sheet').classList.add('show');
        C.track.fire('ViewContent', { content_name: 'wall_' + ctx.wallHits });
    }
    function closeSheet() { $('sheet').classList.remove('show'); }

    // ───────────────────────── interrupções: o alvo recebendo mensagem ──────
    var notifTimer = null, notifMatchIdx = -1;
    function hideNotif() {
        var el = $('appNotif'); if (el) el.classList.remove('show');
        if (notifTimer) { clearTimeout(notifTimer); notifTimer = null; }
    }
    function showNotif(m, idx, text, when) {
        var el = $('appNotif'); if (!el) return;
        notifMatchIdx = idx;
        C.applyPhoto($('anAv'), C.photoList(m.avatar), m.name);
        $('anName').textContent = m.name + ' \u00b7 new message';
        $('anWhen').textContent = when || 'now';
        $('anMsg').textContent = text;
        el.classList.add('show');
        try { if (navigator.vibrate) navigator.vibrate([18, 70, 18]); } catch (e) {}
        var dot = $('tabRedDot'); if (dot) dot.style.display = 'block';
        C.track.fire('ViewContent', { content_name: 'live_notif' });
        notifTimer = setTimeout(hideNotif, 7000);
    }
    // Tocar na notificação leva à conversa daquele match — passando pelo e-mail
    // se ainda não deu (a lista e o chat ficam atrás do gate).
    function notifTap() {
        hideNotif();
        if (notifMatchIdx >= 0 && leadCaptured()) location.href = url('chat.html', 'm=' + notifMatchIdx);
        else location.href = matchesUrl();
    }
    // Duas interrupções roteirizadas: a primeira com a curiosidade alta, a
    // segunda quando o interesse começa a cair — o momento em que ela ia embora.
    function agendaInterrupcoes(delays) {
        var pool = C.matches(12);
        var LINHAS = [
            'are you free tonight?',
            'don\u2019t text me here, use the other app',
            'i deleted the last ones, don\u2019t worry',
            'when are they out of the house?',
            'same place as last time?'
        ];
        var pares = delays || [[24000, 1], [62000, 2]];
        pares.forEach(function (par, idx) {
            setTimeout(function () {
                if (W && W.freeExpired()) return;
                var m = pool[par[1] % pool.length];
                if (!m) return;
                showNotif(m, par[1] % pool.length, LINHAS[(idx * 2) % LINHAS.length], idx === 0 ? 'now' : '1m ago');
            }, par[0]);
        });
    }

    // ═══════════════════════ PROFILE (o Tinder do alvo) ═══════════════════
    function renderProfile() {
        var profile = ctx.profile, D = ctx.D, pers = ctx.pers;
        $('profName').textContent = profile.name;
        setHasFace(!!profile.hasPhoto);
        if ($('profAge')) { $('profAge').textContent = ''; $('profAge').style.display = 'none'; }
        if ($('profVerified')) $('profVerified').style.display = profile.verified ? 'inline' : 'none';
        var here = C.placeLabel();
        if ($('profDist')) $('profDist').textContent = here;
        if ($('profRow')) $('profRow').innerHTML = '\uD83D\uDCCD ' + here;
        if (profile.online) { $('profOnline').style.display = 'flex'; }
        else { $('profOnline').innerHTML = '<span class="g" style="background:#f5b400"></span> Active ' + profile.lastActiveMin + 'm ago'; }
        $('piMatches').textContent = D.matches;
        $('piLikes').textContent = D.likesSent;
        $('piActive').textContent = profile.online ? 'now' : profile.lastActiveMin + 'm';
        // Bio real (puxada nos bastidores) = "é ele mesmo"; a frase sugestiva
        // vai embaixo, como a linha de abertura que ele "usa no Tinder".
        if (profile.bioIsReal) {
            $('profBio').innerHTML = '<div>' + esc(profile.bio) + '</div>' +
                '<div style="margin-top:8px;color:var(--hl,#ff4b6e);font-weight:600">\u201C' + esc(profile.hookLine) + '\u201D</div>' +
                '<div class="tiny" style="margin-top:6px;opacity:.7">Tinder bio \u00b7 identity confirmed</div>';
        } else {
            $('profBio').textContent = profile.bio;
        }
        $('profJob').textContent = profile.job;
        if (profile.school) { $('profSchoolWrap').style.display = 'inline'; $('profSchool').textContent = profile.school; }
        if (profile.gold) $('profGold').style.display = 'flex';
        $('profLooking').textContent = profile.lookingFor;
        var inches = Math.round((profile.heightCm || 170) / 2.54);
        var ft = Math.floor(inches / 12);
        var inn = inches % 12;
        var basics = [
            { i: '\uD83D\uDCCD', t: C.placeLabel() },
            { i: '\uD83D\uDCCF', t: ft + '\u2032' + inn + '\u2033' },
            { i: '\uD83D\uDDE3\uFE0F', t: profile.languages.join(', ') }
        ];
        $('profBasics').innerHTML = basics.map(function (b) {
            return '<div class="pbasic"><span class="bi">' + b.i + '</span> ' + b.t + '</div>';
        }).join('');
        var pi = $('profInterests'); pi.innerHTML = '';
        profile.interests.forEach(function (it, ix) {
            var el = document.createElement('div');
            el.className = 'pchip' + (ix === 0 ? ' hot' : '');
            el.textContent = it;
            pi.appendChild(el);
        });
        if (profile.matchedPrefs && profile.matchedPrefs.length) {
            $('profMatchedCard').style.display = 'block';
            $('profMatchedN').textContent = profile.matchedPrefs.length;
            $('profMatchedPills').innerHTML = profile.matchedPrefs.map(function (p) {
                return '<span class="pill"><span class="ck">\u2713</span> ' + p.replace(' \u2713', '') + '</span>';
            }).join(' ');
        }
        if (profile.anthem) { $('profAnthemT').textContent = profile.anthem.t; $('profAnthemA').textContent = profile.anthem.a; }
        if (profile.artists && profile.artists.length) {
            $('profArtists').innerHTML = profile.artists.map(function (a) {
                return '<div class="partist"><span class="cv">\u266B</span><span class="an">' + a + '</span><span class="sp">\u25CF Spotify</span></div>';
            }).join('');
        }
        if ($('paShareName')) $('paShareName').textContent = profile.hasPhoto ? (profile.name + "'s") : pers.poss;
        if ($('profPhotoHead')) $('profPhotoHead').textContent = profile.hasPhoto ? 'THEIR PHOTOS' : 'RECOVERED PHOTOS';
        // Passport — cidades onde também está ativo (prova de "encontros em viagem")
        var old = $('profPassport'); if (old) old.parentNode.removeChild(old);
        if (profile.passport && profile.passportCities && profile.passportCities.length) {
            var pcCard = document.createElement('div');
            pcCard.className = 'pcard'; pcCard.id = 'profPassport';
            pcCard.innerHTML = '<div class="h">\uD83C\uDF0D PASSPORT \u2014 ACTIVE IN OTHER CITIES</div>' +
                '<div class="bio">Also swiping in <b>' + profile.passportCities.join('</b> and <b>') + '</b> \u2014 not just nearby.</div>';
            var jc = $('profJobCard');
            jc.parentNode.insertBefore(pcCard, jc.nextSibling);
        }
        $('profPhotoN').textContent = profile.photoCount;
        var dots = $('profDots'); dots.innerHTML = '';
        for (var i = 0; i < profile.photoCount; i++) { var d = document.createElement('i'); if (i === 0) d.className = 'on'; dots.appendChild(d); }

        // Grade de fotos: as publicadas pelo alvo (reais, nítidas — "as fotos que
        // ele usa no Tinder") e depois as recuperadas (borradas, bloqueadas). As
        // reais só entram se o CDN entregar de fato — foto quebrada nesta tela
        // é pior que foto nenhuma.
        var pp = $('profPhotos'); pp.innerHTML = '';
        (profile.extraPhotos || []).forEach(function (src) {
            var el = document.createElement('div');
            el.className = 'pp';
            el.innerHTML = '<img src="' + src + '" referrerpolicy="no-referrer" alt=""><div class="lk">\uD83D\uDD12</div>';
            el.addEventListener('click', function () {
                openSheet('More photos locked', profile.hasPhoto
                    ? 'The rest of ' + pers.poss + ' profile photos are recovered in the report.'
                    : 'Photos recovered from ' + pers.poss + ' matches are sitting in the report.');
            });
            pp.appendChild(el);
        });
        C.preloadPhotos(profile.realPhotos || [], 4).then(function (fotos) {
            fotos.slice().reverse().forEach(function (src) {
                var el = document.createElement('div');
                el.className = 'pp real';
                el.innerHTML = '<img src="' + src + '" referrerpolicy="no-referrer" alt=""><div class="lk" style="background:rgba(34,214,123,.85)">\u2714</div>';
                el.addEventListener('click', function () { openSheet('Profile photo', 'This photo is live on ' + (profile.hasPhoto ? profile.name + "'s" : pers.poss) + ' Tinder profile right now.'); });
                pp.insertBefore(el, pp.firstChild);
            });
        });

        C.api.geo(6).then(function () {
            var city = C.placeLabel();
            if ($('profDist')) $('profDist').textContent = city;
            if ($('profRow')) $('profRow').innerHTML = '\uD83D\uDCCD ' + city;
            var pb = document.querySelector('#profBasics .pbasic');
            if (pb) pb.innerHTML = '<span class="bi">\uD83D\uDCCD</span> ' + city;
        });
    }

    // ═══════════════════════ MATCHES (lista de conversas) ═════════════════
    function renderMatches(onOpen) {
        var matchList = C.matches(12);
        var abrir = onOpen || function (m, i) { location.href = url('chat.html', 'm=' + i); };
        var nm = $('newMatches');
        if (nm) {
            nm.innerHTML = '';
            matchList.slice(0, 6).forEach(function (m, i) {
                var el = document.createElement('div');
                el.className = 'newface';
                var wave = m.superLike ? '\u2b50' : '\uD83D\uDC4B';
                el.innerHTML = '<div class="av">' + imgTag(m.avatar, m.name, '') +
                    (m.active ? '<span class="on"></span>' : '') +
                    '<span class="wave">' + wave + '</span></div>' +
                    '<div class="nm">' + m.name + '</div>';
                el.addEventListener('click', function () { abrir(m, i); });
                nm.appendChild(el);
            });
        }
        var ml = $('msgList'); ml.innerHTML = '';
        matchList.forEach(function (m, i) {
            var el = document.createElement('div');
            el.className = 'mrow';
            // A prévia da primeira conversa é o MESMO kicker que aparece
            // revelado dentro do chat — lista e conversa contam a mesma história.
            var preview = i === 0
                ? '<span class="vis" style="color:var(--ink-2)">' + C.freeReveal(m) + '</span>'
                : '<span class="blurtxt">' + (m.preview || 'hey, i saw your profile and\u2026') + '</span>';
            el.innerHTML =
                '<div class="av">' + imgTag(m.avatar, m.name, '') + (m.active ? '<span class="on"></span>' : '') + '</div>' +
                '<div class="bd"><div class="t1"><span class="nm">' + m.name + (m.verified ? ' <span style="color:#1f9cf0">\u2714</span>' : '') + '</span>' +
                '<span class="tm">' + m.lastMsg + '</span></div>' +
                '<div class="pv">' + preview + '</div></div>' +
                (m.unread ? '<span class="unread">' + m.unread + '</span>' : (i === 0 ? '<span class="newpill">NEW</span>' : ''));
            el.addEventListener('click', function () { abrir(m, i); });
            ml.appendChild(el);
        });
        return matchList;
    }

    // ═══════════════════════ CHAT (uma conversa) ══════════════════════════
    /**
     * @param {object} m         match (de C.matches)
     * @param {object} o         { freeSample: bool, freeFirst: number }
     */
    function renderChat(m, o) {
        o = o || {};
        var pers = ctx.pers;
        C.applyPhoto($('chatAv'), C.photoList(m.avatar), m.name);
        $('chatName').textContent = m.name + ', ' + m.age;
        var body = $('chatBody');
        var meta = C.chatMeta(m);
        body.innerHTML = '<div class="matchline">' + cap(pers.pron) + ' matched with <b>' + m.name + '</b> on ' + meta.matchedOn + '</div>' +
            '<div class="matchline"><b>' + meta.days + ' days</b> of conversation recovered &#183; ' + pers.pron + ' never deleted the account</div>' +
            '<div class="daydiv">YESTERDAY</div>';

        var msgs = C.chatMessages(m, !!o.freeSample, o.freeFirst || 0);
        var apagadas = 0, livres = 0;

        msgs.forEach(function (msg) {
            if (msg.dayBreak) {
                var dv = document.createElement('div');
                dv.className = 'daydiv';
                dv.textContent = 'TODAY';
                body.appendChild(dv);
            }
            var b = document.createElement('div');
            var side = msg.from === 'them' ? 'them' : 'match';
            if (msg.media) {
                b.className = 'bub ' + side + ' media';
                b.innerHTML = '<img src="' + msg.mediaSrc + '" referrerpolicy="no-referrer" alt=""><div class="lk">\uD83D\uDD12</div>';
                b.addEventListener('click', function () { openSheet('Private photo locked', 'Photos exchanged inside this chat are recovered in the report.'); });
            } else if (msg.audio) {
                var wave = '';
                for (var k = 0; k < 18; k++) { wave += '<i style="height:' + (5 + ((k * 7 + 4) % 15)) + 'px"></i>'; }
                b.className = 'bub ' + side + ' audio';
                b.innerHTML = '<span class="play">\u25B6</span><span class="wave">' + wave + '</span><span class="adur">' + msg.dur + '</span><span class="lk">\uD83D\uDD12</span>';
                b.addEventListener('click', function () { openSheet('Voice message locked', 'Recovered voice notes from this chat are unlocked in the full report.'); });
            } else if (!msg.blurred) {
                livres++;
                b.className = 'bub ' + side + ' free';
                b.textContent = msg.text;
            } else {
                b.className = 'bub ' + side + ' locked';
                b.innerHTML = '<span>' + msg.text + '</span><span class="lk">\uD83D\uDD12</span>';
                b.addEventListener('click', function () { openSheet('Message locked', 'Unlock to read every message in this conversation.'); });
            }
            body.appendChild(b);

            var t = document.createElement('div');
            t.className = 'tstamp ' + side;
            var extras = msg.time;
            if (msg.deleted) { apagadas++; extras += ' \u00b7 <span class="delmark">\uD83D\uDDD1 deleted \u00b7 recovered</span>'; }
            else if (msg.read && side === 'them') { extras += ' \u00b7 Read'; }
            t.innerHTML = extras;
            body.appendChild(t);
        });

        if (livres) {
            var flag = document.createElement('div');
            flag.className = 'freeflag';
            flag.textContent = '\u2713 ' + livres + ' message' + (livres > 1 ? 's' : '') + ' revealed free \u2014 the rest is locked';
            body.appendChild(flag);
        }
        if (apagadas) {
            var rec = document.createElement('div');
            rec.className = 'delbar';
            rec.innerHTML = '\uD83D\uDDD1 <b>' + apagadas + '</b> message' + (apagadas > 1 ? 's' : '')
                + ' in this chat were deleted after being read \u2014 recovered';
            body.appendChild(rec);
        }
        // App de mensagem abre na última mensagem, não na primeira.
        requestAnimationFrame(function () { body.scrollTop = body.scrollHeight; });
        C.track.fire('ViewContent', { content_name: 'chat_thread' });
        return { free: livres, deleted: apagadas };
    }

    w.TinderApp = {
        init: init,
        ctx: function () { return ctx; },
        url: url,
        matchesUrl: matchesUrl,
        unlockUrl: unlockUrl,
        leadCaptured: leadCaptured,
        imgTag: imgTag,
        cap: cap,
        paintIdentity: paintIdentity,
        goUnlock: goUnlock,
        goMatches: goMatches,
        openSheet: openSheet,
        closeSheet: closeSheet,
        notifTap: notifTap,
        renderProfile: renderProfile,
        renderMatches: renderMatches,
        renderChat: renderChat
    };
})(window);
