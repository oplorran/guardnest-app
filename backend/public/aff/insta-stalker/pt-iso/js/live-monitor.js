/**
 * Stalkea Live Monitor
 * Renders an animated stream of activity events about the searched profile.
 * Events are generic (online status, activity counts, peak times) — no claims
 * about specific interactions with named third parties.
 *
 * Strategy: pulsing LIVE banner + 6-12s interval pushing new events into a
 * 5-event stack. Each event triggers a subtle Web Audio beep. Creates
 * urgency loop ("things are happening now") — main conversion lever.
 */
(function() {
    'use strict';

    // Event template pool — generic activity, NO claims about interactions with specific people
    const EVENT_POOL = [
        { icon: '🟢', text: 'Online agora — sessão ativa', urgent: true },
        { icon: '📸', tpl: 'Curtiu uma publicação há {X} min' },
        { icon: '👁️', tpl: 'Viu um story há {X} min' },
        { icon: '⏰', tpl: 'Última atividade há {X} min' },
        { icon: '🔥', tpl: 'Pico de atividade detectado às {HH}:{MM}' },
        { icon: '📷', tpl: 'Novo conteúdo publicado há {X} dias' },
        { icon: '🔄', tpl: 'Foto de perfil alterada há {X} dias' },
        { icon: '📊', tpl: '{N} ações nas últimas 24h' },
        { icon: '💬', tpl: '{N} novos comentários detectados' },
        { icon: '❤️', tpl: '{N} curtidas dadas hoje' },
        { icon: '🟢', text: 'Nova sessão iniciada', urgent: true },
        { icon: '🌙', tpl: 'Ativo durante a madrugada ({N}× esta semana)' },
        { icon: '📍', tpl: 'Mudança no padrão de atividade detectada' }
    ];

    // Web Audio: subtle beep on each event
    let audioContext = null;
    let audioUnlocked = false;

    function unlockAudio() {
        if (audioUnlocked) return;
        try {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
            audioUnlocked = true;
        } catch (e) { /* ignore */ }
    }

    function playBeep() {
        if (!audioContext) return;
        try {
            const osc = audioContext.createOscillator();
            const gain = audioContext.createGain();
            osc.frequency.value = 880; // A5 — gentle
            osc.type = 'sine';
            gain.gain.value = 0;
            osc.connect(gain);
            gain.connect(audioContext.destination);
            const now = audioContext.currentTime;
            osc.start(now);
            gain.gain.linearRampToValueAtTime(0.04, now + 0.01);
            gain.gain.linearRampToValueAtTime(0, now + 0.18);
            osc.stop(now + 0.2);
        } catch (e) { /* ignore */ }
    }

    function pickEvent() {
        const tpl = EVENT_POOL[Math.floor(Math.random() * EVENT_POOL.length)];
        let text = tpl.text || tpl.tpl || '';
        text = text.replace('{X}', Math.floor(Math.random() * 30) + 1);
        text = text.replace('{N}', Math.floor(Math.random() * 50) + 5);
        const now = new Date();
        text = text.replace('{HH}', String(now.getHours()).padStart(2, '0'));
        text = text.replace('{MM}', String(Math.floor(Math.random() * 60)).padStart(2, '0'));
        return { icon: tpl.icon, text, urgent: !!tpl.urgent };
    }

    function showEvent(event) {
        const stack = document.getElementById('live-events-stack');
        if (!stack) return;

        const el = document.createElement('div');
        el.className = 'live-event' + (event.urgent ? ' urgent' : '');
        el.innerHTML =
            '<span class="live-event-icon">' + event.icon + '</span>' +
            '<span class="live-event-text">' + event.text + '</span>' +
            '<span class="live-event-time">agora mesmo</span>';

        stack.insertBefore(el, stack.firstChild);
        playBeep();

        // Trigger entrance animation
        requestAnimationFrame(function() { el.classList.add('show'); });

        // Update timestamps on older events
        Array.prototype.forEach.call(stack.children, function(child, idx) {
            if (idx === 0) return;
            const timeEl = child.querySelector('.live-event-time');
            if (timeEl) timeEl.textContent = 'há ' + idx + ' min';
        });

        // Keep stack at 5 max
        while (stack.children.length > 5) {
            stack.removeChild(stack.lastChild);
        }
    }

    function init() {
        const username =
            localStorage.getItem('username') ||
            localStorage.getItem('espionado_username') ||
            (function() {
                try { return (JSON.parse(localStorage.getItem('instagram_profile') || '{}').username) || ''; }
                catch (e) { return ''; }
            })() ||
            'usuario';

        const usernameEl = document.getElementById('live-username');
        if (usernameEl) usernameEl.textContent = '@' + username;

        // Unlock audio on first user interaction (browser policy)
        const unlock = function() {
            unlockAudio();
            document.removeEventListener('click', unlock);
            document.removeEventListener('touchstart', unlock);
        };
        document.addEventListener('click', unlock);
        document.addEventListener('touchstart', unlock);

        // First event: dramatic delay
        setTimeout(function() { showEvent(pickEvent()); }, 1500);

        // Subsequent events every 6-12 seconds
        function scheduleNext() {
            const delay = 6000 + Math.random() * 6000;
            setTimeout(function() {
                showEvent(pickEvent());
                scheduleNext();
            }, delay);
        }
        scheduleNext();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
