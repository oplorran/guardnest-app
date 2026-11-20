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
            scarcityEl.textContent = baseNumber + ' pessoas';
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
        { name: 'Ana M.', location: 'São Paulo', action: 'desbloqueou todas as redes sociais', time: 'há 2 minutos' },
        { name: 'Lucas D.', location: 'Rio de Janeiro', action: 'adicionou o rastreamento GPS', time: 'há 4 minutos' },
        { name: 'Beatriz W.', location: 'Belo Horizonte', action: 'fez upgrade para o pacote completo', time: 'há 5 minutos' },
        { name: 'Pedro R.', location: 'Brasília', action: 'ativou o monitoramento completo', time: 'há 7 minutos' },
        { name: 'Juliana K.', location: 'Curitiba', action: 'desbloqueou todas as redes sociais', time: 'há 9 minutos' },
        { name: 'Rafael T.', location: 'Porto Alegre', action: 'adicionou o rastreamento GPS', time: 'há 11 minutos' },
        { name: 'Camila C.', location: 'Salvador', action: 'fez upgrade para o pacote completo', time: 'há 14 minutos' },
        { name: 'Bruno B.', location: 'Fortaleza', action: 'ativou o monitoramento completo', time: 'há 16 minutos' },
        { name: 'Larissa L.', location: 'Recife', action: 'desbloqueou todas as redes sociais', time: 'há 18 minutos' },
        { name: 'Thiago H.', location: 'Campinas', action: 'adicionou o rastreamento GPS', time: 'há 21 minutos' },
        { name: 'Mariana P.', location: 'Goiânia', action: 'fez upgrade para o pacote completo', time: 'há 24 minutos' },
        { name: 'Gabriel G.', location: 'Manaus', action: 'ativou o monitoramento completo', time: 'há 27 minutos' },
        { name: 'Fernanda S.', location: 'Belém', action: 'desbloqueou todas as redes sociais', time: 'há 31 minutos' },
        { name: 'Diego N.', location: 'Natal', action: 'adicionou o rastreamento GPS', time: 'há 35 minutos' },
        { name: 'Patrícia F.', location: 'Florianópolis', action: 'fez upgrade para o pacote completo', time: 'há 38 minutos' }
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
