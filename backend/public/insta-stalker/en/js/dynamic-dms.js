/**
 * Dynamic DMs Generator
 * Renders DM list using real followers/following photos pulled from API.
 * All conversations are gated behind paywall — only photo + censored name are shown.
 * No message text is fabricated; clicking does not open the DM.
 */

(function() {
    'use strict';

    // Common male names — used only for opposite-gender ordering of contacts
    const MALE_NAMES = ['Carlos', 'Juan', 'Miguel', 'José', 'Luis', 'Pedro', 'Diego', 'Alejandro', 'Daniel', 'David', 'Fernando', 'Pablo', 'Antonio', 'Manuel', 'Francisco', 'Rafael', 'Sergio', 'Roberto', 'Eduardo', 'Ricardo', 'Andrés', 'Jorge', 'Mario', 'Raúl', 'Javier', 'Gabriel', 'Oscar', 'Víctor', 'Marco', 'Alex'];

    // Common female names — used only for opposite-gender ordering of contacts
    const FEMALE_NAMES = ['María', 'Ana', 'Laura', 'Carmen', 'Sofía', 'Isabella', 'Valentina', 'Camila', 'Lucía', 'Fernanda', 'Paula', 'Andrea', 'Daniela', 'Carolina', 'Gabriela', 'Mariana', 'Victoria', 'Natalia', 'Elena', 'Sara', 'Julia', 'Patricia', 'Claudia', 'Rosa', 'Diana', 'Mónica', 'Adriana', 'Alejandra', 'Lorena', 'Paola'];

    /**
     * Detect gender from a name (used to prioritize opposite-gender contacts in the list)
     */
    function detectGenderFromName(name) {
        if (!name) return 'unknown';
        const firstName = name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

        const maleNorm = MALE_NAMES.map(n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        const femaleNorm = FEMALE_NAMES.map(n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

        if (maleNorm.some(n => firstName.includes(n) || n.includes(firstName))) return 'male';
        if (femaleNorm.some(n => firstName.includes(n) || n.includes(firstName))) return 'female';

        // Heuristic: names ending in 'a' are often female in Spanish/Portuguese
        if (firstName.endsWith('a') && !firstName.endsWith('ia')) return 'female';
        if (firstName.endsWith('o') || firstName.endsWith('os')) return 'male';

        return 'unknown';
    }

    /**
     * Censor name (e.g., "María" -> "Mar***")
     */
    function censorName(name) {
        if (!name || name.length < 3) return name + '***';
        const visible = Math.min(3, Math.ceil(name.length / 3));
        return name.substring(0, visible) + '*'.repeat(Math.min(5, name.length - visible));
    }

    /**
     * Get image URL with proxy
     */
    function getImageUrl(url) {
        if (!url || url.includes('perfil-sem-foto')) return 'imagens/perfil-sem-foto.jpeg';
        if (url.startsWith('data:') || url.startsWith('./') || url.startsWith('/')) return url;
        if (typeof getProxyImageUrl === 'function') return getProxyImageUrl(url);
        return url;
    }

    /**
     * Generate locked DM HTML — photo + censored name + lock icon only.
     * Conversations remain gated behind paywall; no message text is rendered.
     */
    function generateLockedDMHtml(user, index) {
        const name = censorName(user.full_name || user.username || 'User');
        const photo = getImageUrl(user.profile_pic_url);

        return `
            <div class="chat-item" data-chat-index="${index}" data-generated="true">
                <div class="chat-avatar-container">
                    <div class="chat-avatar-wrapper">
                        <svg fill="none" stroke="#F9F9F9" viewBox="0 0 24 24" width="24" height="24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path>
                        </svg>
                        <img class="chat-photo" src="${photo}" alt="" width="56" height="56" style="opacity: 0.8;" onerror="this.src='imagens/perfil-sem-foto.jpeg'">
                    </div>
                </div>
                <div class="chat-content">
                    <div class="chat-header">
                        <h3 class="chat-name">${name}</h3>
                    </div>
                </div>
                <div class="chat-actions">
                    <svg class="chat-camera-icon" width="19.2" height="19.2"><use href="#camera-icon"></use></svg>
                </div>
            </div>
        `;
    }

    /**
     * Main function to populate the DM list with locked previews.
     * Uses polling because direct-stories-data is saved asynchronously by direct.html's
     * init() function (which awaits API calls) — a fixed setTimeout is unreliable.
     */
    function generateDynamicDMs() {
        const messagesList = document.getElementById('messagesList');
        if (!messagesList) {
            console.warn('messagesList not found');
            return;
        }

        const targetGender = localStorage.getItem('target_gender') || 'male';
        const oppositeGender = targetGender === 'male' ? 'female' : 'male';
        console.log(`🎯 Target gender: ${targetGender}, prioritizing: ${oppositeGender}`);

        const POLL_INTERVAL = 200;
        const MAX_ATTEMPTS = 40; // 40 × 200ms = 8s max wait
        let attempts = 0;

        function readStoriesUsers() {
            try {
                const arr = JSON.parse(localStorage.getItem('direct-stories-data') || '[]');
                if (!Array.isArray(arr)) return [];
                return arr.filter(u => u && u.username && u.profile_pic_url);
            } catch (e) {
                console.warn('Error parsing direct-stories-data:', e);
                return [];
            }
        }

        function renderUsers(users, source) {
            const existingChats = messagesList.querySelectorAll('.chat-item');
            existingChats.forEach(chat => chat.remove());
            let html = '';
            users.forEach((user, index) => {
                html += generateLockedDMHtml(user, index + 15);
            });
            messagesList.insertAdjacentHTML('afterbegin', html);
            console.log(`✅ Generated ${users.length} locked DM previews from ${source}`);
        }

        function renderWithFallback() {
            // PRIORITY 2: processed_dms
            try {
                const processedDMs = JSON.parse(localStorage.getItem('processed_dms') || '[]');
                if (processedDMs.length >= 3) {
                    renderUsers(processedDMs.slice(0, 12), 'processed_dms (fallback)');
                    return;
                }
            } catch (e) {
                console.warn('Error parsing processed_dms:', e);
            }

            // PRIORITY 3: manually process followers/following
            console.log('⚠️ [DMS] Falling through to manual followers/following processing...');
            let followers = [];
            let following = [];
            try {
                followers = JSON.parse(localStorage.getItem('instagram_followers') || '[]');
                following = JSON.parse(localStorage.getItem('instagram_following') || '[]');
            } catch (e) {
                console.warn('Error parsing followers/following:', e);
            }

            const followingWithGender = following.map(user => ({
                ...user,
                detectedGender: detectGenderFromName(user.full_name),
                source: 'following'
            }));
            const followersWithGender = followers.map(user => ({
                ...user,
                detectedGender: detectGenderFromName(user.full_name),
                source: 'followers'
            }));

            const followingOpposite = followingWithGender.filter(u => u.detectedGender === oppositeGender);
            const followingUnknown = followingWithGender.filter(u => u.detectedGender === 'unknown');
            const followersOpposite = followersWithGender.filter(u => u.detectedGender === oppositeGender);
            const followersUnknown = followersWithGender.filter(u => u.detectedGender === 'unknown');

            const sortedUsers = [
                ...followingOpposite.slice(0, 6),
                ...followingUnknown.slice(0, 3),
                ...followersOpposite.slice(0, 3),
                ...followersUnknown.slice(0, 2)
            ].slice(0, 12);

            const uniqueUsers = sortedUsers.filter((user, index, self) =>
                index === self.findIndex(u => u.username === user.username)
            );

            if (uniqueUsers.length < 3) {
                console.log('Not enough users in any source, keeping static');
                return;
            }
            renderUsers(uniqueUsers, 'manual followers/following');
        }

        function tryRender() {
            attempts++;
            const storiesUsers = readStoriesUsers();
            if (storiesUsers.length >= 3) {
                renderUsers(storiesUsers.slice(0, 12), `direct-stories-data (after ${attempts} polls = ${attempts * POLL_INTERVAL}ms)`);
                return;
            }
            if (attempts < MAX_ATTEMPTS) {
                setTimeout(tryRender, POLL_INTERVAL);
            } else {
                console.warn(`⚠️ [DMS] direct-stories-data did not populate in ${MAX_ATTEMPTS * POLL_INTERVAL}ms — using fallback`);
                renderWithFallback();
            }
        }

        tryRender();
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', generateDynamicDMs);
    } else {
        generateDynamicDMs();
    }

    // Export for manual testing
    window.generateDynamicDMs = generateDynamicDMs;
    window.detectGenderFromName = detectGenderFromName;

})();
