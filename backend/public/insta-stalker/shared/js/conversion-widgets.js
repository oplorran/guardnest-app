/* =============================================================
   Gram Detect — conversion widgets (self-contained)
   1) Prova social ao vivo (toasts estilo FOMO + contador "vendo agora")
   2) Modal de retencao quando o timer esta acabando / exit-intent
   Cada pagina configura via window.CONVERSION_CONFIG antes de incluir:
     { social: true, viewers: true, exit: true, exitCta: 'cta.html' }
   ============================================================= */
(function (w, d) {
    'use strict';
    if (w.__CONV_WIDGETS__) return;
    w.__CONV_WIDGETS__ = true;

    var CFG = w.CONVERSION_CONFIG || {};
    var isEs = (d.documentElement.lang || '').toLowerCase().indexOf('es') === 0
        || /\/insta-stalker\/es\//.test((window.__ZS_VPATH||location.pathname));
    var isFr = (d.documentElement.lang || '').toLowerCase().indexOf('fr') === 0
        || /\/insta-stalker\/fr\//.test((window.__ZS_VPATH||location.pathname)) || /\/insta-fr(\/|$)/.test((window.__ZS_VPATH||location.pathname));
    var isPt = (d.documentElement.lang || '').toLowerCase().indexOf('pt') === 0
        || /\/insta-stalker\/pt\//.test((window.__ZS_VPATH||location.pathname)) || /\/insta-pt(\/|$)/.test((window.__ZS_VPATH||location.pathname));
    var isIt = (d.documentElement.lang || '').toLowerCase().indexOf('it') === 0
        || /\/insta-stalker\/it\//.test((window.__ZS_VPATH||location.pathname)) || /\/insta-it(\/|$)/.test((window.__ZS_VPATH||location.pathname));
    var isDe = (d.documentElement.lang || '').toLowerCase().indexOf('de') === 0
        || /\/insta-stalker\/de\//.test((window.__ZS_VPATH||location.pathname)) || /\/insta-de(\/|$)/.test((window.__ZS_VPATH||location.pathname));

    /* ---------------- estilos ---------------- */
    var css = ''
        + '.cv-fomo{position:fixed;left:12px;bottom:96px;z-index:9400;display:flex;flex-direction:column;gap:8px;pointer-events:none;max-width:82vw;transition:opacity .25s}'
        + '.cv-fomo.cv-hidden,.cv-viewers.cv-hidden{opacity:0!important;pointer-events:none!important}'
        + '.cv-toast{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid rgba(0,0,0,.06);'
        + 'box-shadow:0 10px 30px rgba(0,0,0,.16);border-radius:14px;padding:9px 12px 9px 9px;'
        + 'transform:translateX(-120%);opacity:0;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .45s;pointer-events:auto}'
        + '.cv-toast.show{transform:translateX(0);opacity:1}'
        + '.cv-toast .cv-ic{width:38px;height:38px;border-radius:50%;flex:none;display:grid;place-items:center;'
        + 'font-size:18px;color:#fff;background:linear-gradient(135deg,#fa7e1e,#d62976 55%,#4f5bd5)}'
        + '.cv-toast .cv-tx{font-size:12.5px;line-height:1.35;color:#111}'
        + '.cv-toast .cv-tx b{font-weight:800}'
        + '.cv-toast .cv-tm{display:block;font-size:10.5px;color:#8e8e8e;margin-top:1px}'
        + '.cv-viewers{position:fixed;left:12px;bottom:150px;z-index:9399;display:flex;align-items:center;gap:7px;transition:opacity .25s;'
        + 'background:rgba(17,17,17,.86);color:#fff;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;'
        + 'box-shadow:0 6px 18px rgba(0,0,0,.22);backdrop-filter:blur(6px)}'
        + '.cv-viewers .cv-live{width:8px;height:8px;border-radius:50%;background:#25d366;box-shadow:0 0 0 0 rgba(37,211,102,.7);animation:cvpulse 1.6s infinite}'
        + '@keyframes cvpulse{0%{box-shadow:0 0 0 0 rgba(37,211,102,.6)}70%{box-shadow:0 0 0 7px rgba(37,211,102,0)}100%{box-shadow:0 0 0 0 rgba(37,211,102,0)}}'
        + '.cv-mask{position:fixed;inset:0;z-index:10000;background:rgba(10,10,14,.72);backdrop-filter:blur(4px);'
        + 'display:none;align-items:center;justify-content:center;padding:22px}'
        + '.cv-mask.show{display:flex;animation:cvfade .25s ease}'
        + '@keyframes cvfade{from{opacity:0}to{opacity:1}}'
        + '.cv-modal{width:100%;max-width:360px;background:#fff;border-radius:22px;padding:26px 22px 22px;text-align:center;'
        + 'box-shadow:0 30px 80px rgba(0,0,0,.4);transform:translateY(14px) scale(.97);animation:cvpop .3s cubic-bezier(.2,.8,.2,1) forwards}'
        + '@keyframes cvpop{to{transform:translateY(0) scale(1)}}'
        + '.cv-modal .cv-emo{font-size:44px;line-height:1}'
        + '.cv-modal h3{font-size:20px;font-weight:900;margin:10px 0 6px;color:#111;letter-spacing:-.01em}'
        + '.cv-modal p{font-size:14px;color:#555;margin:0 0 16px;line-height:1.5}'
        + '.cv-modal p b{color:#d62976}'
        + '.cv-modal .cv-go{display:block;width:100%;border:0;border-radius:14px;padding:15px;font-size:16px;font-weight:800;color:#fff;cursor:pointer;'
        + 'background:linear-gradient(135deg,#fa7e1e,#d62976 55%,#4f5bd5);box-shadow:0 12px 26px rgba(214,41,118,.4)}'
        + '.cv-modal .cv-cd{font-variant-numeric:tabular-nums}'
        + '.cv-modal .cv-dismiss{display:inline-block;margin-top:12px;font-size:12.5px;color:#9a9a9a;background:none;border:0;cursor:pointer;text-decoration:underline}';
    var st = d.createElement('style'); st.textContent = css; d.head.appendChild(st);

    /* ---------------- overlay awareness ----------------
       Os widgets (toasts/pill) nao podem COBRIR modais, bottom-sheets ou o
       botao fixo de CTA. Detectamos qualquer overlay grande (fixed/absolute,
       z alto, cobrindo boa parte da tela) que NAO seja nosso e escondemos os
       widgets enquanto ele estiver visivel. */
    function overlayOpen() {
        try {
            var vw = window.innerWidth, vh = window.innerHeight;
            var nodes = d.querySelectorAll('div,section,aside,dialog');
            for (var i = 0; i < nodes.length; i++) {
                var n = nodes[i];
                var cn = String(n.className || '');
                if (cn.indexOf('cv-') === 0) continue;
                var cs = getComputedStyle(n);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.1) continue;
                if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
                var z = parseInt(cs.zIndex, 10);
                if (!(z >= 1000)) continue;
                var r = n.getBoundingClientRect();
                if (r.width * r.height > vw * vh * 0.28 && r.bottom > vh * 0.5) return true;
            }
        } catch (e) {}
        return false;
    }
    /* Colisao com CTA: os toasts/pill ficam fixos no canto inferior esquerdo.
       Se um botao de acao (planos, sticky "unlock", botao do popup de DM, etc.)
       cair nessa faixa, escondemos os widgets pra NUNCA cobrir um CTA. A zona e
       calculada a partir da posicao fixa dos widgets (bottom 88-220px, esq.). */
    function ctaNearWidgets() {
        try {
            var vh = window.innerHeight;
            var zone = { left: 0, right: 360, top: vh - 230, bottom: vh - 78 };
            var sel = 'button.btn, .btn-gradient, .btn-basic, .float-cta, [data-checkout], .u-btn,'
                + ' .dm-lock-cta, [class*="unlock" i], [id*="unlock" i]';
            var btns = d.querySelectorAll(sel);
            for (var i = 0; i < btns.length; i++) {
                var b = btns[i];
                if (String(b.className || '').indexOf('cv-') === 0) continue;
                var cs = getComputedStyle(b);
                if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.1) continue;
                var r = b.getBoundingClientRect();
                if (r.width * r.height < 40) continue;
                if (r.right < zone.left || r.left > zone.right || r.bottom < zone.top || r.top > zone.bottom) continue;
                return true;
            }
        } catch (e) {}
        return false;
    }
    (function watchOverlays() {
        function tick() {
            var open = overlayOpen() || ctaNearWidgets();
            var f = d.querySelector('.cv-fomo'), v = d.querySelector('.cv-viewers');
            if (f) f.classList.toggle('cv-hidden', open);
            if (v) v.classList.toggle('cv-hidden', open);
        }
        setInterval(tick, 400);
        w.addEventListener('scroll', function () { tick(); }, { passive: true });
        d.addEventListener('click', function () { setTimeout(tick, 60); }, true);
    })();

    function initials(name) {
        var s = String(name || 'A').replace(/^@/, '').trim();
        return (s[0] || 'A').toUpperCase();
    }

    /* ---------------- prova social (toasts) ---------------- */
    var NAMES = ['Michael', 'Jessica', 'David', 'Ashley', 'James', 'Emily', 'Robert', 'Sarah', 'Daniel',
        'Amanda', 'Chris', 'Megan', 'Ryan', 'Laura', 'Kevin', 'Rachel', 'Brandon', 'Nicole', 'Tyler', 'Hannah'];
    var CITIES = ['New York', 'Los Angeles', 'Miami', 'Chicago', 'Houston', 'Toronto', 'London', 'Dallas',
        'Atlanta', 'Phoenix', 'Seattle', 'Denver', 'Boston', 'San Diego'];
    var CITIES_ES = ['Madrid', 'Barcelona', 'Bogotá', 'Ciudad de México', 'Lima', 'Buenos Aires', 'Santiago', 'Sevilla', 'Valencia'];
    var CITIES_FR = ['Paris', 'Marseille', 'Lyon', 'Toulouse', 'Nice', 'Bordeaux', 'Lille', 'Nantes', 'Bruxelles', 'Genève', 'Montréal'];
    var CITIES_PT = ['São Paulo', 'Rio de Janeiro', 'Belo Horizonte', 'Brasília', 'Curitiba', 'Porto Alegre', 'Salvador', 'Fortaleza', 'Lisboa', 'Porto', 'Recife'];
    var CITIES_IT = ['Roma', 'Milano', 'Napoli', 'Torino', 'Palermo', 'Genova', 'Bologna', 'Firenze', 'Bari', 'Catania', 'Venezia'];
    var CITIES_DE = ['Berlin', 'München', 'Hamburg', 'Köln', 'Frankfurt', 'Stuttgart', 'Düsseldorf', 'Wien', 'Zürich', 'Leipzig', 'Dresden'];

    function toastText(name, city) {
        var opts = isPt ? [
            '<b>' + name + '</b> de ' + city + ' acabou de <b>desbloquear o relatório completo</b>',
            'Foram encontradas <b>' + (3 + Math.floor(Math.random() * 6)) + ' conversas ocultas</b> em um perfil',
            '<b>' + name + '</b> revelou a <b>localização real</b> do parceiro(a)',
            '<b>' + name + '</b> deixou uma avaliação ⭐⭐⭐⭐⭐',
            'Foram detectadas <b>' + (2 + Math.floor(Math.random() * 5)) + ' fotos privadas</b> em uma análise'
        ] : isFr ? [
            '<b>' + name + '</b> de ' + city + ' vient de <b>débloquer le rapport complet</b>',
            '<b>' + (3 + Math.floor(Math.random() * 6)) + ' conversations cachées</b> ont été trouvées sur un profil',
            '<b>' + name + '</b> a révélé la <b>localisation réelle</b> de son/sa partenaire',
            '<b>' + name + '</b> a laissé un avis ⭐⭐⭐⭐⭐',
            '<b>' + (2 + Math.floor(Math.random() * 5)) + ' photos privées</b> ont été détectées lors d\u2019une analyse'
        ] : isEs ? [
            '<b>' + name + '</b> de ' + city + ' acaba de <b>desbloquear el informe</b>',
            'Se encontraron <b>' + (3 + Math.floor(Math.random() * 6)) + ' conversaciones ocultas</b> en un perfil',
            '<b>' + name + '</b> reveló la <b>ubicación real</b> de su pareja',
            '<b>' + name + '</b> dejó una reseña ⭐⭐⭐⭐⭐',
            'Se detectaron <b>' + (2 + Math.floor(Math.random() * 5)) + ' fotos privadas</b> en un análisis'
        ] : isIt ? [
            '<b>' + name + '</b> di ' + city + ' ha appena <b>sbloccato il rapporto completo</b>',
            'Sono state trovate <b>' + (3 + Math.floor(Math.random() * 6)) + ' conversazioni nascoste</b> su un profilo',
            '<b>' + name + '</b> ha rivelato la <b>posizione reale</b> del partner',
            '<b>' + name + '</b> ha lasciato una recensione ⭐⭐⭐⭐⭐',
            'Sono state rilevate <b>' + (2 + Math.floor(Math.random() * 5)) + ' foto private</b> in un\u2019analisi'
        ] : isDe ? [
            '<b>' + name + '</b> aus ' + city + ' hat gerade <b>den vollständigen Bericht freigeschaltet</b>',
            '<b>' + (3 + Math.floor(Math.random() * 6)) + ' versteckte Chats</b> wurden in einem Profil gefunden',
            '<b>' + name + '</b> hat den <b>echten Standort</b> des Partners aufgedeckt',
            '<b>' + name + '</b> hat eine ⭐⭐⭐⭐⭐ Bewertung hinterlassen',
            '<b>' + (2 + Math.floor(Math.random() * 5)) + ' private Fotos</b> wurden bei einer Analyse erkannt'
        ] : [
            '<b>' + name + '</b> from ' + city + ' just <b>unlocked the full report</b>',
            '<b>' + (3 + Math.floor(Math.random() * 6)) + ' hidden conversations</b> were found on a profile',
            '<b>' + name + '</b> revealed a partner\u2019s <b>real location</b>',
            '<b>' + name + '</b> left a ⭐⭐⭐⭐⭐ review',
            '<b>' + (2 + Math.floor(Math.random() * 5)) + ' private photos</b> were detected in an analysis'
        ];
        return opts[Math.floor(Math.random() * opts.length)];
    }
    function agoText() {
        var n = 1 + Math.floor(Math.random() * 40);
        return isPt ? ('há ' + n + ' s') : isFr ? ('il y a ' + n + ' s') : isEs ? ('hace ' + n + ' s') : isIt ? (n + ' s fa') : isDe ? ('vor ' + n + ' s') : (n + 's ago');
    }

    function startSocialProof() {
        var host = d.createElement('div'); host.className = 'cv-fomo'; d.body.appendChild(host);
        var toast = d.createElement('div'); toast.className = 'cv-toast';
        toast.innerHTML = '<div class="cv-ic"></div><div><span class="cv-tx"></span><span class="cv-tm"></span></div>';
        host.appendChild(toast);
        var ic = toast.querySelector('.cv-ic');
        var tx = toast.querySelector('.cv-tx');
        var tm = toast.querySelector('.cv-tm');
        var hideT;
        function show() {
            if (overlayOpen() || ctaNearWidgets()) return;
            var name = NAMES[Math.floor(Math.random() * NAMES.length)];
            var cityArr = isPt ? CITIES_PT : (isFr ? CITIES_FR : (isEs ? CITIES_ES : (isIt ? CITIES_IT : (isDe ? CITIES_DE : CITIES))));
            var city = cityArr[Math.floor(Math.random() * cityArr.length)];
            ic.textContent = initials(name);
            tx.innerHTML = toastText(name, city);
            tm.textContent = agoText();
            toast.classList.add('show');
            hideT = setTimeout(function () { toast.classList.remove('show'); }, 5200);
        }
        setTimeout(function loop() {
            show();
            setTimeout(loop, 5200 + 6000 + Math.random() * 5000);
        }, 6500);
    }

    /* ---------------- contador "vendo agora" ---------------- */
    function startViewers() {
        var pill = d.createElement('div'); pill.className = 'cv-viewers';
        var label = isPt ? 'pessoas analisando agora' : isFr ? 'personnes en train d\u2019analyser' : isEs ? 'personas analizando ahora' : isIt ? 'persone stanno analizzando ora' : isDe ? 'Personen analysieren gerade' : 'people analyzing right now';
        pill.innerHTML = '<span class="cv-live"></span><span><b class="cv-n"></b> ' + label + '</span>';
        d.body.appendChild(pill);
        var n = 210 + Math.floor(Math.random() * 180);
        var nEl = pill.querySelector('.cv-n');
        function upd() { nEl.textContent = n.toLocaleString(isPt ? 'pt-BR' : isEs ? 'es' : isFr ? 'fr-FR' : isIt ? 'it-IT' : isDe ? 'de-DE' : 'en-US'); }
        upd();
        setInterval(function () {
            n += Math.floor(Math.random() * 9) - 4;
            if (n < 180) n = 180 + Math.floor(Math.random() * 20);
            if (n > 460) n = 460 - Math.floor(Math.random() * 20);
            upd();
        }, 3500);
    }

    /* ---------------- modal de retencao / exit ---------------- */
    function armExitModal() {
        return; // POPUP DESLIGADO (pedido do gestor): remove o modal "Seu relatório está prestes a bloquear".
        var fired = false;
        var mask = d.createElement('div'); mask.className = 'cv-mask';
        var nMsgs = 12 + Math.floor(Math.random() * 7), nMedia = 7 + Math.floor(Math.random() * 6);
        var body = isPt ? {
            h: 'Espera! Seu relatório está prestes a bloquear',
            p: 'Em segundos, <b>' + nMedia + ' fotos privadas</b> e <b>' + nMsgs + ' mensagens</b> voltarão a ficar ocultas. Desbloqueie agora antes de perder o acesso.',
            go: 'Desbloquear agora', dismiss: 'Não, prefiro perder o acesso'
        } : isFr ? {
            h: 'Attends ! Ton rapport est sur le point de se verrouiller',
            p: 'Dans quelques secondes, <b>' + nMedia + ' photos privées</b> et <b>' + nMsgs + ' messages</b> vont être de nouveau masqués. Débloque-les maintenant avant de perdre l\u2019accès.',
            go: 'Débloquer maintenant', dismiss: 'Non, je préfère perdre l\u2019accès'
        } : isEs ? {
            h: '¡Espera! Tu informe está por bloquearse',
            p: 'En segundos, <b>' + nMedia + ' fotos privadas</b> y <b>' + nMsgs + ' mensajes</b> volverán a quedar ocultos. Desbloquéalos ahora antes de perder el acceso.',
            go: 'Desbloquear ahora', dismiss: 'No, prefiero perder el acceso'
        } : isIt ? {
            h: 'Aspetta! Il tuo rapporto sta per bloccarsi',
            p: 'Tra pochi secondi, <b>' + nMedia + ' foto private</b> e <b>' + nMsgs + ' messaggi</b> torneranno nascosti. Sbloccali ora prima di perdere l\u2019accesso.',
            go: 'Sblocca ora', dismiss: 'No, preferisco perdere l\u2019accesso'
        } : isDe ? {
            h: 'Warte! Dein Bericht wird gleich gesperrt',
            p: 'In wenigen Sekunden werden <b>' + nMedia + ' private Fotos</b> und <b>' + nMsgs + ' Nachrichten</b> wieder ausgeblendet. Schalte sie jetzt frei, bevor du den Zugriff verlierst.',
            go: 'Jetzt freischalten', dismiss: 'Nein, ich verzichte auf den Zugriff'
        } : {
            h: 'Wait! Your report is about to lock',
            p: 'In seconds, <b>' + nMedia + ' private photos</b> and <b>' + nMsgs + ' messages</b> will be hidden again. Unlock them now before you lose access.',
            go: 'Unlock now', dismiss: 'No, I\u2019ll lose the access'
        };
        mask.innerHTML = '<div class="cv-modal"><div class="cv-emo">⏳</div>'
            + '<h3>' + body.h + '</h3><p>' + body.p + '</p>'
            + '<button class="cv-go" type="button">🔓 ' + body.go + '</button>'
            + '<button class="cv-dismiss" type="button">' + body.dismiss + '</button></div>';
        d.body.appendChild(mask);
        var go = mask.querySelector('.cv-go');
        var dismiss = mask.querySelector('.cv-dismiss');
        function open() {
            if (fired) return; fired = true;
            mask.classList.add('show');
            try { if (w.buzz) w.buzz([20, 40, 20]); } catch (e) {}
        }
        go.addEventListener('click', function () { location.href = carry(CFG.exitCta || 'cta.html'); });
        dismiss.addEventListener('click', function () { mask.classList.remove('show'); });

        // gatilho por tempo: quando faltar < 60s no deadline compartilhado
        var KEY = 'insta_feed_deadline';
        var iv = setInterval(function () {
            var dl = parseInt(localStorage.getItem(KEY) || '0', 10);
            if (dl && (dl - Date.now()) < 60000 && (dl - Date.now()) > 0) { open(); clearInterval(iv); }
        }, 1000);
        // gatilho exit-intent (desktop): mouse saindo pelo topo
        d.addEventListener('mouseout', function (e) {
            if (!e.relatedTarget && e.clientY <= 0) open();
        });
    }

    function carry(url) {
        try {
            var qs = new URLSearchParams(location.search);
            ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'admin'].forEach(function (k) {
                var v = qs.get(k); if (v) url += (url.indexOf('?') === -1 ? '?' : '&') + k + '=' + encodeURIComponent(v);
            });
        } catch (e) {}
        return url;
    }

    function boot() {
        if (CFG.social !== false) startSocialProof();
        if (CFG.viewers !== false) startViewers();
        if (CFG.exit) armExitModal();
    }
    if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot); else boot();
})(window, document);
