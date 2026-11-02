/**
 * Dynamic DMs Generator
 * Renders DM list using real followers/following photos pulled from API.
 * All conversations are gated behind paywall — only photo + censored name are shown.
 * No message text is fabricated; clicking does not open the DM.
 */

(function() {
    'use strict';

    // Common male names — used only for opposite-gender ordering of contacts
    const MALE_NAMES = [
        // Spanish/Latin
        'Carlos', 'Juan', 'Miguel', 'José', 'Luis', 'Pedro', 'Diego', 'Alejandro', 'Daniel', 'David',
        'Fernando', 'Pablo', 'Antonio', 'Manuel', 'Francisco', 'Rafael', 'Sergio', 'Eduardo', 'Ricardo', 'Andrés',
        'Jorge', 'Mario', 'Raúl', 'Javier', 'Gabriel', 'Oscar', 'Víctor', 'Marco', 'Alex', 'Mateo',
        'Santiago', 'Sebastián', 'Nicolás', 'Iker', 'Aitor', 'Lautaro', 'Joaquín',
        // Brazilian + diminutives (top conversion priority for BR market)
        'João', 'Lucas', 'Matheus', 'Mateus', 'Guilherme', 'Gui', 'Felipe', 'Bruno', 'Gustavo', 'Gus',
        'Thiago', 'Tiago', 'Vinicius', 'Vini', 'Leonardo', 'Leo', 'Henrique', 'Henri', 'André', 'Rodrigo',
        'Marcelo', 'Caio', 'Yago', 'Luan', 'Douglas', 'Doug', 'Marcos', 'Murilo', 'Arthur', 'Lorenzo',
        'Enzo', 'Davi', 'Samuel', 'Samu', 'Igor', 'Theo', 'Heitor', 'Paulo', 'Paulinho', 'Fábio',
        'Wesley', 'Wallace', 'Edson', 'Jefferson', 'Renato', 'Natan', 'Lucca', 'Kayky',
        // English
        'John', 'Michael', 'William', 'James', 'Robert', 'Richard', 'Joseph', 'Thomas', 'Charles',
        'Christopher', 'Tyler', 'Brandon', 'Kyle', 'Ryan', 'Jacob', 'Austin', 'Devin', 'Jordan',
        // Arabic / Asian / African
        'Ahmed', 'Omar', 'Arjun', 'Rohan', 'Krishnan', 'Ishaan', 'Tunde', 'Kwame'
    ];

    // Common female names — used only for opposite-gender ordering of contacts
    const FEMALE_NAMES = [
        // Spanish/Latin
        'María', 'Ana', 'Laura', 'Carmen', 'Sofía', 'Isabella', 'Valentina', 'Camila', 'Lucía', 'Fernanda',
        'Paula', 'Andrea', 'Daniela', 'Carolina', 'Gabriela', 'Mariana', 'Victoria', 'Natalia', 'Elena', 'Sara',
        'Julia', 'Patricia', 'Claudia', 'Rosa', 'Diana', 'Mónica', 'Adriana', 'Alejandra', 'Lorena', 'Paola',
        'Lola', 'Leire', 'Ainhoa', 'Itzel', 'Xóchitl', 'Florencia', 'Catalina', 'Martina', 'Manuela', 'Salomé',
        // Brazilian + diminutives (CRITICAL for BR conversion)
        'Priscila', 'Pri', 'Elisa', 'Débora', 'Pâmela', 'Amanda', 'Manda', 'Bruna', 'Bru', 'Larissa', 'Lari',
        'Letícia', 'Leti', 'Rafaela', 'Rafa', 'Renata', 'Tatiana', 'Tati', 'Vanessa', 'Vane', 'Vitória', 'Vivi',
        'Isabela', 'Isa', 'Bianca', 'Bia', 'Carol', 'Eduarda', 'Duda', 'Giovana', 'Gi', 'Heloísa', 'Helo',
        'Lívia', 'Luiza', 'Lu', 'Milena', 'Mi', 'Nathalia', 'Naty', 'Aline', 'Alessandra', 'Fabiana',
        'Flávia', 'Flavinha', 'Gisele', 'Ingrid', 'Jaqueline', 'Jess', 'Jessica', 'Karen', 'Karol', 'Luana', 'Lulu',
        'Monique', 'Mel', 'Melissa', 'Thais', 'Tata', 'Sabrina', 'Sa', 'Ju', 'Juliana', 'Mari',
        'Fer', 'Gabi', 'Helena', 'Lena', 'Manu', 'Sophie', 'Soph', 'Alice', 'Aurora',
        'Bela', 'Bella', 'Yasmin', 'Yara', 'Erika', 'Erica', 'Nicole', 'Beatriz',
        // English
        'Mary', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Sarah', 'Ashley', 'Emily',
        'Madison', 'Brittany', 'Amber', 'Megan', 'Samantha',
        // Arabic / Asian / African
        'Fatima', 'Layla', 'Aisha', 'Anjali', 'Priya', 'Ada', 'Amara'
    ];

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
    function generateLockedDMHtml(user, index, showRecent) {
        const name = censorName(user.full_name || user.username || 'Usuário');
        const photo = getImageUrl(user.profile_pic_url);

        return `
            <div class="chat-item" data-chat-index="${index}" data-generated="true">
                <div class="chat-avatar-container">
                    <div class="chat-avatar-wrapper">
                        <svg fill="none" stroke="#F9F9F9" viewBox="0 0 24 24" width="24" height="24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path>
                        </svg>
                        <img class="chat-photo" src="${photo}" alt="" width="56" height="56" style="opacity: 0.8;" onerror="this.onerror=null;this.src='imagens/perfil-sem-foto.jpeg'">
                    </div>
                </div>
                <div class="chat-content">
                    <div class="chat-header">
                        <h3 class="chat-name">${name}</h3>
                        ${showRecent ? '<span class="chat-recent-badge">\u{1F525} Atividade recente</span>' : '<span class="chat-premium-badge">\u{1F512} Premium</span>'}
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
        const TARGET_COUNT = 30;
        console.log(`🎯 Target gender: ${targetGender}, prioritizing: ${oppositeGender}, target=${TARGET_COUNT}`);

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

        // 5 specific positions get the "Recent activity" highlight badge instead of Premium
        const RECENT_ACTIVITY_INDICES = new Set([1, 5, 9, 14, 19]);

        function renderUsers(users, source) {
            const existingChats = messagesList.querySelectorAll('.chat-item');
            existingChats.forEach(chat => chat.remove());
            let html = '';
            users.forEach((user, index) => {
                const showRecent = RECENT_ACTIVITY_INDICES.has(index);
                html += generateLockedDMHtml(user, index + 15, showRecent);
            });
            messagesList.insertAdjacentHTML('afterbegin', html);
            console.log(`✅ Generated ${users.length} locked DM previews from ${source}`);
        }

        function readProcessedDMs() {
            try {
                const arr = JSON.parse(localStorage.getItem('processed_dms') || '[]');
                if (!Array.isArray(arr)) return [];
                return arr.filter(u => u && u.username && u.profile_pic_url);
            } catch (e) { return []; }
        }

        function readManualFollows() {
            try {
                // SO quem o alvo SEGUE (following). Seguidores nunca — a ideia
                // e mostrar as conversas com quem o alvo segue (ex.: os homens
                // que a namorada segue), nao com quem a segue.
                const following = JSON.parse(localStorage.getItem('instagram_following') || '[]');
                return [...following].filter(u => u && u.username && u.profile_pic_url);
            } catch (e) { return []; }
        }

        // Heuristic to skip business/brand accounts that don't have a person's name.
        // Detected by: very short or all-uppercase usernames, or full_name with brand keywords.
        function looksLikeBusinessAccount(user) {
            if (!user || !user.username) return false;
            const u = user.username.toLowerCase();
            const fn = (user.full_name || '').toLowerCase();
            // is_business flag from API (most reliable when present)
            if (user.is_business === true) return true;
            // Brand/store keywords in full_name
            const brandKeywords = ['ltda', 'shop', 'store', 'brand', 'oficial', 'official', 'studio', 'agency', 'agencia', 'tech', 'media'];
            if (brandKeywords.some(k => fn.includes(k))) return true;
            // No full_name + ALL CAPS or super short username
            if (!fn && (user.username === user.username.toUpperCase() || u.length <= 3)) return true;
            return false;
        }

        // Combine sources: stories users first (preserves visual match with strip above),
        // then opposite-gender extras until we hit TARGET_COUNT.
        function buildFullList() {
            const seen = new Set();
            const result = [];

            // Source 1: users from the Stories strip (sync visual match), filtering out business accounts
            for (const u of readStoriesUsers().filter(x => !looksLikeBusinessAccount(x))) {
                if (!seen.has(u.username)) {
                    seen.add(u.username);
                    result.push(u);
                }
                if (result.length >= TARGET_COUNT) return result;
            }

            // Source 2: processed_dms (already gender-filtered by data-processor), filtering out business accounts
            for (const u of readProcessedDMs().filter(x => !looksLikeBusinessAccount(x))) {
                if (!seen.has(u.username)) {
                    seen.add(u.username);
                    result.push(u);
                }
                if (result.length >= TARGET_COUNT) return result;
            }

            // Source 3: opposite-gender from raw followers/following
            const manual = readManualFollows().filter(u => !looksLikeBusinessAccount(u));
            const withGender = manual.map(u => ({...u, detectedGender: detectGenderFromName(u.full_name)}));
            const oppositeFirst = withGender.filter(u => u.detectedGender === oppositeGender);
            const unknownNext = withGender.filter(u => u.detectedGender === 'unknown');
            const sameGender = withGender.filter(u => u.detectedGender === targetGender);

            // ~70% opposite gender, then mix same-gender for realism
            const oppositeTarget = Math.floor(TARGET_COUNT * 0.8);
            for (const u of oppositeFirst) {
                if (!seen.has(u.username)) {
                    seen.add(u.username);
                    result.push(u);
                }
                if (result.length >= oppositeTarget) break;
            }

            // Fill remaining ~30% with same-gender + unknown (volume + realism)
            for (const u of [...sameGender, ...unknownNext]) {
                if (!seen.has(u.username)) {
                    seen.add(u.username);
                    result.push(u);
                }
                if (result.length >= TARGET_COUNT) break;
            }

            // If still under target, add any remaining opposite-gender
            for (const u of oppositeFirst) {
                if (!seen.has(u.username)) {
                    seen.add(u.username);
                    result.push(u);
                }
                if (result.length >= TARGET_COUNT) break;
            }

            return result;
        }

        function tryRender() {
            attempts++;
            const list = buildFullList();
            if (list.length >= 3) {
                renderUsers(list, `combined sources (${list.length} users), attempts=${attempts}`);
                return;
            }
            if (attempts < MAX_ATTEMPTS) {
                setTimeout(tryRender, POLL_INTERVAL);
            } else {
                console.warn(`⚠️ [DMS] No source had enough data after ${MAX_ATTEMPTS * POLL_INTERVAL}ms`);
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
