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
        { name: 'Camille M.', location: 'Paris', action: 'a obtenu le traitement prioritaire VIP', time: 'il y a 2 minutes' },
        { name: 'Julien D.', location: 'Lyon', action: 'a évité l\'attente de 3 jours', time: 'il y a 4 minutes' },
        { name: 'Emma W.', location: 'Marseille', action: 'a débloqué les résultats instantanés', time: 'il y a 5 minutes' },
        { name: 'Mathieu R.', location: 'Toulouse', action: 'est passé à l\'accès VIP', time: 'il y a 7 minutes' },
        { name: 'Chloé K.', location: 'Nice', action: 'a obtenu le traitement prioritaire VIP', time: 'il y a 9 minutes' },
        { name: 'Thomas T.', location: 'Nantes', action: 'a évité l\'attente de 3 jours', time: 'il y a 11 minutes' },
        { name: 'Léa C.', location: 'Strasbourg', action: 'a débloqué les résultats instantanés', time: 'il y a 14 minutes' },
        { name: 'Lucas B.', location: 'Bordeaux', action: 'est passé à l\'accès VIP', time: 'il y a 16 minutes' },
        { name: 'Manon L.', location: 'Lille', action: 'a obtenu le traitement prioritaire VIP', time: 'il y a 18 minutes' },
        { name: 'Hugo H.', location: 'Rennes', action: 'a évité l\'attente de 3 jours', time: 'il y a 21 minutes' },
        { name: 'Inès P.', location: 'Montpellier', action: 'a débloqué les résultats instantanés', time: 'il y a 24 minutes' },
        { name: 'Nicolas G.', location: 'Bruxelles', action: 'est passé à l\'accès VIP', time: 'il y a 27 minutes' },
        { name: 'Louise S.', location: 'Genève', action: 'a obtenu le traitement prioritaire VIP', time: 'il y a 31 minutes' },
        { name: 'Antoine N.', location: 'Montréal', action: 'a évité l\'attente de 3 jours', time: 'il y a 35 minutes' },
        { name: 'Jade F.', location: 'Grenoble', action: 'a débloqué les résultats instantanés', time: 'il y a 38 minutes' }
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
