(function(){

    // ============================================
    // VIP PROCESSING OVERLAY - REMOVED FOR BETTER CONVERSION
    // ============================================
    // Overlay removed - content displays immediately
    // Page view is tracked via upsell-tracking.js

    // ============================================
    // COUNTDOWN TIMER
    // ============================================
    const STORAGE_KEY = 'upsell3_timer_end';
    const TIMER_DURATION = 10 * 60; // 10 minutes
    let totalSeconds;
    
    function initTimer() {
        const savedEndTime = localStorage.getItem(STORAGE_KEY);
        if (savedEndTime) {
            const now = Math.floor(Date.now() / 1000);
            const remaining = parseInt(savedEndTime) - now;
            totalSeconds = remaining > 0 ? remaining : 0;
        } else {
            totalSeconds = TIMER_DURATION;
            const endTime = Math.floor(Date.now() / 1000) + totalSeconds;
            localStorage.setItem(STORAGE_KEY, endTime);
        }
    }
    
    function restartTimer() {
        totalSeconds = TIMER_DURATION;
        const endTime = Math.floor(Date.now() / 1000) + totalSeconds;
        localStorage.setItem(STORAGE_KEY, endTime);
    }
    
    var countdownEl = document.getElementById('countdown');
    var countdownCtaEl = document.getElementById('countdown-cta');
    
    function format(seconds){
        if (seconds < 0) seconds = 0;
        var m = Math.floor(seconds / 60);
        var s = seconds % 60;
        return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    
    function updateTimer() {
        var formatted = format(totalSeconds);
        if (countdownEl) countdownEl.textContent = formatted;
        if (countdownCtaEl) countdownCtaEl.textContent = formatted;
    }
    
    function tick(){
        if (totalSeconds <= 0) {
            restartTimer();
            updateTimer();
            
            // Visual feedback when timer restarts
            var timerBar = document.querySelector('.timer-bar');
            if (timerBar) {
                timerBar.classList.add('timer-restarted');
                setTimeout(function() {
                    timerBar.classList.remove('timer-restarted');
                }, 1000);
            }
            return;
        }
        totalSeconds -= 1;
        updateTimer();
    }
    
    initTimer();
    updateTimer();
    setInterval(tick, 1000);

    // ============================================
    // STATIC ACTIVITY FEED - FIXED LIST OF BUYERS
    // ============================================
    var staticBuyers = [
        { name: 'Ana M.', location: 'São Paulo', action: 'obteve o processamento prioritário VIP', time: 'há 2 minutos' },
        { name: 'Lucas D.', location: 'Rio de Janeiro', action: 'pulou a espera de 3 dias', time: 'há 4 minutos' },
        { name: 'Beatriz W.', location: 'Belo Horizonte', action: 'desbloqueou resultados instantâneos', time: 'há 5 minutos' },
        { name: 'Pedro R.', location: 'Brasília', action: 'fez upgrade para o acesso VIP', time: 'há 7 minutos' },
        { name: 'Juliana K.', location: 'Curitiba', action: 'obteve o processamento prioritário VIP', time: 'há 9 minutos' },
        { name: 'Rafael T.', location: 'Porto Alegre', action: 'pulou a espera de 3 dias', time: 'há 11 minutos' },
        { name: 'Camila C.', location: 'Salvador', action: 'desbloqueou resultados instantâneos', time: 'há 14 minutos' },
        { name: 'Bruno B.', location: 'Fortaleza', action: 'fez upgrade para o acesso VIP', time: 'há 16 minutos' },
        { name: 'Larissa L.', location: 'Recife', action: 'obteve o processamento prioritário VIP', time: 'há 18 minutos' },
        { name: 'Thiago H.', location: 'Campinas', action: 'pulou a espera de 3 dias', time: 'há 21 minutos' },
        { name: 'Mariana P.', location: 'Goiânia', action: 'desbloqueou resultados instantâneos', time: 'há 24 minutos' },
        { name: 'Gabriel G.', location: 'Manaus', action: 'fez upgrade para o acesso VIP', time: 'há 27 minutos' },
        { name: 'Fernanda S.', location: 'Belém', action: 'obteve o processamento prioritário VIP', time: 'há 31 minutos' },
        { name: 'Diego N.', location: 'Natal', action: 'pulou a espera de 3 dias', time: 'há 35 minutos' },
        { name: 'Patrícia F.', location: 'Florianópolis', action: 'desbloqueou resultados instantâneos', time: 'há 38 minutos' }
    ];
    
    var activityFeed = document.getElementById('activityFeed');
    
    function initActivityFeed() {
        if (!activityFeed) return;
        
        // Create all static items with organized layout
        staticBuyers.forEach(function(buyer) {
            var item = document.createElement('div');
            item.className = 'activity-item';
            item.innerHTML = 
                '<span class="activity-icon">✅</span>' +
                '<div class="activity-content">' +
                    '<span class="activity-name">' + buyer.name + ' de ' + buyer.location + '</span>' +
                    '<span class="activity-action">' + buyer.action + '</span>' +
                '</div>' +
                '<span class="activity-time">' + buyer.time + '</span>';
            activityFeed.appendChild(item);
        });
    }
    
    // Initialize feed
    initActivityFeed();

    // ============================================
    // FOOTER YEAR
    // ============================================
    var yearEl = document.getElementById('year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    // ============================================
    // URGENCY EFFECTS
    // ============================================
    function addUrgencyEffects() {
        var urgencyCard = document.querySelector('.urgency-card');
        if (urgencyCard) {
            urgencyCard.style.animation = 'gentle-glow 2s ease-in-out infinite alternate';
        }
    }

    window.addEventListener('load', addUrgencyEffects);

    // ============================================
    // FADE-IN ANIMATIONS
    // ============================================
    var style = document.createElement('style');
    style.textContent = `
        @keyframes gentle-glow {
            0% { box-shadow: 0 4px 12px rgba(220, 53, 69, 0.1); }
            100% { box-shadow: 0 8px 24px rgba(220, 53, 69, 0.25); }
        }
        @keyframes fadeInUp {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .fade-in { animation: fadeInUp 0.6s ease forwards; }
    `;
    document.head.appendChild(style);

    var sections = document.querySelectorAll('.testimonial, .benefits, .urgency, .final-cta');
    sections.forEach(function(section, index) {
        section.style.animationDelay = (index * 0.15) + 's';
        section.classList.add('fade-in');
    });


})();
