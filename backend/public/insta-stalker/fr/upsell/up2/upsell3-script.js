(function(){

    // ============================================
    // VIP PROCESSING OVERLAY - REMOVED FOR BETTER CONVERSION
    // ============================================
    // Overlay removed - content displays immediately
    // Page view is tracked via upsell-tracking.js

    // ============================================
    // COUNTDOWN TIMER WITH AUTO-RESTART
    // ============================================
    const STORAGE_KEY = 'upsell2_timer_end';
    const TIMER_DURATION = 12 * 60 + 47; // 12:47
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
    
    function updateAllTimers() {
        var formatted = format(totalSeconds);
        if (countdownEl) countdownEl.textContent = formatted;
        if (countdownCtaEl) countdownCtaEl.textContent = formatted;
    }
    
    function tick(){
        if (totalSeconds <= 0) {
            restartTimer();
            updateAllTimers();
            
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
        updateAllTimers();
    }
    
    initTimer();
    updateAllTimers();
    var timer = setInterval(tick, 1000);

    // ============================================
    // DYNAMIC SCARCITY NUMBERS
    // ============================================
    function updateScarcityNumber() {
        var scarcityEl = document.querySelector('.scarcity-text strong');
        if (scarcityEl) {
            var baseNumber = Math.floor(Math.random() * (52 - 24 + 1)) + 24;
            scarcityEl.textContent = baseNumber + ' personnes';
        }
    }
    
    function scheduleScarcityUpdate() {
        var delay = (Math.floor(Math.random() * 30) + 30) * 1000;
        setTimeout(function() {
            updateScarcityNumber();
            scheduleScarcityUpdate();
        }, delay);
    }
    
    updateScarcityNumber();
    scheduleScarcityUpdate();

    // ============================================
    // FOOTER YEAR
    // ============================================
    var yearEl = document.getElementById('year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    // ============================================
    // STATIC ACTIVITY FEED - FIXED LIST OF BUYERS
    // ============================================
    var staticBuyers = [
        { name: 'Sarah M.', location: 'New York', action: 'a débloqué tous les réseaux sociaux', time: 'il y a 2 minutes' },
        { name: 'John D.', location: 'Los Angeles', action: 'a ajouté le suivi GPS', time: 'il y a 4 minutes' },
        { name: 'Emma W.', location: 'Chicago', action: 'est passé au pack complet', time: 'il y a 5 minutes' },
        { name: 'Michael R.', location: 'Houston', action: 'a activé la surveillance complète', time: 'il y a 7 minutes' },
        { name: 'Olivia K.', location: 'Phoenix', action: 'a débloqué tous les réseaux sociaux', time: 'il y a 9 minutes' },
        { name: 'James T.', location: 'Philadelphia', action: 'a ajouté le suivi GPS', time: 'il y a 11 minutes' },
        { name: 'Isabella C.', location: 'San Diego', action: 'est passé au pack complet', time: 'il y a 14 minutes' },
        { name: 'William B.', location: 'Dallas', action: 'a activé la surveillance complète', time: 'il y a 16 minutes' },
        { name: 'Sophia L.', location: 'Austin', action: 'a débloqué tous les réseaux sociaux', time: 'il y a 18 minutes' },
        { name: 'Daniel H.', location: 'Seattle', action: 'a ajouté le suivi GPS', time: 'il y a 21 minutes' },
        { name: 'Mia P.', location: 'Denver', action: 'est passé au pack complet', time: 'il y a 24 minutes' },
        { name: 'Lucas G.', location: 'Boston', action: 'a activé la surveillance complète', time: 'il y a 27 minutes' },
        { name: 'Ava S.', location: 'Miami', action: 'a débloqué tous les réseaux sociaux', time: 'il y a 31 minutes' },
        { name: 'Matthew N.', location: 'Atlanta', action: 'a ajouté le suivi GPS', time: 'il y a 35 minutes' },
        { name: 'Emily F.', location: 'Portland', action: 'est passé au pack complet', time: 'il y a 38 minutes' }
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

})();
