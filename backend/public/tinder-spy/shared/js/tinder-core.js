/* ==========================================================================
   Tinder Detect — núcleo do funil
   Reúne: cliente da API, estado (localStorage), enriquecimento REAL do alvo
   (Instagram + WhatsApp), dossiê determinístico, matches e tracking.

   ENRIQUECIMENTO REAL: o alvo é identificado por @ do Instagram + número de
   WhatsApp. Puxamos nome e foto reais dos DOIS (endpoints já provados em
   produção) e usamos o cruzamento como âncora: "mesmo rosto/nome no IG e no
   WhatsApp -> identidade confirmada". A foto real vira a "foto do Tinder".

   DOSSIÊ DETERMINÍSTICO é a espinha dorsal da credibilidade: todos os números
   nascem de uma seed do @ do Instagram. "34 matches" na análise é o MESMO 34
   na tela de atividade, nos matches e no relatório.
   ========================================================================== */
(function (w) {
    'use strict';

    var API = (w.TINDER_API_URL || '') + '/api/tinder';
    var INSTA_API = (w.TINDER_API_URL || '') + '/api/insta';
    var WA_API = (w.TINDER_API_URL || '') + '/api/whatsapp-check';
    var LANG = w.TINDER_LANG || 'en';

    // ───────────────────────── util ─────────────────────────
    function qs(name) { return new URLSearchParams(w.location.search).get(name); }

    /** Propaga query string (UTMs, fbclid, ig, phone) entre páginas do funil. */
    function carry(url) {
        var cur = w.location.search;
        if (!cur) return url;
        var hashIdx = url.indexOf('#');
        var hash = hashIdx > -1 ? url.slice(hashIdx) : '';
        var base = hashIdx > -1 ? url.slice(0, hashIdx) : url;
        var qIdx = base.indexOf('?');
        var path = qIdx > -1 ? base.slice(0, qIdx) : base;
        var own = new URLSearchParams(qIdx > -1 ? base.slice(qIdx + 1) : '');
        new URLSearchParams(cur).forEach(function (val, key) {
            if (!own.has(key) && val !== '') own.set(key, val);
        });
        var out = own.toString();
        return path + (out ? '?' + out : '') + hash;
    }

    function visitorId() {
        var v = localStorage.getItem('tinder_visitor_id');
        if (!v) {
            v = 'tv_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
            localStorage.setItem('tinder_visitor_id', v);
        }
        return v;
    }

    function cookie(name) {
        var m = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return m ? decodeURIComponent(m[2]) : null;
    }

    /** Igual ao Zap: o clique do anúncio vira fbc mesmo antes do cookie do pixel. */
    function fbClickId() {
        var fbclid = '';
        try { fbclid = new URLSearchParams(w.location.search).get('fbclid') || ''; } catch (e) {}
        if (fbclid) {
            try { localStorage.setItem('tinder_fbclid', fbclid); } catch (e) {}
        } else {
            try { fbclid = localStorage.getItem('tinder_fbclid') || ''; } catch (e) {}
        }
        var existing = cookie('_fbc') || '';
        try { if (!existing) existing = localStorage.getItem('tinder_fbc') || ''; } catch (e) {}
        if (existing && (!fbclid || existing.indexOf(fbclid) !== -1)) {
            try { localStorage.setItem('tinder_fbc', existing); } catch (e) {}
            return existing;
        }
        if (fbclid) {
            var fbc = 'fb.1.' + Date.now() + '.' + fbclid;
            try { localStorage.setItem('tinder_fbc', fbc); } catch (e) {}
            return fbc;
        }
        return existing || null;
    }
    function fbBrowserId() {
        var fbp = cookie('_fbp');
        if (fbp) {
            try { localStorage.setItem('tinder_fbp', fbp); } catch (e) {}
            return fbp;
        }
        try { return localStorage.getItem('tinder_fbp') || null; } catch (e) { return null; }
    }

    function getUTMs() {
        var p = new URLSearchParams(w.location.search);
        var saved = {};
        try { saved = JSON.parse(localStorage.getItem('tinder_utms') || '{}'); } catch (e) {}
        // atk: token de anúncio. O checkout repassa tudo o que está aqui, e é o
        // atk que marca a venda como de tráfego pago nos upsells.
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'gbraid', 'wbraid', 'atk'].forEach(function (k) {
            if (p.get(k)) saved[k] = p.get(k);
        });
        try { localStorage.setItem('tinder_utms', JSON.stringify(saved)); } catch (e) {}
        return saved;
    }

    /* Afiliado da jornada atual.
     *
     * O checkout mandava src=tinderdetect sempre, e o src é o slot que a
     * PerfectPay usa pra atribuir a comissão: venda que chegava pelo link do
     * afiliado (?ref=PPA…) ia pro produtor. Guarda em sessionStorage, nunca em
     * localStorage, pra uma visita antiga de afiliado não roubar uma venda
     * futura do produtor. A chave é a mesma que o upsell-affiliate.js lê nas
     * páginas de upsell, então o 1-click também sai com o código dele. */
    var AFF_KEY = 'aff_ref_session';
    function affRef() {
        // Aceita o código em qualquer um dos parâmetros conhecidos: PPA é o
        // formato do PerfectPay, mas o afiliado Paggins (ex.: VINICI8087) também
        // precisa contar. Só o parâmetro importa aqui, não o formato.
        var v = String(qs('ref') || qs('aff') || qs('afiliado') || qs('afil') || '').trim();
        if (v) {
            var a = { value: v.toUpperCase(), paramName: /^PPA[0-9A-Z]{3,}$/i.test(v) ? 'ref' : 'aff' };
            var novo = true;
            try {
                var ja = JSON.parse(sessionStorage.getItem(AFF_KEY) || 'null');
                novo = !(ja && ja.value === a.value);
                sessionStorage.setItem(AFF_KEY, JSON.stringify(a));
            } catch (e) {}
            // Chegada pelo link do afiliado, uma vez por aba: é a visita que o
            // painel dele usa pra medir conversão.
            if (novo) {
                try {
                    var body = JSON.stringify({ visitor_id: visitorId(), page_url: w.location.href });
                    if (navigator.sendBeacon) navigator.sendBeacon(API + '/landing', new Blob([body], { type: 'application/json' }));
                    else fetch(API + '/landing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
                } catch (e) {}
            }
            return a;
        }
        try {
            var p = JSON.parse(sessionStorage.getItem(AFF_KEY) || 'null');
            if (p && p.value) return p;
        } catch (e) {}
        return null;
    }

    function nowHHMM(offsetMin) {
        var d = new Date(Date.now() - (offsetMin || 0) * 60000);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }

    /** Relógio da lista: sempre atrasado ≥14 min. Se caiu no dia anterior, "Yesterday". */
    function lastStamp(agoMin) {
        agoMin = Math.max(14, agoMin || 14);
        var then = new Date(Date.now() - agoMin * 60000);
        var now = new Date();
        if (then.toDateString() !== now.toDateString()) return 'Yesterday';
        return String(then.getHours()).padStart(2, '0') + ':' + String(then.getMinutes()).padStart(2, '0');
    }

    function agoForRow(rng, i) {
        if (i === 0) return 14 + Math.floor(rng() * 26);
        if (i === 1) return 42 + Math.floor(rng() * 48);
        if (i < 6) return 95 + Math.floor(rng() * 140);
        if (i < 12) return 210 + Math.floor(rng() * 180);
        if (i < 18) return 400 + Math.floor(rng() * 220);
        return 720 + Math.floor(rng() * 700);
    }

    function lateNightClock(rng) {
        var h = Math.floor(rng() * 4);
        var m = Math.floor(rng() * 60);
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }

    // ───────────────────────── estado ─────────────────────────
    var S = {
        get: function (k, def) {
            try {
                var v = localStorage.getItem('tinder_' + k);
                return v === null ? def : JSON.parse(v);
            } catch (e) { return def; }
        },
        set: function (k, v) {
            try { localStorage.setItem('tinder_' + k, JSON.stringify(v)); } catch (e) {}
        },
        del: function (k) { try { localStorage.removeItem('tinder_' + k); } catch (e) {} }
    };

    /** @ do Instagram = identificador primário do alvo. */
    function target() {
        return (qs('ig') || qs('username') || S.get('ig', '') || '').replace(/^@+/, '').toLowerCase();
    }
    function phone() {
        return String(qs('phone') || S.get('phone', '') || '').replace(/\D/g, '');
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
    function buildDossier(handle) {
        var rng = mulberry(hash(handle || 'anon'));
        rng(); rng();

        var matches = ri(rng, 22, 36);
        var likesSent = ri(rng, 140, 920);      // swipes p/ a direita
        var passes = ri(rng, 220, 1500);         // swipes p/ a esquerda (nope)
        var superLikes = ri(rng, 1, 14);
        var activeChats = ri(rng, 3, 12);        // conversas em andamento
        // Sempre menos que o total de matches: o topo diz "X of these" e o
        // botão fala do total. Os dois números não podem se contradizer.
        var deletedHi = Math.max(8, Math.min(matches - 4, Math.floor(matches * 0.62)));
        var deletedChats = ri(rng, 8, deletedHi);
        var intimateMedia = ri(rng, 8, 41);      // fotos sensíveis recuperadas
        var hiddenPhotos = ri(rng, 5, 24);       // fotos escondidas/trocadas
        var newMatches7d = ri(rng, 2, 9);
        var nightSwipes = ri(rng, 40, 210);      // atividade de madrugada
        var lastActiveMin = ri(rng, 14, 58);
        var distance = ri(rng, 1, 12);           // milhas
        var age = ri(rng, 24, 39);
        var daysTalking = ri(rng, 4, 90);        // dias falando com o top match
        var passport = rng() < 0.42;             // usou Tinder Passport (outra cidade)
        var goldMember = rng() < 0.55;
        var peakHour = lateNightClock(rng);

        var suspicion = Math.min(98, 74
            + Math.floor(matches / 6)
            + Math.floor(nightSwipes / 30)
            + Math.floor(newMatches7d));

        return {
            handle: handle,
            matches: matches,
            likesSent: likesSent,
            passes: passes,
            superLikes: superLikes,
            activeChats: activeChats,
            deletedChats: deletedChats,
            intimateMedia: intimateMedia,
            hiddenPhotos: hiddenPhotos,
            newMatches7d: newMatches7d,
            nightSwipes: nightSwipes,
            lastActiveMin: lastActiveMin,
            distance: distance,
            distanceUnit: 'mi',
            age: age,
            daysTalking: daysTalking,
            passport: passport,
            goldMember: goldMember,
            peakHour: peakHour,
            suspicion: suspicion,
            builtAt: Date.now()
        };
    }

    function seedId() {
        return target() || phone() || 'anon';
    }
    function dossier() {
        var u = seedId();
        var d = S.get('dossier', null);
        if (!(d && d.handle === u && d.matches >= 22)) {
            d = buildDossier(u);
        }
        if (d && d.matches && !(d.deletedChats > 0 && d.deletedChats < d.matches)) {
            d.deletedChats = Math.max(8, Math.min(d.matches - 4, Math.round(d.matches * 0.45)));
        }
        S.set('dossier', d);
        return d;
    }

    // ───────────────────────── gênero / persona ─────────────────────────
    // O "match" é sempre do gênero OPOSTO ao alvo (é o que dispara o ciúme).
    var NAMES = {
        female: ['Ashley', 'Megan', 'Bri', 'Jess', 'Kayla', 'Nicole', 'Sam', 'Taylor', 'Chloe', 'Madi', 'Alexis', 'Jordan', 'Riley', 'Sierra', 'Paige', 'Hannah', 'Emma', 'Sophie', 'Olivia', 'Ava', 'Mia', 'Lily', 'Brooke', 'Lauren', 'Maya', 'Zoe', 'Ivy', 'Nora', 'Kenzie', 'Hailey', 'Grace', 'Bella', 'Quinn', 'Reese', 'Sadie', 'Piper', 'Willow', 'Daisy', 'Ruby', 'Skylar', 'Peyton', 'Tessa', 'Lila', 'Cora', 'Wren', 'June', 'Freya', 'Luna', 'Stella', 'Harper', 'Addison', 'Keira', 'Hallie', 'Esme', 'Sloane', 'Blair', 'Lennon', 'Tatum', 'Gia', 'Willa', 'Noelle', 'Elise', 'Marley', 'Callie', 'Shiloh', 'Sutton', 'Hadley', 'Margot', 'Thea', 'Sage', 'Raina', 'Alina', 'Nia', 'Indie', 'Palmer', 'Kira'],
        male: ['Tyler', 'Jake', 'Chris', 'Ryan', 'Dylan', 'Austin', 'Brandon', 'Kyle', 'Nate', 'Cody', 'Trey', 'Marcus', 'Devin', 'Shane', 'Blake', 'Logan', 'Josh', 'Aaron', 'Ethan', 'Connor', 'Hunter', 'Cole', 'Miles', 'Grant', 'Reid', 'Chase', 'Colt', 'Drew', 'Caleb', 'Owen', 'Nolan', 'Parker', 'Gavin', 'Seth', 'Wyatt', 'Brody', 'Jace', 'Mason', 'Landon', 'Tristan', 'Hayden', 'Grayson', 'Hudson', 'Finn', 'Levi', 'Asher', 'Bennett', 'Cooper', 'Beau', 'Kane', 'Briggs', 'Wells', 'Ford', 'Cruz', 'Callum', 'Knox', 'Rhett', 'Jett', 'Nash', 'Beckett', 'Cash', 'Wade', 'Dean', 'Troy', 'Kurt', 'Vince', 'Lance', 'Clay', 'Zane', 'Rex', 'Sterling']
    };

    function suspectGender() {
        var g = S.get('target_gender', '');
        if (g === 'male') return 'female';
        if (g === 'female') return 'male';
        return 'female';
    }

    // ───────────────────────── classificador de gênero por nome ─────────────
    // Usado para filtrar os SEGUIDOS reais do alvo (Instagram) e manter só o
    // gênero oposto — as "mulheres/homens que ele segue" viram os matches.
    var FEMALE_SET = wordSet('amanda thais thaina ana maria julia juliana beatriz bruna camila carla carol carolina fernanda gabriela gabriella isabela isabella larissa leticia luana mariana natalia paula rafaela sabrina tatiane tatiana vanessa vitoria aline andressa bianca daniela debora jessica patricia priscila renata sara sofia laura alice helena valentina manuela luiza marina nicole yasmin raquel monica adriana sandra simone viviane elaine cristina michele michelle stephanie stefani livia lorena milena karina kelly cintia claudia rosa rita fatima flavia luciana roberta barbara carolina eduarda emanuelle giovanna heloisa ingrid jaqueline joana katia luana marcela nadia natasha priscila regina sabrina samara sonia vera ashley megan kayla taylor chloe madison alexis riley sierra paige hannah emma sophie olivia ava mia amelia charlotte abigail emily elizabeth avery ella scarlett grace victoria lily hailey brooke lauren samantha jennifer sarah amber brittany danielle rachel katie chelsea kelsey mayara ariany kimberly evelyn marilyn jaqueline geovana');
    var MALE_SET = wordSet('fabiano artur joao jose pedro lucas gabriel rafael felipe bruno guilherme gustavo matheus thiago tiago vinicius rodrigo marcelo ricardo andre carlos daniel diego eduardo fernando henrique leonardo luiz luis marcos paulo roberto wesley alexandre anderson caio danilo douglas jefferson igor renato sergio wagner claudio marcio fabio flavio julio cesar antonio francisco raimundo joaquim mateus lucas victor vitor wallace bernardo enzo davi miguel heitor samuel joel jonas otavio tyler jake chris christopher ryan dylan austin brandon kyle nate nathan cody marcus devin shane blake logan josh joshua aaron james john michael william david richard joseph thomas charles matthew anthony mark donald steven andrew kevin brian george edward jason jeffrey');

    function wordSet(str) { var o = {}; str.split(' ').forEach(function (w) { if (w) o[w] = 1; }); return o; }
    // Nomes masculinos que terminam em "a" (quebram a heurística PT).
    var MALE_EXC = wordSet('kaua noa luca josue elias tobias isaias jonatha akira yudi');
    // Títulos/honoríficos a ignorar ao pegar o primeiro nome.
    var TITLES = wordSet('dr dra drª prof profa profª sr sra srta me eng engª adv pastor pr past');
    function normName(s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
    }
    // Tokens de nome, sem títulos e só com letras.
    function nameTokens(fullName) {
        return String(fullName || '').trim().split(/\s+/)
            .filter(function (t) { return /[a-zA-ZÀ-ÿ]/.test(t); })
            .filter(function (t) { return !TITLES[normName(t)]; });
    }
    function classifyGender(fullName) {
        var toks = nameTokens(fullName);
        var first = normName(toks[0] || '');
        if (!first) return 'unknown';
        if (MALE_EXC[first]) return 'male';
        if (FEMALE_SET[first]) return 'female';
        if (MALE_SET[first]) return 'male';
        var last = first.charAt(first.length - 1); // heurística PT
        if (last === 'a') return 'female';
        if (last === 'o') return 'male';
        return 'unknown';
    }
    function displayName(fullName) {
        var toks = nameTokens(fullName);
        if (!toks.length) return '';
        var first = toks[0].charAt(0).toUpperCase() + toks[0].slice(1);
        if (toks[1]) {
            var li = toks[1].replace(/[^a-zA-ZÀ-ÿ]/g, '').charAt(0).toUpperCase();
            if (li) return first + ' ' + li + '.';
        }
        return first;
    }
    // Quando não há nome real (IG full_name e WhatsApp name vazios), usa o @
    // formatado como nome: "oplorran" -> "Oplorran"; "pablo.lorran" -> "Pablo Lorran".
    function prettyHandle(handle) {
        var h = String(handle || '').replace(/^@+/, '');
        if (!h) return 'Someone';
        var parts = h.split(/[._\-]+/).filter(Boolean);
        if (!parts.length) parts = [h];
        return parts.map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); }).join(' ');
    }
    // Marca, jogo, hotel, sigla. "Garena" e "Pestana" passavam porque terminam em "a".
    var MARCA = wordSet('official oficial store shop loja hotel hotels hostel resort resorts games game gaming app apps news tv media studio studios brand inc ltd llc company corp sports club team channel podcast radio magazine records entertainment productions foundation academy university school church ministry bank pay market cafe restaurant fitness gym clinic hospital airline airways motors auto realty group holdings capital lab labs tech digital software network networks global world international hq nft crypto token collection freefire garena fc nike adidas');
    function temDigito(s) { return /\d/.test(String(s || '')); }
    function tokenMarca(s) {
        var n = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        var toks = n.split(/[^a-z]+/);
        for (var i = 0; i < toks.length; i++) if (toks[i] && MARCA[toks[i]]) return true;
        if (/hotel|official|oficial|gaming|garena|freefire|resort/.test(n)) return true;
        return false;
    }
    function nomeNaLista(n, g) {
        var list = NAMES[g] || [];
        for (var i = 0; i < list.length; i++) if (list[i].toLowerCase() === n) return true;
        return false;
    }
    function nomeNoDicionario(first, g) {
        var n = normName(first);
        if (!n) return false;
        if (g === 'female') return !!(FEMALE_SET[n] || nomeNaLista(n, 'female'));
        if (g === 'male') return !!(MALE_SET[n] || MALE_EXC[n] || nomeNaLista(n, 'male'));
        return false;
    }
    function siglaCurta(token) {
        var letters = String(token || '').replace(/[^A-Za-zÀ-ÿ]/g, '');
        return letters.length >= 2 && letters.length <= 5 && letters === letters.toUpperCase() && /[A-Z]/.test(letters);
    }
    /** Seguido do Instagram que pode virar match: pessoa, gênero certo, não marca. */
    function seguidorPessoa(it, g) {
        if (!it || it.has_anonymous_profile_picture) return false;
        var fn = String(it.full_name || '').trim();
        var user = String(it.username || '');
        if (!fn || temDigito(fn)) return false;
        if (tokenMarca(fn) || tokenMarca(user)) return false;
        var toks = nameTokens(fn);
        if (!toks.length || toks.length > 4) return false;
        if (siglaCurta(toks[0])) return false;
        if (classifyGender(fn) !== g) return false;
        if (nomeNoDicionario(toks[0], g)) return true;
        // "Nome Sobrenome" fora da lista fixa ainda é pessoa. Uma palavra só
        // (Garena, Pestana) continua de fora.
        return toks.length >= 2 && normName(toks[0]).length >= 4;
    }
    function suspeitoUtil(s) {
        if (!s || !s.name || !s.photo) return false;
        if (temDigito(s.name)) return false;
        if (tokenMarca(s.name) || tokenMarca(s.username)) return false;
        var first = s.firstName || String(s.name).split(/[\s.]+/)[0];
        if (siglaCurta(first)) return false;
        var g = suspectGender();
        if (nomeNoDicionario(first, g)) return true;
        return classifyGender(first) === g && normName(first).length >= 4;
    }
    // Constrói a lista de "suspeitos" reais (seguidos do gênero oposto).
    function buildSuspects(items, g) {
        var out = [];
        for (var i = 0; i < (items || []).length; i++) {
            var it = items[i]; if (!it) continue;
            var pic = it.profile_pic_url || it.profile_pic_url_hd || '';
            if (!pic) continue;
            if (!seguidorPessoa(it, g)) continue;
            var disp = displayName(it.full_name || '');
            if (!disp) continue;
            out.push({ name: disp, firstName: disp.split(' ')[0], photo: pic, username: it.username || '', verified: !!it.is_verified });
            if (out.length >= 80) break;
        }
        return out;
    }
    function suspectList() {
        var r = api.resolved();
        var list = (r && r.suspects && r.suspects.length) ? r.suspects : [];
        return list.filter(suspeitoUtil);
    }
    function suspectsShuffled(seed) {
        var s = suspectList().slice();
        var rng = mulberry(hash(seed + '|' + seedId()));
        for (var i = s.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = s[i]; s[i] = s[j]; s[j] = t; }
        return s;
    }

    var PERSONA = {
        partner: { rel: 'your partner', mode: 'romantic' },
        spouse: { rel: 'your spouse', mode: 'romantic' },
        dating: { rel: 'the person you\'re seeing', mode: 'romantic' },
        ex: { rel: 'your ex', mode: 'romantic' }
    };
    // Pronomes seguem o gênero DECLARADO do alvo. O funil perguntava o gênero
    // no passo 1 e depois escrevia tudo com "they/their": além de mais frio que
    // "he/his", quebrava concordância nas frases no presente ("they is active").
    // `be` existe pra que a frase feche nos três casos.
    var PRONOMES = {
        male: { pron: 'he', poss: 'his', obj: 'him', be: 'is', contr: '\u2019s' },
        female: { pron: 'she', poss: 'her', obj: 'her', be: 'is', contr: '\u2019s' },
        unknown: { pron: 'they', poss: 'their', obj: 'them', be: 'are', contr: '\u2019re' }
    };
    function persona() {
        var q = S.get('quiz', {}) || {};
        var p = PERSONA[q.who] || PERSONA.partner;
        var g = S.get('target_gender', '');
        var pr = PRONOMES[g] || PRONOMES.unknown;
        return {
            who: q.who || 'partner', rel: p.rel, mode: p.mode, isSafety: false,
            pron: pr.pron, poss: pr.poss, obj: pr.obj, be: pr.be, contr: pr.contr
        };
    }

    /**
     * Preenche os marcadores de pronome do HTML com o gênero declarado.
     * A copy fixa dizia "their/they" mesmo depois da pessoa informar o gênero;
     * marcar no HTML (em vez de trocar texto por regex) evita estragar tags.
     *   <span class="pn-poss">their</span>  ·  pn-pron, pn-obj, pn-be, pn-contr
     *   junte `pn-cap` para inicial maiúscula.
     */
    function applyPronouns(root) {
        var p = persona();
        var mapa = { 'pn-pron': p.pron, 'pn-poss': p.poss, 'pn-obj': p.obj, 'pn-be': p.be, 'pn-contr': p.contr };
        var alvo = root || document;
        Object.keys(mapa).forEach(function (cls) {
            var els = alvo.querySelectorAll('.' + cls);
            for (var i = 0; i < els.length; i++) {
                var v = mapa[cls];
                els[i].textContent = els[i].classList.contains('pn-cap')
                    ? v.charAt(0).toUpperCase() + v.slice(1) : v;
            }
        });
        varreBlocos(alvo, p);
    }

    /**
     * Troca os pronomes em blocos inteiros marcados com [data-pn].
     * Marcar cada palavra num container com 20 ocorrências é inviável; aqui a
     * troca percorre só NÓS DE TEXTO, então tag e atributo nunca são tocados.
     *
     * Subárvore com [data-pn-skip] fica de fora: o diálogo gerado dos chats
     * também diz "they/them", mas ali o pronome é de OUTRA pessoa ("they're out
     * late tonight" = o parceiro traído), e trocar estragaria a cena.
     */
    function varreBlocos(alvo, p) {
        var blocos = alvo.querySelectorAll('[data-pn]');
        if (!blocos.length) return;
        var regras = [
            [/\btheir\b/g, p.poss], [/\bTheir\b/g, cap(p.poss)],
            [/\bthem\b/g, p.obj], [/\bThem\b/g, cap(p.obj)],
            // "they're" antes de "they", senão sobra um "he're".
            [/\bthey[\u2019']re\b/g, p.pron + p.contr], [/\bThey[\u2019']re\b/g, cap(p.pron) + p.contr],
            [/\bthey are\b/g, p.pron + ' ' + p.be], [/\bThey are\b/g, cap(p.pron) + ' ' + p.be],
            [/\bthey\b/g, p.pron], [/\bThey\b/g, cap(p.pron)]
        ];
        function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
        var filtro = {
            acceptNode: function (no) {
                var pai = no.parentElement;
                return (pai && pai.closest('[data-pn-skip]'))
                    ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
            }
        };
        for (var b = 0; b < blocos.length; b++) {
            var walker = document.createTreeWalker(blocos[b], NodeFilter.SHOW_TEXT, filtro);
            var no;
            while ((no = walker.nextNode())) {
                var t = no.nodeValue;
                if (!/\bthey|\btheir|\bthem/i.test(t)) continue;
                for (var r = 0; r < regras.length; r++) t = t.replace(regras[r][0], regras[r][1]);
                no.nodeValue = t;
            }
        }
    }

    // ───────────────────────── mídia recuperada (fotos) ─────────────────────────
    // Acervo íntimo (borrado) reaproveitado do funil do Instagram. Sempre do
    // gênero OPOSTO ao alvo.
    var MEDIA_BASE = '/insta-stalker/shared/imagens/';
    // Mesmo acervo do Gram (fw/fm) + as fotos já usadas aqui. Gênero OPOSTO ao
    // alvo: matches, likes, deck, vault. NUNCA entra no slot do alvo.
    var MEDIA_POOL = {
        female: [
            '1mulher.jpg', '2mulher.jpg', '3mulher.jpg', '4mulher.jpg', '5mulher.jpg',
            '6mulher.jpg', '7mulher.jpg', '8mulher.jpg', '9mulher.jpg', '10mulher.jpg',
            'fw01.jpg', 'fw02.jpg', 'fw03.jpg', 'fw04.jpg', 'fw05.jpg', 'fw06.jpg',
            'fw07.jpg', 'fw08.jpg', 'fw09.jpg', 'fw10.jpg', 'fw11.jpg', 'fw12.jpg',
            'fw13.jpg', 'fw14.jpg', 'fw15.jpg', 'fw16.jpg'
        ],
        male: [
            'men1.jpg', 'men2.jpg', 'men3.jpg', 'men4.jpg', 'men5.jpg', 'men6.jpg', 'men7.jpg', 'men8.jpg',
            'fm01.jpg', 'fm02.jpg', 'fm03.jpg', 'fm04.jpg', 'fm05.jpg', 'fm06.jpg',
            'fm07.jpg', 'fm08.jpg', 'fm09.jpg', 'fm10.jpg', 'fm11.jpg', 'fm12.jpg',
            'fm13.jpg', 'fm14.jpg', 'fm15.jpg', 'fm16.jpg'
        ]
    };
    var MEDIA_TAGS = ['MATCH PHOTO', 'SENT', 'RECEIVED', 'DELETED', 'PRIVATE'];
    // Deck / Likes / Explore: retrato de outras pessoas. O Instagram do alvo
    // fica só nas conversas, não no swipe de like e dislike.
    var SWIPE_BASE = '/tinder-spy/shared/img/faces/';
    var SWIPE_EXTRA = {
        female: ['swipe-w1.jpg', 'swipe-w2.jpg', 'swipe-w3.jpg', 'swipe-w4.jpg'],
        male: ['swipe-m1.jpg', 'swipe-m2.jpg', 'swipe-m3.jpg', 'swipe-m4.jpg']
    };
    // Retratos reais (randomuser) + os 8 swipe originais. O Gram só tinha
    // ~26 mulheres / 24 homens — pouco pra 18–32 matches sem repetir cara.
    var FACE_POOL = { female: SWIPE_EXTRA.female.slice(), male: SWIPE_EXTRA.male.slice() };
    (function () {
        for (var i = 0; i < 50; i++) {
            var n = (i < 10 ? '0' : '') + i;
            FACE_POOL.female.push('w' + n + '.jpg');
            FACE_POOL.male.push('m' + n + '.jpg');
        }
    })();

    function poolUrls(g) {
        g = g || suspectGender();
        // Só retrato. O acervo íntimo do Gram (fw/fm, mulher, men) não entra
        // em perfil, swipe nem direct — era o que aparecia como nudez.
        var extra = (SWIPE_EXTRA[g] || []).map(function (f) { return SWIPE_BASE + f; });
        var faces = [];
        var prefix = g === 'male' ? 'm' : 'w';
        for (var i = 0; i < 50; i++) {
            var n = (i < 10 ? '0' : '') + i;
            faces.push(SWIPE_BASE + prefix + n + '.jpg');
        }
        return extra.concat(faces);
    }

    function shuffledPool(seedStr) {
        var pool = poolUrls(suspectGender());
        var rng = mulberry(hash(seedStr + '|' + seedId()));
        for (var i = pool.length - 1; i > 0; i--) {
            var j = Math.floor(rng() * (i + 1));
            var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
        }
        return pool;
    }

    /** Lista estável de mídia recuperada (mesmas fotos em todas as telas). */
    function media(n) {
        n = n || 6;
        var pool = shuffledPool('media');
        var rng = mulberry(hash('mediatag|' + target()));
        var out = [];
        for (var k = 0; k < n; k++) {
            var priv = k % 4 === 0;
            out.push({
                src: pool[k % pool.length],
                tag: priv ? 'PRIVATE' : MEDIA_TAGS[Math.floor(rng() * (MEDIA_TAGS.length - 1))],
                vault: priv,
                type: rng() < 0.28 ? 'video' : 'photo'
            });
        }
        return out;
    }

    // ───────────────────────── matches (perfis do gênero oposto) ─────────────
    /**
     * Lista estável de "matches" do alvo. Avatares vêm do acervo borrado
     * (gênero oposto) — sem depender de endpoint externo.
     * @returns {Array<{name,age,avatar,distance,lastMsg,unread,liked,superLike,active}>}
     */
    function matchCount() { return dossier().matches; }

    function matches(n) {
        n = n || matchCount();
        var pool = shuffledPool('matchav');
        // Inbox: seguidos reais do Instagram. O swipe de like/dislike não usa essa lista.
        var sus = suspectsShuffled('matches');
        var g = suspectGender();
        var rng = mulberry(hash('matches|' + target()));
        var nomes = NAMES[g].slice();
        var firstUsed = {};
        var usedAv = {};
        var out = [];
        var arcos = CHAT_ARCS.map(function (_, k) { return k; });
        for (var a = arcos.length - 1; a > 0; a--) {
            var ja = Math.floor(rng() * (a + 1));
            var tmp = arcos[a]; arcos[a] = arcos[ja]; arcos[ja] = tmp;
        }
        var si = 0;
        var pi = 0;
        var prevBag = PREVIEWS.slice();
        var superBag = PREVIEWS_SUPER.slice();
        for (var ps = prevBag.length - 1; ps > 0; ps--) {
            var pj = Math.floor(rng() * (ps + 1));
            var pt = prevBag[ps]; prevBag[ps] = prevBag[pj]; prevBag[pj] = pt;
        }
        for (var ss = superBag.length - 1; ss > 0; ss--) {
            var sj = Math.floor(rng() * (ss + 1));
            var st = superBag[ss]; superBag[ss] = superBag[sj]; superBag[sj] = st;
        }
        var prevI = 0;
        var superI = 0;
        function nextStockAv() {
            while (pi < pool.length) {
                var u = pool[pi++];
                if (!usedAv[u]) { usedAv[u] = 1; return u; }
            }
            return pool[pi % Math.max(1, pool.length)] || '';
        }
        for (var i = 0; i < n; i++) {
            var s = null;
            while (si < sus.length) {
                var cand = sus[si++];
                var fk = firstNameKey(cand.name);
                if (fk && !firstUsed[fk]) { s = cand; break; }
            }
            var name = s ? s.name : sorteiaNomeLivre(nomes, rng, g, i, firstUsed, firstUsed);
            firstUsed[firstNameKey(name)] = 1;
            firstUsed[String(name).toLowerCase()] = 1;
            var avatar = '';
            if (s && s.photo && !usedAv[s.photo]) {
                avatar = s.photo;
                usedAv[avatar] = 1;
            } else {
                avatar = nextStockAv();
            }
            var superLike = rng() < 0.18;
            var ago = agoForRow(rng, i);
            var preview = superLike
                ? superBag[superI++ % superBag.length]
                : prevBag[prevI++ % prevBag.length];
            out.push({
                name: name,
                arcIdx: arcos[i % arcos.length],
                real: !!s,
                verified: s ? s.verified : false,
                age: ri(rng, 21, 34),
                avatar: avatar,
                distance: ri(rng, 1, 11),
                lastAgo: ago,
                lastMsg: lastStamp(ago),
                unread: i < 2 ? ri(rng, 2, 4) : 0,
                liked: true,
                superLike: superLike,
                active: i < 2,
                nightMsgs: ri(rng, 0, 40),
                preview: preview
            });
        }
        return out;
    }

    /** Tira um nome da sacola sem repor; se acabar, cai no rol fixo por índice. */
    function sorteiaNome(sacola, rng, g, i) {
        if (sacola.length) return sacola.splice(Math.floor(rng() * sacola.length), 1)[0];
        return NAMES[g][i % NAMES[g].length];
    }

    function firstNameKey(n) {
        return String(n || '').split(/[\s.]+/)[0].toLowerCase();
    }

    /** Nomes/fotos já usados no DIRECT (seguidos reais). Swipe e likes não repetem. */
    function takenFromMatches() {
        var names = {}, avatars = {};
        var list = matches();
        for (var i = 0; i < list.length; i++) {
            names[list[i].name.toLowerCase()] = 1;
            names[firstNameKey(list[i].name)] = 1;
            if (list[i].avatar) avatars[list[i].avatar] = 1;
        }
        return { names: names, avatars: avatars };
    }

    function sorteiaNomeLivre(sacola, rng, g, i, takenNames, usados) {
        while (sacola.length) {
            var nm = sacola.splice(Math.floor(rng() * sacola.length), 1)[0];
            var k = nm.toLowerCase();
            var fk = firstNameKey(nm);
            if (!takenNames[k] && !takenNames[fk] && !usados[k] && !usados[fk]) return nm;
        }
        var extra = ['Willa', 'Noelle', 'Elise', 'Marley', 'Gia', 'Callum', 'Knox', 'Rhett', 'Jett', 'Nash', 'Keira', 'Sloane', 'Blair', 'Kane', 'Cruz', 'Beckett'];
        for (var e = 0; e < extra.length; e++) {
            var ek = extra[e].toLowerCase();
            if (!takenNames[ek] && !usados[ek]) return extra[e];
        }
        var pool = NAMES[g] || [];
        for (var t = 0; t < pool.length; t++) {
            var cand = pool[(i + t) % pool.length];
            var fk2 = firstNameKey(cand);
            if (!takenNames[fk2] && !usados[fk2]) return cand;
        }
        return 'Match ' + (i + 1);
    }

    /**
     * Perfis de volume (deck / explore / likes). Fotos de outras pessoas,
     * nunca o Instagram do alvo. Não repetem o que já está no Direct.
     */
    function stockProfiles(n, seed, extra) {
        n = n || 8;
        var taken = takenFromMatches();
        if (extra) {
            Object.keys(extra.names || {}).forEach(function (k) { taken.names[k] = 1; });
            Object.keys(extra.avatars || {}).forEach(function (k) { taken.avatars[k] = 1; });
        }
        var g = suspectGender();
        var files = shuffledPool(seed);
        var nomes = NAMES[g].slice();
        var rng = mulberry(hash(seed + '|ppl|' + seedId()));
        var usados = {};
        var fi = 0;
        var out = [];
        for (var i = 0; i < n; i++) {
            var name = sorteiaNomeLivre(nomes, rng, g, i, taken.names, usados);
            usados[name.toLowerCase()] = 1;
            usados[firstNameKey(name)] = 1;
            var src = '';
            while (fi < files.length) {
                var cand = files[fi++];
                if (!taken.avatars[cand]) { src = cand; taken.avatars[cand] = 1; break; }
            }
            if (!src) src = files[i % files.length];
            out.push({
                name: name,
                real: false,
                verified: false,
                age: ri(rng, 21, 32),
                avatar: src,
                distance: ri(rng, 1, 14)
            });
        }
        return out;
    }

    /**
     * Cards de like / dislike / super like. Só fotos de outras pessoas
     * (acervo), nunca quem o alvo segue no Instagram.
     */
    function swipeFeed(n) {
        n = n || 10;
        var rng = mulberry(hash('swipe|' + target()));
        var fill = stockProfiles(n, 'swipefill');
        var out = [];
        function decorate(base) {
            var i = out.length;
            var liked = i < 2 ? true : rng() < 0.62;
            var superLike = liked && (i === 0 || rng() < 0.14);
            var matched = liked && !superLike && (i === 1 || rng() < 0.3);
            return {
                name: base.name,
                real: false,
                verified: false,
                age: base.age || ri(rng, 21, 34),
                avatar: base.avatar || '',
                distance: base.distance || ri(rng, 1, 14),
                liked: liked,
                superLike: superLike,
                matched: matched,
                msgs: matched ? ri(rng, 4, 38) : 0,
                ago: horasAtras(rng)
            };
        }
        for (var j = 0; j < fill.length && out.length < n; j++) out.push(decorate(fill[j]));
        return out;
    }

    /** "2h ago" / "yesterday" / "3d ago" — tempo curto e crível pra ação recente. */
    function horasAtras(rng) {
        var h = ri(rng, 1, 72);
        if (h < 24) return h + 'h ago';
        if (h < 48) return 'yesterday';
        return Math.floor(h / 24) + 'd ago';
    }

    // ───────────────────────── perfil do PRÓPRIO alvo (conta do Tinder) ─────
    // Prova = nome + foto das APIs + cidade do IP do lead. Nada de emprego,
    // Spotify, Passport em LA. O álbum é o feed do alvo, borrado: a lead
    // reconhece o rosto sem ler "isto é o Instagram".
    function albumTiles(resolved, photo) {
        var n = 9;
        var real = ((resolved && resolved.realPhotos) || []).slice();
        var priv = !!(resolved && resolved.ig && resolved.ig.isPrivate);
        var out = [];
        var seen = {};
        function add(src) {
            if (!src || seen[src] || out.length >= n) return;
            seen[src] = 1;
            out.push({ src: src, kind: 'ig' });
        }
        for (var i = 0; i < real.length; i++) add(real[i]);
        if (!out.length && photo) add(photo);
        var hidden = priv || out.filter(function (t) { return t.src; }).length === 0;
        while (out.length < 6) out.push({ src: '', kind: 'ghost' });
        return { tiles: out.slice(0, n), hidden: hidden };
    }

    function targetProfile() {
        var handle = target();
        var d = dossier();
        var resolved = api.resolved();
        var name = shownName(resolved, handle);
        var photo = (resolved && resolved.photo) || '';
        var photoCandidates = (resolved && resolved.photoCandidates && resolved.photoCandidates.length)
            ? resolved.photoCandidates.slice() : (photo ? [photo] : []);
        // Álbum = posts REAIS do alvo (IG), sempre borrados. Perfil privado /
        // sem posts: tiles hidden, sem cara de estoque no Tinder dele.
        var album = albumTiles(resolved, photo);
        return {
            name: name,
            age: askedAge(),
            fullName: askedFullName() || name,
            handle: handle,
            photo: photo,
            photoCandidates: photoCandidates,
            hasPhoto: !!photo,
            lastActiveMin: d.lastActiveMin,
            online: false,
            gold: false,
            photoCount: album.tiles.length + (photo ? 1 : 0),
            extraPhotos: album.tiles,
            albumHidden: album.hidden
        };
    }

    // ───────────────────────── "Likes You" (tela Gold) ─────────────────────
    // Grade de quem curtiu o alvo — gênero oposto, borrado. O número casa com o
    // dossiê para manter a consistência.
    function takenFromLikes() {
        var names = {}, avatars = {};
        var pack = likesYou(12);
        var list = (pack && pack.list) || [];
        for (var i = 0; i < list.length; i++) {
            names[String(list[i].name).toLowerCase()] = 1;
            names[firstNameKey(list[i].name)] = 1;
            if (list[i].avatar) avatars[list[i].avatar] = 1;
        }
        return { names: names, avatars: avatars };
    }

    function likesYou(n) {
        var rng = mulberry(hash('likesyou|' + target()));
        var total = dossier().matches + ri(rng, 18, 60);
        n = n || 12;
        var taken = takenFromMatches();
        var files = shuffledPool('likesyou');
        var nomes = NAMES[suspectGender()].slice();
        var usados = {};
        var usedAv = {};
        Object.keys(taken.avatars).forEach(function (k) { usedAv[k] = 1; });
        var out = [];
        var fi = 0;
        for (var i = 0; i < n; i++) {
            var name = sorteiaNomeLivre(nomes, rng, suspectGender(), i, taken.names, usados);
            usados[firstNameKey(name)] = 1;
            usados[String(name).toLowerCase()] = 1;
            var src = '';
            while (fi < files.length) {
                var u = files[fi++];
                if (!usedAv[u]) { src = u; break; }
            }
            if (src) usedAv[src] = 1;
            out.push({
                name: name,
                real: false,
                age: ri(rng, 21, 32),
                avatar: src,
                distance: ri(rng, 1, 14),
                superLike: rng() < 0.2,
                justNow: i < 2
            });
        }
        return { total: total, list: out };
    }

    // ───────────────────────── conversas (chat de um match) ────────────────
    // Antes as bolhas eram frases sorteadas de dois sacos, com horário aleatório
    // por bolha — a conversa não respondia a si mesma e o relógio andava pra
    // trás (03:46 → 02:26 → 01:13). Agora cada conversa é um ARCO escrito:
    // abertura, escalada, logística e desfecho, com pergunta e resposta que
    // encaixam. O relógio é monotônico e o `kicker` (última fala do alvo, a mais
    // incriminadora) é a bolha revelada de graça.
    //
    // Beat: ['them'|'match', texto] — '@media' e '@audio' viram bolha bloqueada.
    // 'them' = o dono da conta (o alvo). 'match' = a pessoa do outro lado.
    var CHAT_ARCS = [
        {
            beats: [
                ['them', 'you up?'],
                ['match', 'barely 😴 whats up'],
                ['them', 'cant sleep. keep thinking about friday'],
                ['match', 'you were trouble on friday'],
                ['them', 'says the person who texted me first'],
                ['match', 'ok fair 🙈'],
                ['them', 'theyre out late tonight'],
                ['match', 'how late'],
                ['them', 'late enough'],
                ['match', 'give me 20'],
                ['them', '@media'],
                ['match', 'delete that. i mean it'],
            ],
            kicker: 'nobody will know. just dont text me tomorrow',
        },
        {
            beats: [
                ['match', 'you never answer in the morning'],
                ['them', 'mornings are complicated right now'],
                ['match', 'complicated as in someone else complicated?'],
                ['them', 'complicated as in dont worry about it'],
                ['match', 'wow ok 😅'],
                ['them', 'dont be like that'],
                ['them', 'you know how i feel about you'],
                ['match', 'prove it'],
                ['them', '@audio'],
                ['match', 'ok that helped 🙊'],
                ['match', 'same place at 11?'],
            ],
            kicker: 'im leaving tonight. see you at the hotel',
        },
        {
            beats: [
                ['them', 'last night was a lot'],
                ['match', 'good a lot or bad a lot'],
                ['them', 'you know exactly which one'],
                ['match', '😏'],
                ['match', '@media'],
                ['them', 'youre going to get me caught'],
                ['match', 'then stop answering'],
                ['them', 'cant'],
                ['match', 'thought so'],
                ['them', 'im deleting this thread by the way'],
                ['match', 'you always say that'],
            ],
            kicker: 'theyre asleep. im coming over',
        },
        {
            beats: [
                ['them', 'still on for thursday?'],
                ['match', 'depends. are you actually free or are you going to cancel again'],
                ['them', 'i didnt cancel, something came up at home'],
                ['match', 'mhm'],
                ['them', 'ill make it up to you'],
                ['match', 'how'],
                ['them', '@audio'],
                ['match', 'okay okay 😂 thursday'],
                ['them', 'same hotel? the one by the airport'],
                ['match', 'book it under your name this time'],
            ],
            kicker: 'already did. thursday, same room, dont post anything',
        },
        {
            beats: [
                ['match', 'who was that in your story'],
                ['them', 'nobody'],
                ['match', 'nobody had their arm around you'],
                ['them', 'its not what it looks like'],
                ['match', 'it never is with you'],
                ['them', 'dont do this tonight'],
                ['match', 'im just saying im not the only one am i'],
                ['them', 'youre the only one that matters'],
                ['match', '@media'],
                ['match', 'then act like it'],
            ],
            kicker: 'ill call you when im alone. they dont matter',
        },
        {
            beats: [
                ['them', 'hey stranger 😏'],
                ['match', 'hey yourself'],
                ['them', 'your pictures dont do you justice'],
                ['match', 'thats a line'],
                ['them', 'it worked though'],
                ['match', 'a little 🙈'],
                ['them', 'what are you doing later'],
                ['match', 'nothing planned'],
                ['them', 'lets fix that'],
                ['match', 'youre fast'],
                ['them', 'im efficient'],
                ['match', '@audio'],
            ],
            kicker: 'my place then. theyre away till sunday',
        },
        {
            beats: [
                ['match', 'can i ask you something'],
                ['them', 'go'],
                ['match', 'do they know about me'],
                ['them', 'no'],
                ['match', 'are they going to'],
                ['them', 'not if we keep this here'],
                ['match', 'and if i want more than this'],
                ['them', 'lets not do that tonight'],
                ['match', 'right. of course'],
                ['them', 'come over and we talk about it'],
                ['match', 'thats not talking'],
            ],
            kicker: 'they will never find out. i promise you that',
        },
        {
            beats: [
                ['them', 'same time this week?'],
                ['match', 'you dont even ask anymore lol'],
                ['them', 'do i need to?'],
                ['match', 'no 🙄'],
                ['them', 'thats what i thought'],
                ['match', 'wear the grey one'],
                ['them', '@media'],
                ['match', 'perfect'],
                ['them', 'delete this chat when youre done. i mean it'],
                ['match', 'youre so paranoid'],
            ],
            kicker: 'im careful. hotel in 10, dont wait up',
        },
        {
            beats: [
                ['them', 'hotel wifi is terrible'],
                ['match', 'youre already there?'],
                ['them', 'just checked in'],
                ['match', 'what room'],
                ['them', '412. come up the back stairs'],
                ['match', 'give me 15'],
                ['them', 'dont knock, just text'],
                ['match', 'ok'],
                ['them', '@media'],
            ],
            kicker: 'tonight only. delete this after you get here',
        },
        {
            beats: [
                ['match', 'i saw you with them at the store'],
                ['them', 'that was nothing'],
                ['match', 'you held their hand'],
                ['them', 'i have to. you know that'],
                ['match', 'i hate this'],
                ['them', 'sunday im yours. whole day'],
                ['match', 'promise'],
                ['them', 'hotel. ill send the pin'],
            ],
            kicker: 'sunday 10am. they think im at the gym',
        },
        {
            beats: [
                ['them', 'can you talk'],
                ['match', 'yeah. they asleep?'],
                ['them', 'yeah. finally'],
                ['match', 'i miss you'],
                ['them', 'same. this is killing me'],
                ['match', 'then leave'],
                ['them', 'you know i cant. not yet'],
                ['match', '@audio'],
                ['them', 'ill be over in 40'],
            ],
            kicker: 'keep the hotel key. i might stay till morning',
        },
        {
            beats: [
                ['match', 'why did you unlike my photo'],
                ['them', 'they were looking at my phone'],
                ['match', 'so i get hidden'],
                ['them', 'its just for now'],
                ['match', 'you always say that'],
                ['them', 'dont post us. please'],
                ['match', 'i never do'],
                ['them', 'good. come here tonight'],
            ],
            kicker: 'know the back door. 23:40. no lights',
        },
        {
            beats: [
                ['them', 'you free after 11'],
                ['match', 'depends what for'],
                ['them', 'the usual'],
                ['match', 'youre lucky youre cute'],
                ['them', 'is that a yes'],
                ['match', 'send the address'],
                ['them', 'same hotel. different floor'],
                ['match', 'dont be late this time'],
            ],
            kicker: 'tonight. room 608. i already paid',
        },
        {
            beats: [
                ['match', 'are we ever going to be real'],
                ['them', 'we are real. just not public'],
                ['match', 'i want more than a hotel'],
                ['them', 'soon. i mean it this time'],
                ['match', 'you said that in march'],
                ['them', 'this is different'],
                ['match', 'prove it sunday'],
                ['them', 'ill book two nights'],
            ],
            kicker: 'delete the confirmation email. they check my inbox',
        },
        {
            beats: [
                ['them', 'sorry i went quiet'],
                ['match', 'three days is not quiet'],
                ['them', 'they almost saw a notification'],
                ['match', 'then get a second phone'],
                ['them', 'i did. this is it'],
                ['match', 'finally'],
                ['them', 'tonight. i need to see you'],
                ['match', 'hotel or mine'],
            ],
            kicker: 'yours. theyre out of town till sunday',
        },
        {
            beats: [
                ['match', 'your location said downtown'],
                ['them', 'work thing'],
                ['match', 'at midnight'],
                ['them', 'dont start'],
                ['match', 'i know that bar'],
                ['them', 'it was drinks. thats all'],
                ['match', 'with who'],
                ['them', 'nobody you know. come over'],
            ],
            kicker: 'know i wouldnt lie about tonight. hotel in 20',
        },
        {
            beats: [
                ['them', 'you still up'],
                ['match', 'yeah. thinking about you'],
                ['them', 'same. want to come by'],
                ['match', 'now?'],
                ['them', 'yeah. house is empty'],
                ['match', 'give me 15'],
                ['them', '@media'],
                ['match', 'youre not playing fair'],
            ],
            kicker: 'leave your phone in the car. they track it',
        },
        {
            beats: [
                ['match', 'that bar was a mistake'],
                ['them', 'nobody saw us'],
                ['match', 'your coworker was there'],
                ['them', 'she doesnt know you'],
                ['match', 'delete the story'],
                ['them', 'already did'],
                ['them', 'same hotel as last week'],
            ],
            kicker: 'tonight. they think im working late',
        },
        {
            beats: [
                ['them', 'miss your voice'],
                ['match', '@audio'],
                ['them', 'play that again later'],
                ['match', 'youre trouble'],
                ['them', 'you like it'],
                ['match', 'come over after they sleep'],
            ],
            kicker: 'dont text the other number. this one is safe',
        },
        {
            beats: [
                ['match', 'are we still on for friday'],
                ['them', 'yes. i already booked'],
                ['match', 'under what name'],
                ['them', 'not mine. obviously'],
                ['match', 'youre scary good at this'],
                ['them', 'practice'],
            ],
            kicker: 'friday 23:30. room is paid. just show up',
        },
        {
            beats: [
                ['them', 'i keep thinking about last time'],
                ['match', 'the balcony or after'],
                ['them', 'both'],
                ['match', 'you cant say that and then go quiet'],
                ['them', 'im not quiet. im careful'],
                ['match', 'then be careful at my place'],
            ],
            kicker: 'park around the block. i will let you in',
        },
        {
            beats: [
                ['match', 'your last like was 40 min ago'],
                ['them', 'so you check'],
                ['match', 'i always check'],
                ['them', 'it was nothing'],
                ['match', 'it never is'],
                ['them', 'youre the only one i talk to like this'],
            ],
            kicker: 'meet me before they get home. 40 min window',
        },
        {
            beats: [
                ['them', 'send that pic again'],
                ['match', '@media'],
                ['them', 'dont post this anywhere'],
                ['match', 'its only for you'],
                ['them', 'good. they go through my camera roll'],
            ],
            kicker: 'keep it in the locked album. not in chat',
        },
        {
            beats: [
                ['match', 'why did you unmatch her'],
                ['them', 'she was getting attached'],
                ['match', 'and im not'],
                ['them', 'you know what this is'],
                ['match', 'say it'],
                ['them', 'just us. nobody else finds out'],
            ],
            kicker: 'come over. i unmatched everyone else tonight',
        },
    ];

    /** Nome do match, aceitando o objeto da lista ou só a string. */
    function nomeDe(m) { return (m && typeof m === 'object' ? m.name : m) || ''; }

    /**
     * Arco de um match. Se vier o objeto da lista, usa o arco que `matches()`
     * reservou pra ele (garante conversas distintas entre as linhas); com só o
     * nome, sorteia — determinístico, mas pode colidir.
     */
    function chatArc(m) {
        if (m && typeof m === 'object' && typeof m.arcIdx === 'number') {
            return CHAT_ARCS[m.arcIdx % CHAT_ARCS.length];
        }
        var rng = mulberry(hash('arc|' + nomeDe(m) + '|' + target()));
        return CHAT_ARCS[Math.floor(rng() * CHAT_ARCS.length)];
    }
    // Prévias da LISTA de conversas (o que se lê antes de abrir o chat).
    var PREVIEWS = [
        'hey, i saw your profile and\u2026', 'you never replied to my\u2026',
        'so are we doing this or\u2026', 'sent you a photo', 'voice message',
        'cant tonight, but tomorrow\u2026', 'you free later? i was thinking\u2026',
        'dont leave me on read again\u2026', 'still thinking about what you\u2026',
        'my friend saw us at the\u2026', 'was that really your\u2026',
        'ok fine, same place as\u2026', 'youre impossible you know\u2026',
        'i deleted the other ones like you\u2026',
        'come over after midnight\u2026', 'dont text the other number\u2026',
        'i unmatched everyone else\u2026', 'room is under another name\u2026',
        'they think im at the gym\u2026', 'delete this when you read it\u2026',
        'park around the block\u2026', 'i already paid for the room\u2026',
        'your location said downtown\u2026', 'leave your phone in the car\u2026',
        'sunday im yours, whole day\u2026', 'dont post that photo\u2026',
        'she almost saw the notification\u2026', 'same hotel, different floor\u2026',
        'i miss you. come now\u2026', 'why did you go quiet\u2026',
        'this is the second phone\u2026', 'nobody saw us, relax\u2026',
        'unlock the album, not the chat\u2026', 'i told them i was working\u2026',
        'you held their hand\u2026', 'meet me before they get home\u2026',
        'dont knock, just text\u2026', 'i booked two nights\u2026',
        'wear the grey one\u2026', 'youre the only one i talk to\u2026',
        'check the back door at 23:40\u2026', 'i hid the chat from the lock screen\u2026',
        'last time was not enough\u2026', 'say youre staying at a friends\u2026'
    ];
    var PREVIEWS_SUPER = [
        '\u2b50 they super liked you \u2026', '\u2b50 super like \u00b7 wants to meet\u2026',
        '\u2b50 super like \u00b7 replied instantly\u2026',
        '\u2b50 super like \u00b7 sent a photo\u2026',
        '\u2b50 super like \u00b7 asked to meet tonight\u2026',
        '\u2b50 super like \u00b7 opened your profile twice\u2026',
        '\u2b50 super like \u00b7 said your name\u2026',
        '\u2b50 super like \u00b7 voice note waiting\u2026',
        '\u2b50 super like \u00b7 wants the address\u2026',
        '\u2b50 super like \u00b7 online right now\u2026'
    ];
    /**
     * Fala revelada de graça = o `kicker` do arco daquele match. Assim a prévia
     * na lista de conversas e a bolha revelada dentro do chat são a MESMA
     * frase; antes eram sorteadas em pools diferentes e se contradiziam.
     */
    function freeReveal(m) {
        return chatArc(m).kicker;
    }

    function escHtml(s) {
        return String(s).replace(/[<>&"]/g, function (c) {
            return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c];
        });
    }

    // Palavras que o lead PODE ler: o resto da frase fica borrado.
    var PEEK_HOOKS = wordSet('know tonight hotel delete deleted asleep secret sunday caught never room alone');

    /**
     * HTML de uma fala com 1–2 palavras nítidas. Curiosidade sem entregar
     * a conversa inteira (o kicker em claro destruía a venda).
     */
    function peekHtml(text, maxKeep) {
        text = String(text || '');
        maxKeep = maxKeep == null ? 1 : maxKeep;
        var parts = text.split(/(\s+)/);
        var idxs = [];
        for (var i = 0; i < parts.length; i++) {
            if (parts[i] && !/^\s+$/.test(parts[i])) idxs.push(i);
        }
        if (!idxs.length) return '';
        if (idxs.length < 4 || maxKeep <= 0) {
            return '<span class="bw">' + escHtml(text) + '</span>';
        }
        var keep = {};
        var kept = 0;
        for (var j = 0; j < idxs.length && kept < maxKeep; j++) {
            var w = parts[idxs[j]].toLowerCase().replace(/[^a-z0-9]/g, '');
            if (PEEK_HOOKS[w]) { keep[idxs[j]] = 1; kept++; }
        }
        var html = '';
        for (var n = 0; n < parts.length; n++) {
            if (!parts[n]) continue;
            if (/^\s+$/.test(parts[n])) { html += parts[n]; continue; }
            html += keep[n]
                ? '<em class="pk">' + escHtml(parts[n]) + '</em>'
                : '<span class="bw">' + escHtml(parts[n]) + '</span>';
        }
        return html;
    }

    /** Data do match: semanas atrás, não "hoje" — sustenta o "talking for N days". */
    function chatMeta(m) {
        var rng = mulberry(hash('meta|' + nomeDe(m) + '|' + target()));
        var dias = ri(rng, 12, 74);
        var d = new Date(Date.now() - dias * 86400000);
        return { days: dias, matchedOn: (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear() };
    }

    function hhmm(min) {
        var m = ((min % 1440) + 1440) % 1440;
        return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    }

    /**
     * Bolhas de uma conversa. Tudo determinístico pelo nome do match.
     * O relógio só ANDA PRA FRENTE, atravessando a meia-noite (é conversa de
     * madrugada), e o corte de dia vira divisória na tela.
     */
    /**
     * @param {number} [freeFirst] — quantas bolhas de TEXTO do começo ficam
     *   legíveis. É a amostra grátis da página de conversa (o funil de WhatsApp
     *   mostra 4 mensagens e tranca o resto); sem isto só o kicker abre.
     */
    function clockToMin(s) {
        var p = String(s || '12:00').split(':');
        return (+p[0] || 0) * 60 + (+p[1] || 0);
    }

    function chatMessages(m, revealKicker, freeFirst) {
        var arc = chatArc(m);
        var rng = mulberry(hash('chat|' + nomeDe(m) + '|' + target()));
        var mediaPool = shuffledPool('chatmedia');
        var out = [];
        var last = (m && m.lastMsg) || lastStamp((m && m.lastAgo) || 40);
        var startAbs;
        var endAbs;
        if (last === 'Yesterday') {
            startAbs = 21 * 60 + Math.floor(rng() * 35);
            endAbs = startAbs + 50 + Math.floor(rng() * 70);
        } else {
            startAbs = 22 * 60 + Math.floor(rng() * 70);
            endAbs = 1440 + clockToMin(last);
            if (endAbs - startAbs < 90) startAbs = Math.max(20 * 60, endAbs - 160);
        }
        var passouMeiaNoite = false;
        var mediaIdx = 0;
        var beats = arc.beats.slice();
        if (revealKicker) beats.push(['them', arc.kicker]);
        var nBeats = beats.length;

        for (var i = 0; i < nBeats; i++) {
            var t = nBeats === 1 ? endAbs : Math.round(startAbs + (endAbs - startAbs) * (i / (nBeats - 1)));
            if (i === nBeats - 1) t = endAbs;
            var lado = beats[i][0];
            var texto = beats[i][1];
            var isMedia = texto === '@media';
            var isAudio = texto === '@audio';
            var secs = ri(rng, 7, 52);
            var cruzou = !passouMeiaNoite && last !== 'Yesterday' && t >= 1440;
            if (t >= 1440) passouMeiaNoite = true;
            var ultima = i === nBeats - 1;
            var nPalavras = (isMedia || isAudio) ? 0 : texto.trim().split(/\s+/).length;
            var peekKeep = (isMedia || isAudio) ? 0 : (ultima ? 2 : (nPalavras >= 4 ? 1 : 0));

            out.push({
                from: lado,
                media: isMedia,
                audio: isAudio,
                mediaSrc: isMedia ? mediaPool[(mediaIdx++) % mediaPool.length] : null,
                dur: isAudio ? ('0:' + (secs < 10 ? '0' + secs : secs)) : null,
                text: (isMedia || isAudio) ? null : texto,
                time: hhmm(t),
                dayBreak: cruzou,
                deleted: !isMedia && !ultima && rng() < 0.22,
                blurred: true,
                peekKeep: peekKeep,
                read: ultima,
            });
        }
        return out;
    }

    // ───────────────────────── enriquecimento real (IG + WhatsApp) ─────────
    // Proxy de imagem via weserv.nl — roda no navegador do VISITANTE (não no
    // nosso datacenter, que o CDN do Instagram bloqueia). Mesma técnica provada
    // no funil do Insta: é o único jeito das fotos reais do IG carregarem.
    function proxyImg(url) {
        if (!url) return '';
        if (url.indexOf('data:') === 0) return url;
        if (url.charAt(0) === '/') return url;
        if (url.indexOf('http') !== 0) return '';
        // Alguns retornos embrulham a foto real num proxy CORS (cors.php?url=...).
        // Desembrulha para a URL scontent interna, que o weserv consegue servir.
        if (url.indexOf('cors.php') > -1 || url.indexOf('igapi') > -1) {
            var m = url.match(/[?&]url=(.+)$/i);
            if (m && m[1]) {
                var inner = m[1];
                try { if (/%[0-9a-f]{2}/i.test(inner)) inner = decodeURIComponent(inner); } catch (e) {}
                url = inner;
            }
        }
        if (url.indexOf('images.weserv.nl') > -1) return url;
        var clean = url.replace(/^https?:\/\//, '');
        var heic = url.toLowerCase().indexOf('.heic') > -1 ? '&output=jpg' : '';
        return 'https://images.weserv.nl/?url=' + encodeURIComponent(clean) + heic;
    }

    // Nosso proxy com cache, servido do proprio dominio (sem rate-limit por IP do
    // visitante; apos cacheado, imune a apagoes do weserv). Compartilhado com o
    // funil do Insta. Em falha retorna 502 -> o <img> cai na proxima fonte.
    function ourProxy(url) {
        if (!url || url.indexOf('http') !== 0) return '';
        if (url.indexOf('images.weserv.nl') > -1 || url.indexOf('wsrv.nl') > -1) return '';
        return '/api/insta/proxy-img?url=' + encodeURIComponent(url);
    }

    // Lista de candidatos p/ um <img>, em ordem de resiliencia:
    // nosso proxy cacheado -> weserv -> URL crua do IG -> wsrv -> (inicial).
    function photoList(url) {
        if (!url || url.indexOf('http') !== 0) return url ? [url] : [];
        var clean = url.replace(/^https?:\/\//, '');
        var out = [
            proxyImg(url),
            url,
            'https://wsrv.nl/?url=' + encodeURIComponent(clean),
            ourProxy(url)
        ];
        return out.filter(function (x, i) { return x && out.indexOf(x) === i; });
    }

    // Avatar de fallback com a INICIAL do nome (gradiente chama).
    // Nome real do alvo. O provedor devolve `full_name` VAZIO em praticamente
    // todo perfil (medido: 8/8), mas o mesmo payload traz `page_name` com o nome
    // de verdade ("oplorran" -> "Lorran"). Sem isto o funil chamava o alvo de
    // "@handle" — muito menos crível no momento "achamos ele". Alguns perfis
    // profissionais trazem placeholder da Meta no lugar do nome; esses caem fora.
    var NOME_LIXO = /^(ig ads identity|instagram|facebook|meta|business|page|null|undefined)$/i;
    function nomeDuvidoso(n) {
        var s = String(n || '').replace(/\s+/g, ' ').trim();
        if (!s || s.length < 2 || s.length > 40) return true;
        if (NOME_LIXO.test(s)) return true;
        // Marca/casa de aposta ("1win", "bet365") no lugar do nome da pessoa.
        if (/^\d/.test(s)) return true;
        if (/\d/.test(s) && !/\s/.test(s) && s.length <= 16) return true;
        if (/\b(bet|casino|oficial|official|shop|store)\b/i.test(s)) return true;
        return false;
    }
    function nomeReal(u) {
        var cands = [u && u.full_name, u && u.page_name, u && u.ads_page_name];
        for (var i = 0; i < cands.length; i++) {
            var n = String(cands[i] || '').replace(/\s+/g, ' ').trim();
            if (n && !nomeDuvidoso(n)) return n;
        }
        return '';
    }
    // Instagram primeiro: é o rosto que a lead reconhece. WhatsApp só entra se o
    // IG não trouxe nome de pessoa (WA de empresa/"1win" não pode ganhar).
    function pickTargetName(ig, wa, handle) {
        var igN = ig && ig.name;
        var waN = wa && wa.name;
        if (igN && !nomeDuvidoso(igN)) return String(igN).trim();
        if (waN && !nomeDuvidoso(waN)) return String(waN).trim();
        return '';
    }
    // Nome e idade do Tinder vêm do que o lead digitou em who.html — não da
    // API de IG/WA. A API só entrega foto (e seguidos). Sem who.html (ads),
    // cai no nome da API; nunca no @handle.
    function shownName(resolved, handle) {
        var asked = askedFirstName();
        if (asked) return asked;
        var r = resolved || api.resolved();
        var n = r && r.name;
        if (n && !nomeDuvidoso(n)) return String(n).trim().split(/\s+/)[0];
        return 'Hidden';
    }
    function askedFullName() {
        return String(S.get('target_name', '') || '').trim().replace(/\s+/g, ' ');
    }
    function askedFirstName() {
        var n = askedFullName();
        return n ? n.split(/\s+/)[0] : '';
    }
    function askedAge() {
        var a = parseInt(S.get('target_age', 0), 10);
        return (a >= 18 && a <= 80) ? a : 0;
    }
    function askedNameOk() {
        var n = askedFullName();
        if (n.length < 3 || n.length > 60) return false;
        if (n.split(' ').filter(Boolean).length < 2) return false;
        return !!askedAge();
    }
    /** Primeira página de intake ainda em falta. upto = who|search|phone|app.
     *  Só vale o que o lead gravou ao clicar Continuar — query string não conta. */
    function requireIntake(upto) {
        var g = S.get('target_gender', '');
        if (g !== 'male' && g !== 'female') return 'index.html';
        if (upto === 'who') return '';
        if (!askedNameOk()) return 'who.html';
        if (upto === 'search') return '';
        var ig = String(S.get('ig', '') || '').replace(/^@+/, '');
        if (!/^[\w.\-]{2,40}$/.test(ig)) return 'search.html';
        if (upto === 'phone') return '';
        var ph = String(S.get('phone', '') || '').replace(/\D/g, '');
        if (ph.length < 10 || ph.length > 15) return 'phone.html';
        return '';
    }
    function gateIntake(upto) {
        var miss = requireIntake(upto);
        if (!miss) return false;
        w.location.replace(carry(miss));
        return true;
    }
    function leadCity() {
        var c = S.get('geo_city', '');
        if (!c || /your area|tu ciudad|sua cidade/i.test(c)) return '';
        return c;
    }
    var BR_UF = {
        acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA',
        ceara: 'CE', distritofederal: 'DF', espiritosanto: 'ES', goias: 'GO',
        maranhao: 'MA', matogrosso: 'MT', matogrossodosul: 'MS', minasgerais: 'MG',
        para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI',
        riodejaneiro: 'RJ', riograndedonorte: 'RN', riograndedosul: 'RS',
        rondonia: 'RO', roraima: 'RR', santacatarina: 'SC', saopaulo: 'SP',
        sergipe: 'SE', tocantins: 'TO'
    };
    var US_ST = {
        alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
        colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
        hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
        kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
        massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
        missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', newhampshire: 'NH',
        newjersey: 'NJ', newmexico: 'NM', newyork: 'NY', northcarolina: 'NC',
        northdakota: 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
        rhodeisland: 'RI', southcarolina: 'SC', southdakota: 'SD', tennessee: 'TN',
        texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
        westvirginia: 'WV', wisconsin: 'WI', wyoming: 'WY', districtofcolumbia: 'DC'
    };
    function stateAbbr(state, cc) {
        var s = String(state || '').trim();
        if (!s) return '';
        if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
        var k = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
        cc = String(cc || '').toUpperCase();
        if (cc === 'BR') return BR_UF[k] || '';
        if (cc === 'US') return US_ST[k] || '';
        return '';
    }
    function placeLabel() {
        var city = leadCity();
        if (!city) return 'Nearby';
        var g = S.get('geo', null) || {};
        var cc = String(S.get('geo_cc', '') || g.country_code || '').toUpperCase();
        var abbr = stateAbbr(S.get('geo_state', '') || g.state || '', cc);
        if (abbr && city.toUpperCase() !== abbr) return city + ', ' + abbr;
        if (city.length <= 8 && cc === 'BR') return city + ', Brazil';
        return city;
    }
    function flagFromIso(iso) {
        iso = String(iso || '').toUpperCase();
        if (iso === 'UK') iso = 'GB';
        if (!/^[A-Z]{2}$/.test(iso)) return '';
        return String.fromCodePoint(127397 + iso.charCodeAt(0), 127397 + iso.charCodeAt(1));
    }
    function ddiFromIso(iso) {
        var flag = flagFromIso(iso);
        var list = w.TINDER_DDI || [];
        if (flag) {
            for (var i = 0; i < list.length; i++) {
                if (String(list[i].t || '').indexOf(flag) === 0) return list[i].v;
            }
        }
        return '';
    }
    function applyDdiToSelect(sel, iso) {
        if (!sel) return false;
        iso = String(iso || '').toUpperCase();
        if (iso === 'UK') iso = 'GB';
        var flag = flagFromIso(iso);
        if (flag) {
            for (var i = 0; i < sel.options.length; i++) {
                if (sel.options[i].textContent.indexOf(flag) === 0) {
                    sel.selectedIndex = i;
                    return true;
                }
            }
        }
        var code = ddiFromIso(iso);
        if (!code) return false;
        for (var j = 0; j < sel.options.length; j++) {
            if (sel.options[j].value === code) { sel.selectedIndex = j; return true; }
        }
        return false;
    }
    function saveGeo(j) {
        var g = j && j.geo;
        if (!g && j && j.city) {
            g = { city: j.city, state: j.state, country_code: j.country_code, lat: j.latitude, lon: j.longitude };
        }
        if (!g) return;
        if (g.city && !/your area|tu ciudad|sua cidade/i.test(g.city)) S.set('geo_city', g.city);
        if (g.state) S.set('geo_state', g.state);
        if (g.country_code) S.set('geo_cc', String(g.country_code).toUpperCase());
        S.set('geo', g);
        if (j.locations) S.set('locations', j.locations);
    }

    function fallbackAvatar(name) {
        var L = String(name || '?').replace(/^@+/, '').charAt(0).toUpperCase() || '?';
        return 'data:image/svg+xml;utf8,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FD297B"/><stop offset="1" stop-color="#FF655B"/></linearGradient></defs><rect width="500" height="640" fill="url(#g)"/><text x="50%" y="52%" font-size="240" font-weight="700" text-anchor="middle" dominant-baseline="middle" fill="rgba(255,255,255,.92)" font-family="Arial,sans-serif">' + L + '</text></svg>');
    }

    // Aplica uma lista de candidatos de foto num <img>, em cascata: tenta o
    // próximo no onerror até um carregar. Sem foto, o padrão é a inicial — só
    // para TERCEIROS (matches, likes, deck). O alvo NUNCA recebe inicial:
    // `noFake` deixa o <img> vazio e o caller pinta shield/chama.
    //
    // `cb(ok)` avisa o fim da cascata (true = carregou foto real).
    function applyPhoto(img, candidates, name, cb, noFake) {
        if (!img) return;
        var list = (candidates || []).filter(Boolean);
        var i = 0;
        img.referrerPolicy = 'no-referrer';
        function fail() {
            img.onerror = null; img.onload = null;
            if (!noFake) img.src = fallbackAvatar(name);
            else img.removeAttribute('src');
            if (cb) cb(false);
        }
        function attempt() {
            if (i < list.length) {
                var u = list[i++];
                img.onerror = attempt;
                img.onload = function () { img.onerror = null; if (cb) cb(true); };
                img.src = u;
            } else {
                fail();
            }
        }
        attempt();
    }

    /**
     * Filtra uma lista de fotos, devolvendo só as que REALMENTE carregam (já com
     * a URL do candidato que venceu a cascata).
     *
     * Existe porque o CDN do Instagram recusa parte das fotos: quem chamava
     * `applyPhoto` direto num grid acabava com quadrados coloridos e a inicial do
     * nome no lugar da foto do alvo — e quatro "L" rosas em cima de "4 profile
     * photos synced" destrói exatamente a credibilidade que a tela quer construir.
     * Melhor mostrar 2 fotos verdadeiras (ou nenhuma) do que 4 falsas.
     *
     * Testa TODAS as candidatas (até um limite de sanidade) e devolve as
     * primeiras `teto` que carregaram — não as `teto` primeiras da lista. Como o
     * CDN recusa boa parte das fotos, cortar antes de testar era o que deixava a
     * grade com 1 foto (ou nenhuma) mesmo havendo material de sobra.
     *
     * @param {string[]} urls  URLs brutas do CDN (manda quantas tiver)
     * @param {number} teto    quantas fotos boas você quer no fim
     * @returns {Promise<string[]>} URLs que carregaram, na ordem original
     */
    function preloadPhotos(urls, teto) {
        var quer = teto || 4;
        var lista = (urls || []).filter(Boolean).slice(0, 16);
        if (!lista.length || typeof Promise === 'undefined') return Promise.resolve([]);
        return Promise.all(lista.map(function (u) {
            return new Promise(function (done) {
                var cands = photoList(u), i = 0, img = new Image();
                img.referrerPolicy = 'no-referrer';
                var fim = setTimeout(function () { img.onerror = img.onload = null; done(null); }, 12000);
                function tenta() {
                    if (i >= cands.length) { clearTimeout(fim); return done(null); }
                    var c = cands[i++];
                    img.onerror = tenta;
                    img.onload = function () { clearTimeout(fim); done(c); };
                    img.src = c;
                }
                tenta();
            });
        })).then(function (rs) { return rs.filter(Boolean).slice(0, quer); });
    }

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
        /** Perfil real do Instagram por @ (nome, foto, verificado). */
        igProfile: function (handle) {
            var h = String(handle || '').replace(/^@+/, '').trim();
            if (!h) return Promise.resolve(null);
            return fetch(INSTA_API + '/userinfo-username?username=' + encodeURIComponent(h))
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    var u = j && j.user;
                    if (!u) return null;
                    var anon = !!u.has_anonymous_profile_picture;
                    // Foto do IG: URL BRUTA do CDN. O navegador carrega direto (com
                    // referrerPolicy=no-referrer); o proxy do servidor é bloqueado
                    // pelo IG e devolvia um pixel vazio.
                    var pic = anon ? '' : ((u.hd_profile_pic_url_info && u.hd_profile_pic_url_info.url) || u.profile_pic_url || '');
                    return {
                        source: 'instagram',
                        handle: h,
                        pk: String(u.pk || u.id || u.pk_id || ''),
                        name: nomeReal(u),
                        photo: pic || '',
                        photoProxy: pic ? proxyImg(pic) : '',
                        verified: !!u.is_verified,
                        isPrivate: !!u.is_private,
                        followers: u.follower_count || 0,
                        bio: String(u.biography || '').replace(/\s+/g, ' ').trim().slice(0, 160),
                        postCount: u.media_count || 0
                    };
                })
                .catch(function () { return null; });
        },
        /**
         * Fotos REAIS publicadas pelo alvo (posts do IG). São elas que viram as
         * fotos "do perfil do Tinder" dele — o comprador reconhece a foto e a
         * ficha cai. Pula vídeos; abre carrosséis; ignora conta privada.
         * @returns {Promise<string[]>} URLs brutas do CDN (o <img> usa photoList)
         */
        igPosts: function (pk, max) {
            if (!pk) return Promise.resolve([]);
            return fetch(INSTA_API + '/userposts?userid=' + encodeURIComponent(pk))
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (j) {
                    if (!j) return [];
                    var d = j.data || j;
                    var items = d.items || j.items || [];
                    var out = [];
                    function pick(m) {
                        var iv = m && m.image_versions2 && m.image_versions2.candidates;
                        return (iv && iv.length) ? (iv[0].url || '') : '';
                    }
                    // Poço GRANDE de propósito: o CDN do Instagram recusa boa
                    // parte das URLs (só entrega o que já está no cache do nosso
                    // proxy), e o `preloadPhotos` descarta o que não carrega. Com
                    // 6 candidatas sobravam 0-1 fotos e a fase de sincronização
                    // simplesmente não aparecia. Carrossel ajuda muito: um post
                    // com 14 itens são 14 fotos DIFERENTES do mesmo alvo, então
                    // puxamos até 3 de cada em vez de só a capa.
                    var teto = max || 18;
                    for (var i = 0; i < items.length && out.length < teto; i++) {
                        var it = items[i];
                        var urls = [];
                        if (it.media_type === 8 && it.carousel_media && it.carousel_media.length) {
                            for (var c = 0; c < it.carousel_media.length && c < 3; c++) {
                                urls.push(pick(it.carousel_media[c]));
                            }
                        } else if (it.media_type === 1) {
                            urls.push(pick(it));
                        }
                        // media_type 2 (vídeo) fica de fora: thumbnail parece print, não foto de perfil.
                        for (var u = 0; u < urls.length && out.length < teto; u++) {
                            if (urls[u] && out.indexOf(urls[u]) < 0) out.push(urls[u]);
                        }
                    }
                    return out;
                })
                .catch(function () { return []; });
        },
        /** Perfil real do WhatsApp por número (nome, foto). */
        waProfile: function (num) {
            var digits = String(num || '').replace(/\D/g, '');
            if (!digits || digits.length < 8) return Promise.resolve(null);
            return fetch(WA_API + '/' + digits)
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    if (!j) return null;
                    return {
                        source: 'whatsapp',
                        phone: digits,
                        name: j.name || '',
                        photo: j.picture || '',
                        about: j.about || '',
                        registered: j.registered !== false
                    };
                })
                .catch(function () { return null; });
        },
        /** Seguidos reais do alvo. Várias páginas, como no Gram (~120), não só a primeira. */
        igFollowing: function (handle) {
            var h = String(handle || '').replace(/^@+/, '').trim();
            if (!h) return Promise.resolve([]);
            var all = [];
            var maxPages = 4;
            var maxN = 120;
            function page(token, n, emptyStreak) {
                if (n >= maxPages || all.length >= maxN) return Promise.resolve(all.slice(0, maxN));
                var url = INSTA_API + '/userfollowing?username_or_id=' + encodeURIComponent(h);
                if (token) url += '&pagination_token=' + encodeURIComponent(token);
                return fetch(url)
                    .then(function (r) { return r.ok ? r.json() : null; })
                    .then(function (j) {
                        if (!j) return all.slice(0, maxN);
                        var d = j.data || j;
                        var items = d.items || d.users || j.items || [];
                        if (!Array.isArray(items)) items = [];
                        if (items.length) {
                            for (var i = 0; i < items.length && all.length < maxN; i++) all.push(items[i]);
                        }
                        var next = j.pagination_token || (d && d.pagination_token) || j.next_max_id || (d && d.next_max_id) || null;
                        var streak = items.length ? 0 : emptyStreak + 1;
                        if (!next || streak >= 2) return all.slice(0, maxN);
                        return page(next, n + 1, streak);
                    })
                    .catch(function () { return all.slice(0, maxN); });
            }
            return page(null, 0, 0);
        },
        /**
         * Resolve o alvo cruzando IG + WhatsApp. A foto real vira a âncora;
         * nome e idade são os que o lead digitou. Também puxa os SEGUIDOS
         * reais (gênero oposto) para os matches/feed.
         * @returns {Promise<{name,photo,verified,ig,wa,suspects,crossMatch,found}>}
         */
        resolve: function (handle, num) {
            // Perfil primeiro (dá o pk); posts dependem dele. WhatsApp e seguidos
            // andam em paralelo. Qualquer perna pode falhar sem derrubar o resto.
            var igP = api.igProfile(handle);
            var postsP = igP.then(function (ig) { return (ig && ig.pk && !ig.isPrivate) ? api.igPosts(ig.pk, 18) : []; }).catch(function () { return []; });
            return Promise.all([igP, api.waProfile(num), api.igFollowing(handle), postsP]).then(function (res) {
                var ig = res[0], wa = res[1], following = res[2] || [], posts = res[3] || [];
                // Candidatos de foto em ordem de preferência: IG (rosto nítido) ->
                // WhatsApp (avatar próprio, confiável) -> proxy do IG (último recurso).
                // O <img> tenta em cascata (onerror) até uma carregar.
                // Foto real via weserv (carrega no navegador) primeiro; depois a
                // URL crua; o <img> cai na inicial se tudo falhar.
                var photoCandidates = [];
                if (ig && ig.photo) { photoCandidates = photoCandidates.concat(photoList(ig.photo)); }
                if (wa && wa.photo) { photoCandidates = photoCandidates.concat(photoList(wa.photo)); }
                photoCandidates = photoCandidates.filter(function (x, i) { return x && photoCandidates.indexOf(x) === i; });
                var photo = photoCandidates[0] || '';
                var typed = askedFullName();
                var name = typed || pickTargetName(ig, wa, handle);
                var verified = !!(ig && ig.verified);
                var igOk = !!(ig && (ig.name || ig.photo));
                var waOk = !!(wa && (wa.name || wa.photo));
                // Suspeitos reais: seguidos do gênero oposto (rostos/nomes que a
                // lead pode RECONHECER). Vazio se IG privado/sem retorno.
                var suspects = buildSuspects(following, suspectGender());
                // Fotos publicadas pelo alvo, sem repetir a de perfil. São nítidas
                // em TODAS as telas: é o "Tinder dele" montado com as fotos dele.
                // Guarda o poço inteiro (não 6): quem consome filtra pelo que
                // realmente carrega, e o CDN recusa boa parte das URLs.
                var realPhotos = posts.filter(function (u) { return u && u !== (ig && ig.photo); }).slice(0, 18);
                // Sem @ não há rosto de Instagram para confirmar. O WhatsApp não
                // vira a foto do Tinder: a tela é a conta trancada, e o funil segue.
                if (!String(handle || '').replace(/^@+/, '').trim()) {
                    photoCandidates = [];
                    photo = '';
                    realPhotos = [];
                    suspects = [];
                    igOk = false;
                }
                var out = {
                    name: name,
                    photo: photo,
                    photoCandidates: photoCandidates,
                    verified: verified,
                    ig: ig, wa: wa,
                    bio: (ig && ig.bio) || '',
                    about: (wa && wa.about) || '',
                    realPhotos: realPhotos,
                    suspects: suspects,
                    crossMatch: igOk && waOk,
                    found: igOk || waOk
                };
                out.handle = String(handle || '').replace(/^@+/, '').toLowerCase();
                // Grava o gênero usado: os suspeitos ficam congelados aqui dentro,
                // então um dossiê montado com o gênero errado não pode ser
                // reaproveitado depois que a pessoa informa o certo.
                out.gender = suspectGender();
                out.followV = 2;
                S.set('resolved', out);
                return out;
            });
        },
        /**
         * Dossiê em cache — SÓ se for do alvo atual.
         *
         * O cache não guardava de quem era, então trocar de alvo (novo `?ig=`,
         * mesmo aparelho) reaproveitava o dossiê anterior: a tela abria com o
         * nome e a foto do alvo ANTIGO. Sem o handle casando, devolve null e o
         * chamador resolve de novo.
         *
         * Vale o mesmo pro gênero: os suspeitos (seguidos reais do gênero
         * oposto) são calculados no resolve e ficam congelados aqui. Se o
         * gênero informado mudar, o dossiê está errado e precisa ser refeito.
         */
        resolved: function () {
            var r = S.get('resolved', null);
            if (!r) return null;
            var t = target();
            if (!t) {
                if (r.handle) return null;
            } else if (r.handle && r.handle !== t) return null;
            if (r.gender && r.gender !== suspectGender()) return null;
            if (r.followV !== 2) return null;
            return r;
        },
        geo: function (count) {
            return fetch(API + '/geo-locations?target=' + encodeURIComponent(target()) +
                '&lang=' + LANG + '&count=' + (count || 6))
                .then(function (r) { return r.json(); })
                .then(function (j) {
                    saveGeo(j);
                    if (leadCity()) return j;
                    return fetch((w.TINDER_API_URL || '') + '/api/geo?lang=' + LANG)
                        .then(function (r) { return r.ok ? r.json() : null; })
                        .then(function (g) { if (g) saveGeo(g); return j; })
                        .catch(function () { return j; });
                })
                .catch(function () {
                    return fetch((w.TINDER_API_URL || '') + '/api/geo?lang=' + LANG)
                        .then(function (r) { return r.ok ? r.json() : null; })
                        .then(function (g) { if (g) saveGeo(g); return g || { success: false, locations: [] }; })
                        .catch(function () { return { success: false, locations: [] }; });
                });
        }
    };

    // ───────────────────────── tracking ─────────────────────────
    function eventId(prefix) {
        return (prefix || 'ev') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    }

    var pixelQueue = [];
    var pixelLive = false;
    function browserTrack(name, params, id) {
        try {
            if (w.fbq) w.fbq('track', name, params || {}, { eventID: id });
            console.log('📊 BP: ' + name + ' (' + id + ')');
        } catch (e) {}
    }
    function dispatch(name, params, userData, id) {
        browserTrack(name, params, id);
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
                phone: ud.phone || S.get('phone', null),
                fbc: fbClickId(),
                fbp: fbBrowserId(),
                external_id: visitorId(),
                city: S.get('geo_city', null) || null,
                state: S.get('geo_state', null) || null,
                country: S.get('geo_cc', null) || null
            }
        };
        try {
            fetch(API + '/capi', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                keepalive: true
            }).then(function (r) {
                try { console.log((r && r.ok ? '✅' : '⚠️') + ' S: ' + name + ' (' + id + ')'); } catch (e) {}
            }).catch(function () {
                try { console.warn('⚠️ S: ' + name + ' (' + id + ')'); } catch (e) {}
            });
        } catch (e) {}
    }

    var track = {
        init: function () {
            return api.config().then(function (cfg) {
                var pid = cfg.pixel_id_en;
                if (!pid || String(pid).indexOf('YOUR_') === 0) {
                    try { console.warn('⚠️ Tinder tracking: pixel não configurado'); } catch (e) {}
                    return;
                }
                if (w.fbq) return;
                /* eslint-disable */
                !function (f, b, e, v, n, t, s) {
                    if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) };
                    if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
                    t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0];
                    s.parentNode.insertBefore(t, s)
                }(w, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
                /* eslint-enable */
                var adv = { external_id: visitorId() };
                var em = S.get('email', null);
                if (em) adv.em = String(em).trim().toLowerCase();
                var ph = phone();
                if (ph) adv.ph = ph;
                try {
                    var fn = askedFirstName();
                    if (fn) adv.fn = fn;
                } catch (e) {}
                var city = S.get('geo_city', '');
                var st = S.get('geo_state', '');
                var cc = S.get('geo_cc', '');
                if (city) adv.ct = city;
                if (st) adv.st = st;
                if (cc) adv.country = cc;
                w.fbq('init', pid, adv);
                pixelLive = true;
                try { console.log('📊 Tinder tracking pronto — pixel ' + pid); } catch (e) {}
                track.fire('PageView', { content_name: (document.title || 'Tinder Detect') });
                var queued = pixelQueue.splice(0, pixelQueue.length);
                for (var qi = 0; qi < queued.length; qi++) {
                    dispatch(queued[qi].name, queued[qi].params, queued[qi].userData, queued[qi].id);
                }
            });
        },

        fire: function (name, params, userData) {
            var id = eventId(name.toLowerCase().slice(0, 3));
            if (!pixelLive) {
                pixelQueue.push({ name: name, params: params, userData: userData, id: id });
                return id;
            }
            dispatch(name, params, userData, id);
            return id;
        },

        step: function (name, extra) {
            var body = Object.assign({
                visitor_id: visitorId(),
                step: name,
                page_url: w.location.href,
                target_gender: S.get('target_gender', null),
                phone_number: phone() || null,
                fbc: fbClickId(),
                fbp: fbBrowserId()
            }, extra || {});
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

        lead: function (extra) {
            var utms = getUTMs();
            var asked = '';
            try { asked = askedFullName(); } catch (e) {}
            var age = 0;
            try { age = askedAge(); } catch (e) {}
            var body = Object.assign({
                ig_handle: target() || phone() || 'unknown',
                username_searched: target() || phone() || 'unknown',
                phone_number: phone() || null,
                visitor_id: visitorId(),
                language: LANG,
                fbc: fbClickId(),
                fbp: fbBrowserId(),
                target_gender: S.get('target_gender', null),
                target_name: asked || null,
                target_age: age || null,
                gclid: qs('gclid') || qs('gbraid') || qs('wbraid') || utms.gclid || utms.gbraid || utms.wbraid || null,
                referrer: (w.document && w.document.referrer) || null,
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
    w.TinderCore = {
        API: API,
        LANG: LANG,
        qs: qs,
        carry: carry,
        visitorId: visitorId,
        affRef: affRef,
        nowHHMM: nowHHMM,
        lastStamp: lastStamp,
        state: S,
        target: target,
        phone: phone,
        dossier: dossier,
        rebuildDossier: function () { S.del('dossier'); return dossier(); },
        matches: matches,
        matchCount: matchCount,
        swipeFeed: swipeFeed,
        suspectGender: suspectGender,
        persona: persona,
        applyPronouns: applyPronouns,
        media: media,
        targetProfile: targetProfile,
        likesYou: likesYou,
        chatMessages: chatMessages,
        chatMeta: chatMeta,
        freeReveal: freeReveal,
        peekHtml: peekHtml,
        fallbackAvatar: fallbackAvatar,
        prettyHandle: prettyHandle,
        shownName: shownName,
        askedFullName: askedFullName,
        askedFirstName: askedFirstName,
        askedAge: askedAge,
        askedNameOk: askedNameOk,
        requireIntake: requireIntake,
        gateIntake: gateIntake,
        leadCity: leadCity,
        placeLabel: placeLabel,
        ddiFromIso: ddiFromIso,
        applyDdiToSelect: applyDdiToSelect,
        saveGeo: saveGeo,
        applyPhoto: applyPhoto,
        preloadPhotos: preloadPhotos,
        proxyImg: proxyImg,
        photoList: photoList,
        api: api,
        track: track,
        hash: hash,
        rng: function (seedStr) { return mulberry(hash(seedStr)); }
    };

    // Grava o ?ref do afiliado já na primeira página em que ele aparece.
    affRef();
})(window);
