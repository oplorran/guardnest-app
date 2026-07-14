/* =============================================================
   ZappDetect — shared "suspects" selector
   Cruza o genero do alvo (definido no quiz) com a lista REAL de
   quem o alvo segue (instagram_following da API) para mostrar
   pessoas do genero OPOSTO — as pessoas que a namorada/namorado
   do usuario vai reconhecer. Usado em feed, direct e chats para
   manter os mesmos "suspeitos" em todas as telas.
   ============================================================= */
(function (w) {
    'use strict';

    /* ---- Dicionarios compactos de primeiros nomes (EN/ES/PT) ---- */
    var FEMALE = ('maria ana julia sofia sophia isabella isabela laura valentina camila mariana '
        + 'gabriela sara sarah paula andrea daniela carolina carol fernanda beatriz bruna larissa '
        + 'leticia amanda juliana patricia claudia sandra monica carla luana livia manuela helena '
        + 'alice cecilia clara emma emily olivia ava mia charlotte amelia harper evelyn abigail '
        + 'ella scarlett grace chloe victoria riley aria lily zoe hannah lillian addison layla '
        + 'natalie madison eleanor lucia martina paula elena carmen rosa cristina raquel nuria marta '
        + 'irene alba noa vega jimena valeria ximena regina renata alejandra guadalupe ');
    var MALE = ('joao jose antonio francisco carlos pedro paulo lucas luiz marcos rafael daniel '
        + 'marcelo bruno felipe rodrigo gabriel gustavo eduardo leonardo mateus matheus vinicius '
        + 'thiago tiago andre fernando fabio diego alex alexandre ricardo roberto sergio miguel '
        + 'james john robert michael william david richard joseph thomas charles chris christopher '
        + 'daniel matthew anthony mark donald steven paul andrew josh joshua kevin brian george '
        + 'edward ronald tim jason jeff ryan jacob gary nicholas eric jonathan stephen larry justin '
        + 'juan luis jorge manuel pablo sergio alberto alejandro fernando javier ');
    var FEMALE_SET = toSet(FEMALE);
    var MALE_SET = toSet(MALE);

    function toSet(str) {
        var o = Object.create(null);
        str.trim().split(/\s+/).forEach(function (n) { if (n) o[n] = 1; });
        return o;
    }

    function normalize(s) {
        return String(s || '')
            .toLowerCase()
            .normalize ? String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            : String(s || '').toLowerCase();
    }

    function firstToken(name) {
        var t = normalize(name).replace(/[^a-z\s._]/g, ' ').trim().split(/[\s._]+/);
        return t[0] || '';
    }

    /* ---- Heuristica de genero de uma pessoa ---- */
    function guessGender(person) {
        if (!person) return 'unknown';
        var candidates = [];
        if (person.full_name) candidates.push(firstToken(person.full_name));
        if (person.username) {
            // tenta separar nome no username (ex.: "ana.souza", "carlos_lima")
            candidates.push(firstToken(person.username));
        }
        for (var i = 0; i < candidates.length; i++) {
            var t = candidates[i];
            if (!t || t.length < 2) continue;
            if (FEMALE_SET[t]) return 'female';
            if (MALE_SET[t]) return 'male';
        }
        // Fallback fraco por terminacao (nomes latinos): termina em 'a' -> feminino
        var main = candidates[0] || '';
        if (main.length >= 3) {
            var last = main.charAt(main.length - 1);
            if (last === 'a') return 'female';
            if (last === 'o') return 'male';
        }
        return 'unknown';
    }

    function getTargetGender() {
        try {
            var g = localStorage.getItem('insta_target_gender');
            if (g === 'male' || g === 'female') return g;
            var quiz = JSON.parse(localStorage.getItem('insta_quiz') || '{}');
            if (quiz && (quiz.gender === 'male' || quiz.gender === 'female')) return quiz.gender;
        } catch (e) {}
        return null;
    }

    function opposite(g) { return g === 'male' ? 'female' : g === 'female' ? 'male' : null; }

    function readArr(key) {
        try { var a = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(a) ? a : []; }
        catch (e) { return []; }
    }

    function dedupe(list) {
        var seen = Object.create(null), out = [];
        list.forEach(function (p) {
            var k = (p && (p.username || p.full_name) || '').toLowerCase();
            if (!k || seen[k]) return;
            seen[k] = 1; out.push(p);
        });
        return out;
    }

    /* Fallback names (usados so se a API nao trouxe following utilizavel) */
    var FALLBACK_F = [
        { username: 'ana.rocha', full_name: 'Ana Rocha' },
        { username: 'julia.mendes', full_name: 'Julia Mendes' },
        { username: 'carol.dias', full_name: 'Carol Dias' },
        { username: 'bea.almeida', full_name: 'Beatriz Almeida' },
        { username: 'lari.souza', full_name: 'Larissa Souza' }
    ];
    var FALLBACK_M = [
        { username: 'bruno.dias', full_name: 'Bruno Dias' },
        { username: 'diego.ramos', full_name: 'Diego Ramos' },
        { username: 'lucas.pereira', full_name: 'Lucas Pereira' },
        { username: 'rafa.lima', full_name: 'Rafael Lima' },
        { username: 'gui.costa', full_name: 'Guilherme Costa' }
    ];

    /**
     * Retorna a lista ordenada de "suspeitos": pessoas REAIS do genero
     * oposto ao alvo que o alvo segue. Cai para qualquer pessoa seguida
     * e por fim para nomes de fallback do genero certo.
     * @param {number} min minimo desejado (default 6)
     */
    function getSuspects(min) {
        min = min || 6;
        var targetG = getTargetGender();
        var want = opposite(targetG); // genero que queremos mostrar

        // seguir = quem o alvo segue (mais relevante); depois seguidores
        var following = readArr('instagram_following');
        var followers = dedupe(readArr('followers').concat(readArr('instagram_followers')));

        var pool = dedupe(following.concat(followers))
            .filter(function (p) { return p && p.username; });

        var withGender = pool.filter(function (p) { return p.profile_pic_url; });

        var matched = [], others = [];
        withGender.forEach(function (p) {
            var g = guessGender(p);
            if (want && g === want) matched.push(p);
            else others.push(p);
        });

        var result = matched.slice();
        // completa com os demais reais (mantendo ordem) ate atingir o minimo
        for (var i = 0; i < others.length && result.length < min; i++) result.push(others[i]);

        // ultimo recurso: nomes de fallback do genero desejado
        if (result.length < min) {
            var fb = (want === 'male') ? FALLBACK_M : FALLBACK_F;
            for (var j = 0; result.length < min && j < fb.length; j++) result.push(fb[j]);
        }
        return result;
    }

    /** Pega um suspeito por indice estavel (mesma pessoa entre as telas). */
    function getSuspect(index) {
        var list = getSuspects(Math.max(6, (index || 0) + 1));
        if (!list.length) return null;
        return list[index % list.length];
    }

    /**
     * Pessoas do MESMO genero do alvo que ele segue (amigos) — usadas no
     * feed para dar aparencia de Instagram real. Cai para qualquer follow.
     */
    function getSameGenderFollows(min) {
        min = min || 6;
        var targetG = getTargetGender(); // queremos MESMO genero do alvo
        var following = readArr('instagram_following');
        var followers = dedupe(readArr('followers').concat(readArr('instagram_followers')));
        var pool = dedupe(following.concat(followers))
            .filter(function (p) { return p && p.username && p.profile_pic_url; });

        var matched = [], others = [];
        pool.forEach(function (p) {
            var g = guessGender(p);
            if (targetG && g === targetG) matched.push(p);
            else others.push(p);
        });
        var result = matched.slice();
        for (var i = 0; i < others.length && result.length < min; i++) result.push(others[i]);
        if (result.length < min) {
            var fb = (targetG === 'male') ? FALLBACK_M : FALLBACK_F;
            for (var j = 0; result.length < min && j < fb.length; j++) result.push(fb[j]);
        }
        return result;
    }

    w.InstaPeople = {
        guessGender: guessGender,
        getTargetGender: getTargetGender,
        getSuspects: getSuspects,
        getSuspect: getSuspect,
        getSameGenderFollows: getSameGenderFollows
    };
})(window);
