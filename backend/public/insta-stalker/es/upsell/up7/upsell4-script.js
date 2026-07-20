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
        { name: 'Sofía M.', location: 'Madrid', action: 'obtuvo procesamiento prioritario VIP', time: 'hace 2 minutos' },
        { name: 'Juan D.', location: 'Barcelona', action: 'se saltó la espera de 3 días', time: 'hace 4 minutos' },
        { name: 'Emma W.', location: 'Ciudad de México', action: 'desbloqueó resultados instantáneos', time: 'hace 5 minutos' },
        { name: 'Miguel R.', location: 'Buenos Aires', action: 'mejoró a acceso VIP', time: 'hace 7 minutos' },
        { name: 'Olivia K.', location: 'Bogotá', action: 'obtuvo procesamiento prioritario VIP', time: 'hace 9 minutos' },
        { name: 'Jaime T.', location: 'Sevilla', action: 'se saltó la espera de 3 días', time: 'hace 11 minutos' },
        { name: 'Isabela C.', location: 'Guadalajara', action: 'desbloqueó resultados instantáneos', time: 'hace 14 minutos' },
        { name: 'Guillermo B.', location: 'Monterrey', action: 'mejoró a acceso VIP', time: 'hace 16 minutos' },
        { name: 'Paula L.', location: 'Santiago', action: 'obtuvo procesamiento prioritario VIP', time: 'hace 18 minutos' },
        { name: 'Daniel H.', location: 'Medellín', action: 'se saltó la espera de 3 días', time: 'hace 21 minutos' },
        { name: 'Mía P.', location: 'Córdoba', action: 'desbloqueó resultados instantáneos', time: 'hace 24 minutos' },
        { name: 'Lucas G.', location: 'Montevideo', action: 'mejoró a acceso VIP', time: 'hace 27 minutos' },
        { name: 'Ana S.', location: 'Miami', action: 'obtuvo procesamiento prioritario VIP', time: 'hace 31 minutos' },
        { name: 'Mateo N.', location: 'Quito', action: 'se saltó la espera de 3 días', time: 'hace 35 minutos' },
        { name: 'Emilia F.', location: 'Caracas', action: 'desbloqueó resultados instantáneos', time: 'hace 38 minutos' }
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
