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

        // PRIORITY 1: reuse the exact users already rendered in the stories above
        // (direct-stories-data is the canonical list shown in the Stories strip).
        // This guarantees DMs and Stories show the SAME people.
        let uniqueUsers = [];
        try {
            const storiesUsers = JSON.parse(localStorage.getItem('direct-stories-data') || '[]');
            if (Array.isArray(storiesUsers) && storiesUsers.length >= 3) {
                uniqueUsers = storiesUsers
                    .filter(u => u && u.username && u.profile_pic_url)
                    .slice(0, 12);
                console.log(`✅ [DMS] Using ${uniqueUsers.length} users from direct-stories-data (matches Stories strip)`);
            }
        } catch (e) {
            console.warn('Error parsing direct-stories-data:', e);
        }

        // PRIORITY 2 (fallback): processed_dms (already gender-filtered by DataProcessor)
        if (uniqueUsers.length < 3) {
            let processedDMs = [];
            try {
                processedDMs = JSON.parse(localStorage.getItem('processed_dms') || '[]');
                console.log(`✅ [DMS] Fallback to processed_dms: ${processedDMs.length} profiles`);
            } catch (e) {
                console.warn('Error parsing processed_dms:', e);
            }
            if (processedDMs.length >= 3) {
                uniqueUsers = processedDMs.slice(0, 12);
            }
        }

        // PRIORITY 3 (last resort): manually process followers/following
        if (uniqueUsers.length < 3) {
            console.log('⚠️ [DMS] Falling through to manual followers/following processing...');

            let followers = [];
            let following = [];

            try {
                followers = JSON.parse(localStorage.getItem('instagram_followers') || '[]');
                following = JSON.parse(localStorage.getItem('instagram_following') || '[]');
            } catch (e) {
                console.warn('Error parsing followers/following:', e);
            }

            console.log(`📊 Following: ${following.length}, Followers: ${followers.length}`);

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

            uniqueUsers = sortedUsers.filter((user, index, self) =>
                index === self.findIndex(u => u.username === user.username)
            );
        }

        if (uniqueUsers.length < 3) {
            console.log('Not enough filtered users, keeping static');
            return;
        }

        // Remove existing static chat items
        const existingChats = messagesList.querySelectorAll('.chat-item');
        existingChats.forEach(chat => chat.remove());

        // Generate locked DM previews — all locked, no fabricated message text
        let html = '';
        uniqueUsers.forEach((user, index) => {
            html += generateLockedDMHtml(user, index + 15);
        });

        messagesList.insertAdjacentHTML('afterbegin', html);
        console.log(`✅ Generated ${uniqueUsers.length} locked DM previews (paywalled, photo + name only)`);
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() {
            setTimeout(generateDynamicDMs, 500);
        });
    } else {
        setTimeout(generateDynamicDMs, 500);
    }

    // Export for manual testing
    window.generateDynamicDMs = generateDynamicDMs;
    window.detectGenderFromName = detectGenderFromName;

})();
