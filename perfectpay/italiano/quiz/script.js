(function() {
    'use strict';

    var DEST = ((window.__ZS_VPATH||location.pathname).indexOf('/quiz/') !== -1) ? '../dashboard.html' : 'dashboard.html';
    var _fromPhone = (window.location.search.indexOf('from_phone=true') !== -1);
    var TOTAL = 8;
    var ACTIVE = TOTAL - 1; /* GENDER_Q1_REMOVED_V1 */
    var ANALYSIS_MS = 10000;

    var LOGS = [
        'Analisi dei comportamenti digitali...',
        'Valutazione degli indicatori di protezione del telefono...',
        'Misurazione del livello di connessione emotiva...',
        'Incrocio della profondità del legame con il livello di accesso...',
        'Valutazione degli schemi emotivi e di intimità...',
        'Rilevamento dei segnali di compensazione del senso di colpa...',
        'Confronto con 127.493 analisi precedenti...',
        'Verifica della soglia di connessione...',
        'Generazione della diagnosi personalizzata...'
    ];

    var SIGNAL_MAP = {
        2: { a: 'Motivo legittimo: sospetto fondato che richiede un\'indagine', b: 'Dubbi iniziali che richiedono un chiarimento' },
        3: { a: 'Prontezza emotiva confermata per ricevere informazioni sensibili', b: 'Prontezza parziale — monitoraggio consigliato' },
        4: { a: 'Esposizione prolungata allo stress emotivo — caso prioritario', b: 'Impatto recente ma crescente sulla salute mentale' },
7: { a: 'Legame emotivo verificato — forza di connessione sufficiente per un accesso completo', b: 'Legame parziale rilevato — forza di connessione sotto la soglia' },
        8: { a: 'Accettazione completa delle condizioni e responsabilità', b: 'Accettazione con riserve — profilo prudente' }
    };

    var LEVELS = {
        high: {
            label: 'ACCESSO IMMEDIATO APPROVATO',
            color: '#22c55e',
            headline: 'Verifica completata. Sei stato approvato per un accesso immediato.',
            diag: 'Le tue risposte dimostrano un <strong>bisogno reale e una maturità emotiva</strong> per utilizzare questo strumento. Il tuo profilo soddisfa tutti i criteri di sicurezza. <strong>Accesso concesso senza restrizioni</strong> — approfittane finché il tuo posto è riservato.',
            stat: '97%'
        },
        moderate: {
            label: 'ACCESSO APPROVATO',
            color: '#f59e0b',
            headline: 'Verifica completata. Il tuo accesso è stato concesso.',
            diag: 'Il tuo profilo soddisfa i <strong>criteri minimi di sicurezza</strong>. Anche se alcune risposte indicano un\'esitazione, abbiamo individuato un bisogno reale. <strong>Il tuo accesso è stato approvato</strong> — ma è limitato e può scadere in qualsiasi momento.',
            stat: '83%'
        },
        low: {
            label: 'ACCESSO CONDIZIONATO',
            color: '#f59e0b',
            headline: 'Verifica completata. Accesso concesso con restrizioni.',
            diag: 'Anche se le tue risposte indicano un\'urgenza minore, il fatto che tu sia arrivato fin qui dimostra un <strong>bisogno che non può essere ignorato</strong>. Il tuo accesso è stato concesso a condizioni — <strong>agisci ora prima che scada</strong>.',
            stat: '64%'
        }
    };

    var state = {
        answers: {},
        score: 0,
        gender: null,
        currentScene: 0
    };

    document.addEventListener('DOMContentLoaded', function() {
        personalizeGreeting();
        typewriteHook();
        bindAll();
        /* QUIZ_NUDGE_V1 — recover idle users on start scene */
        try {
            var __nudgeBtn = document.getElementById('btnStart');
            if (!__nudgeBtn) return;
            var __nudgeFired = false;
            var __nudgeCancel = function() { __nudgeFired = true; };
            __nudgeBtn.addEventListener('click', __nudgeCancel, { once: true });
            setTimeout(function() {
                if (__nudgeFired) return;
                try {
                    __nudgeBtn.style.transition = 'transform 0.35s cubic-bezier(.34,1.56,.64,1), box-shadow 0.35s ease';
                    __nudgeBtn.style.boxShadow = '0 0 0 0 rgba(34,197,94,0.6)';
                    __nudgeBtn.style.transform = 'scale(1.05)';
                    setTimeout(function() {
                        __nudgeBtn.style.transform = 'scale(1)';
                        __nudgeBtn.style.boxShadow = '0 0 0 18px rgba(34,197,94,0)';
                    }, 350);
                    __nudgeBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                } catch(_) {}
                /* repeat pulse every 4s up to 3 times */
                var __pulses = 0;
                var __iv = setInterval(function() {
                    if (__nudgeFired || __pulses >= 3) { clearInterval(__iv); return; }
                    try {
                        __nudgeBtn.style.transform = 'scale(1.05)';
                        setTimeout(function() { __nudgeBtn.style.transform = 'scale(1)'; }, 300);
                    } catch(_) {}
                    __pulses++;
                }, 4000);
            }, 5000);
        } catch(_) {}
    });

    function personalizeGreeting() {
        var el = document.getElementById('hookGreeting');
        if (!el) return;
        var name = '';
        try { name = localStorage.getItem('userName') || ''; } catch(e) {}
        var first = (name || '').trim().split(' ')[0];
        if (first) {
            first = first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
            el.innerHTML = '<span>' + first + '</span>, dobbiamo verificare il tuo accesso.';
        } else {
            el.innerHTML = 'Ciao, dobbiamo verificare il tuo accesso.';
        }
        el.style.display = '';
    }

    function typewriteHook() {
        var el = document.getElementById('hookTitle');
        var segments = [
            { text: 'Ti sta ', cls: '' },
            { text: 'nascondendo', cls: 'word-green' },
            { text: '\n', cls: '' },
            { text: 'qualcosa', cls: '' },
            { text: ' ?', cls: '' }
        ];

        var plain = segments.map(function(s) { return s.text; }).join('');
        var idx = 0;
        el.innerHTML = '<span class="cursor"></span>';

        function tick() {
            if (idx >= plain.length) {
                renderFull();
                return;
            }
            idx++;
            renderPartial();
            var d = plain[idx - 1] === '\n' ? 180 : 35 + Math.random() * 25;
            setTimeout(tick, d);
        }

        function renderPartial() {
            var html = '', pos = 0;
            segments.forEach(function(s) {
                var end = pos + s.text.length;
                var vis = Math.max(0, Math.min(idx, end) - pos);
                var t = s.text.substring(0, vis).replace(/\n/g, '<br>');
                if (vis > 0) html += s.cls ? '<span class="' + s.cls + '">' + t + '</span>' : t;
                pos = end;
            });
            el.innerHTML = html + '<span class="cursor"></span>';
        }

        function renderFull() {
            var html = '';
            segments.forEach(function(s) {
                var t = s.text.replace(/\n/g, '<br>');
                html += s.cls ? '<span class="' + s.cls + '">' + t + '</span>' : t;
            });
            el.innerHTML = html;
        }

        setTimeout(tick, 700);
    }

    function bindAll() {
        document.getElementById('btnStart').addEventListener('click', function() {
            /* GENDER_Q1_REMOVED_V1: gender já vem do modal de dashboard.html */
            var gp = '';
            try {
                gp = new URLSearchParams(window.location.search).get('gender')
                    || localStorage.getItem('targetGender') || '';
            } catch(_){}
            if (gp) {
                state.gender = gp;
                state.answers[1] = { value: gp, points: 0 };
            }
            goToScene(2);
            if (typeof FacebookCAPI !== 'undefined') {
                FacebookCAPI.trackEvent('QuizStarted', { content_name: 'Quiz' });
            } else if (typeof fbq === 'function') {
                fbq('trackCustom', 'QuizStarted');
            }
        });

        document.querySelectorAll('.opt[data-q]').forEach(function(btn) {
            btn.addEventListener('click', function() { onSelect(btn); });
        });
    }

    function onSelect(btn) {
        var q = parseInt(btn.dataset.q);
        var v = btn.dataset.v;
        var p = parseInt(btn.dataset.p);

        state.answers[q] = { value: v, points: p };
        state.score = Object.values(state.answers).reduce(function(s, a) { return s + a.points; }, 0);
        /* GENDER_Q1_REMOVED_V1: Q1 desativada — não sobrescrever targetGender aqui */

        (btn.closest('.opts') ? btn.closest('.opts').querySelectorAll('.opt') : document.querySelectorAll('.opt[data-q="' + q + '"]')).forEach(function(o) { o.classList.remove('selected'); });
        btn.classList.add('selected');
        if (navigator.vibrate) navigator.vibrate(25);

        setTimeout(function() {
            if (q < TOTAL) {
                goToScene(q + 1);
            } else {
                goToScene('analysis');
                runAnalysis();
            }
        }, 450);
    }

    function goToScene(id) {
        var cur = document.querySelector('.scene.active');
        var next = document.querySelector('[data-scene="' + id + '"]');
        if (!next) return;

        if (typeof id === 'number' && id >= 1 && id <= TOTAL) {
            showProgress(id);
        } else {
            hideProgress();
        }

        if (cur) {
            cur.classList.add('leaving');
            cur.classList.remove('active');
            setTimeout(function() { cur.classList.remove('leaving'); }, 400);
        }

        setTimeout(function() {
            next.classList.add('active');
            state.currentScene = id;
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 120);
    }

    function showProgress(q) {
        var bar = document.getElementById('topbar');
        bar.classList.add('visible');
        document.getElementById('topbarFill').style.width = (((q - 1) / ACTIVE) * 100) + '%';
        document.getElementById('topbarLabel').textContent = (q - 1) + ' su ' + ACTIVE;
    }

    function hideProgress() {
        document.getElementById('topbar').classList.remove('visible');
    }

    function runAnalysis() {
        var pctEl = document.getElementById('scanPct');
        var logEl = document.getElementById('analysisLog');
        var headEl = document.getElementById('analysisHeadline');
        var subEl = document.getElementById('analysisSub');
        var start = Date.now();

        logEl.innerHTML = '';
        LOGS.forEach(function(text) {
            var div = document.createElement('div');
            div.className = 'log-line';
            div.innerHTML = '<span class="log-dot"></span><span>' + text + '</span>';
            logEl.appendChild(div);
        });

        var lines = logEl.querySelectorAll('.log-line');
        var step = ANALYSIS_MS / (LOGS.length + 1);

        lines.forEach(function(line, i) {
            setTimeout(function() { line.classList.add('show', 'processing'); }, step * i);
            setTimeout(function() { line.classList.remove('processing'); line.classList.add('done'); }, step * i + step * 0.7);
        });

        var pctI = setInterval(function() {
            var el = Date.now() - start;
            var raw = el / ANALYSIS_MS;
            var eased = 1 - Math.pow(1 - Math.min(raw, 1), 2.5);
            pctEl.textContent = Math.round(eased * 100);
            if (raw >= 1) clearInterval(pctI);
        }, 50);

        setTimeout(function() {
            headEl.style.opacity = '0';
            subEl.style.opacity = '0';
            setTimeout(function() {
                headEl.textContent = 'Diagnosi quasi pronta...';
                subEl.textContent = 'Finalizzazione del risultato';
                headEl.style.opacity = '1';
                subEl.style.opacity = '1';
            }, 300);
        }, ANALYSIS_MS * 0.55);

        setTimeout(function() {
            headEl.style.opacity = '0';
            subEl.style.opacity = '0';
            setTimeout(function() {
                headEl.textContent = 'Risultato pronto.';
                subEl.textContent = '';
                headEl.style.opacity = '1';
            }, 300);
        }, ANALYSIS_MS * 0.88);

        setTimeout(function() {
            try { showResult(); } catch(e) { console.error('showResult error:', e); goToScene('result'); }
        }, ANALYSIS_MS + 1000);
    }

    function showResult() {
        var maxScore = ACTIVE * 15;
        var rawPct = Math.round((state.score / maxScore) * 100);
        var displayPct = Math.max(65, Math.min(rawPct + 20, 97));

        var key = displayPct >= 75 ? 'high' : displayPct >= 50 ? 'moderate' : 'low';
        var level = LEVELS[key];
        var c = level.color;

        var el;
        el = document.getElementById('resLevel');
        if (el) { el.textContent = level.label; el.style.color = c; }
        el = document.getElementById('resHeadline');
        if (el) el.textContent = level.headline;
        el = document.getElementById('resStat');
        if (el) el.textContent = level.stat;
        el = document.getElementById('resNumber');
        if (el) el.style.color = c;
        el = document.querySelector('.res-pct');
        if (el) el.style.color = c;

        var diagBox = document.getElementById('resDiagnosis');
        if (diagBox) {
            diagBox.style.borderLeftColor = c;
            var svgEl = diagBox.querySelector('.diag-header svg');
            if (svgEl) svgEl.style.stroke = c;
        }
        el = document.getElementById('diagText');
        if (el) el.innerHTML = level.diag;

        var signalsList = document.getElementById('signalsList');
        if (signalsList) {
            signalsList.innerHTML = '';
            var delay = 0;
            for (var q = 2; q <= TOTAL; q++) {
                var ans = state.answers[q];
                if (!ans) continue;
                var map = SIGNAL_MAP[q];
                if (!map) continue;
                var signalText = map[ans.value];
                if (!signalText) continue;

                var isYellow = ans.value === 'b';
                var div = document.createElement('div');
                div.className = 'signal-item' + (isYellow ? ' yellow' : '');
                div.style.animationDelay = (delay * 0.1) + 's';
                div.innerHTML = '<span class="signal-dot"></span>' + signalText;
                signalsList.appendChild(div);
                delay++;
            }
        }

        var arc = document.getElementById('resArc');
        var circumference = 276.46;
        var offset = circumference - (circumference * displayPct / 100);

        var url = DEST + '?from_quiz=true&score=' + displayPct;
        try {
            var params = window.location.search;
            if (typeof TrackingUtils !== 'undefined') {
                var baseUrl = DEST + (params || '') + (params ? '&' : '?') + 'from_quiz=true&score=' + displayPct;
                url = TrackingUtils.appendUTMs(baseUrl);
            } else {
                if (!params || params.indexOf('utm_source') === -1) {
                    var utmKeys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
                    var stored = [];
                    utmKeys.forEach(function(k) { var v = localStorage.getItem(k); if (v) stored.push(k + '=' + encodeURIComponent(v)); });
                    if (stored.length) params = (params ? params + '&' : '?') + stored.join('&');
                }
                var sep = params ? '&' : '?';
                url = DEST + params + sep + 'from_quiz=true&score=' + displayPct;
            }
        } catch(e) { console.error('URL build error:', e); }

        if (_fromPhone) {
            var gp = state.gender || localStorage.getItem('targetGender') || '';
            url = '../phone.html?resume=true' + (gp ? '&gender=' + gp : '');
        }

        goToScene('result');

        var ctaF = document.getElementById('ctaFinal');
        var ctaS = document.getElementById('ctaSecondary');
        if (ctaF) { ctaF.href = url; ctaF.onclick = function() { window.location.href = url; }; }
        if (ctaS) { ctaS.href = url; ctaS.onclick = function() { window.location.href = url; }; }

        startAccessCountdown();

        setTimeout(function() {
            if (arc) {
                arc.style.stroke = c;
                arc.style.strokeDashoffset = offset;
            }
            countUp('resNumber', 0, displayPct, 2500);
        }, 500);

        try {
            var quizData = {
                score: displayPct,
                level: level.label,
                gender: state.gender || 'unknown',
                signals: Object.keys(state.answers).filter(function(k) {
                    return state.answers[k].value === 'a';
                }).length
            };
            if (typeof FacebookCAPI !== 'undefined') {
                FacebookCAPI.trackEvent('QuizCompleted', Object.assign({ content_name: 'Quiz' }, quizData));
            } else if (typeof fbq === 'function') {
                fbq('trackCustom', 'QuizCompleted', quizData);
            }
        } catch(e) { console.error('Quiz tracking error:', e); }
    }

    function startAccessCountdown() {
        var COUNTDOWN_KEY = 'accessExpiresAt';
        var SLOTS_KEY = 'accessSlots';
        var DURATION = 15 * 60 * 1000;

        var expiresAt = localStorage.getItem(COUNTDOWN_KEY);
        if (!expiresAt) {
            expiresAt = Date.now() + DURATION;
            localStorage.setItem(COUNTDOWN_KEY, expiresAt);
            localStorage.setItem(SLOTS_KEY, Math.floor(Math.random() * 3) + 2);
        }
        expiresAt = parseInt(expiresAt);

        var box = document.getElementById('resCountdownBox');
        var timerEl = document.getElementById('countdownTimer');
        var slotsEl = document.getElementById('countdownSlots');
        if (!box || !timerEl) return;

        var slots = parseInt(localStorage.getItem(SLOTS_KEY)) || 3;
        if (slotsEl) slotsEl.textContent = slots;

        box.style.display = '';

        function tick() {
            var remaining = Math.max(0, expiresAt - Date.now());
            var mins = Math.floor(remaining / 60000);
            var secs = Math.floor((remaining % 60000) / 1000);
            timerEl.textContent = (mins < 10 ? '0' : '') + mins + ':' + (secs < 10 ? '0' : '') + secs;

            if (mins < 5) timerEl.classList.add('urgent');
            else timerEl.classList.remove('urgent');

            if (remaining > 0) setTimeout(tick, 1000);
        }
        tick();
    }

    function countUp(id, from, to, duration) {
        var el = document.getElementById(id);
        var startT = performance.now();
        function frame(ts) {
            var p = Math.min((ts - startT) / duration, 1);
            var eased = 1 - Math.pow(1 - p, 3);
            el.textContent = Math.round(from + (to - from) * eased);
            if (p < 1) requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

})();
