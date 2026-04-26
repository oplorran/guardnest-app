/**
 * Dynamic DMs Generator
 * Uses real followers/following data to generate realistic conversations
 * Filters by opposite gender for maximum conversion
 */

(function() {
    'use strict';

    // Common male names (Spanish/Latin)
    const MALE_NAMES = ['Carlos', 'Juan', 'Miguel', 'José', 'Luis', 'Pedro', 'Diego', 'Alejandro', 'Daniel', 'David', 'Fernando', 'Pablo', 'Antonio', 'Manuel', 'Francisco', 'Rafael', 'Sergio', 'Roberto', 'Eduardo', 'Ricardo', 'Andrés', 'Jorge', 'Mario', 'Raúl', 'Javier', 'Gabriel', 'Oscar', 'Víctor', 'Marco', 'Alex'];
    
    // Common female names (Spanish/Latin)
    const FEMALE_NAMES = ['María', 'Ana', 'Laura', 'Carmen', 'Sofía', 'Isabella', 'Valentina', 'Camila', 'Lucía', 'Fernanda', 'Paula', 'Andrea', 'Daniela', 'Carolina', 'Gabriela', 'Mariana', 'Victoria', 'Natalia', 'Elena', 'Sara', 'Julia', 'Patricia', 'Claudia', 'Rosa', 'Diana', 'Mónica', 'Adriana', 'Alejandra', 'Lorena', 'Paola'];

    // Spicy messages for opposite gender (creates jealousy)
    const SPICY_MESSAGES_MALE = [
        'Hola cariño, ¿adivina qué olvidaste aquí? jaja',
        'Tenemos que vernos pronto 😏',
        'Me encantó la otra noche...',
        'Te extraño mucho bebé 💕',
        '¿Cuándo nos vemos? Ya quiero verte',
        'Reaccionó con ❤️ a tu mensaje',
        'Envió una foto',
        'Respondió a tu historia',
        'Te mencionó en un comentario',
        '¿Sigues despierto/a? 🌙'
    ];

    const SPICY_MESSAGES_FEMALE = [
        'Hola amor, ¿cuándo vienes?',
        'Me la pasé increíble contigo 😊',
        'Tengo algo que mostrarte...',
        'Te extraño muchísimo 💋',
        '¿Ya llegaste a tu casa? Me preocupo',
        'Reaccionó con 😍 a tu mensaje',
        'Envió una foto',
        'Respondió a tu historia con 🔥',
        'Te etiquetó en una publicación',
        'Buenas noches hermoso/a 💕'
    ];

    // Neutral messages
    const NEUTRAL_MESSAGES = [
        'Ok, hablamos luego',
        'Reenvió un reel',
        'Respondió a tu historia',
        'Envió un mensaje de voz',
        'Te mencionó en un comentario',
        'Reaccionó con 👍 a tu mensaje',
        'jajaja buenísimo',
        '¿Viste eso?'
    ];

    // Time strings
    const TIME_STRINGS = ['Ahora', '5 min', '12 min', '33 min', '1 h', '2 h', '3 h', '6 h', '12 h', '22 h', '1 d', '2 d'];

    /**
     * Detect gender from name using common name lists
     */
    function detectGenderFromName(name) {
        if (!name) return 'unknown';
        const firstName = name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        
        const maleNorm = MALE_NAMES.map(n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        const femaleNorm = FEMALE_NAMES.map(n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        
        if (maleNorm.some(n => firstName.includes(n) || n.includes(firstName))) return 'male';
        if (femaleNorm.some(n => firstName.includes(n) || n.includes(firstName))) return 'female';
        
        // Heuristic: names ending in 'a' are often female in Spanish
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
     * Generate DM HTML
     */
    function generateDMHtml(user, index, isSpicy = false, isUnread = false) {
        const name = censorName(user.full_name || user.username || 'Usuario');
        const photo = getImageUrl(user.profile_pic_url);
        const time = TIME_STRINGS[index % TIME_STRINGS.length];
        
        const targetGender = localStorage.getItem('target_gender') || 'male';
        const messages = isSpicy 
            ? (targetGender === 'male' ? SPICY_MESSAGES_FEMALE : SPICY_MESSAGES_MALE)
            : NEUTRAL_MESSAGES;
        const message = messages[Math.floor(Math.random() * messages.length)];

        const unreadClass = isUnread ? 'chat-unread' : '';
        const unreadDot = isUnread ? '<div class="chat-unread-dot"></div>' : '';

        return `
            <div class="chat-item chat-clickable ${unreadClass}" data-chat-index="${index}" data-generated="true">
                <div class="chat-avatar-container">
                    <div class="chat-avatar-wrapper">
                        <img class="chat-photo" src="${photo}" alt="" width="56" height="56" style="opacity: 0.8;" onerror="this.src='imagens/perfil-sem-foto.jpeg'">
                    </div>
                </div>
                <div class="chat-content">
                    <div class="chat-header">
                        <h3 class="chat-name">${name}</h3>
                    </div>
                    <div class="chat-message-row">
                        <span class="chat-message-text">${message}</span>
                        <span class="chat-time"> • ${time}</span>
                    </div>
                </div>
                <div class="chat-actions">
                    ${unreadDot}
                    <svg class="chat-camera-icon" width="19.2" height="19.2"><use href="#camera-icon"></use></svg>
                </div>
            </div>
        `;
    }

    /**
     * Generate locked DM HTML (with lock icon)
     */
    function generateLockedDMHtml(user, index) {
        const name = censorName(user.full_name || user.username || 'Usuario');
        const photo = getImageUrl(user.profile_pic_url);
        const time = TIME_STRINGS[Math.floor(Math.random() * TIME_STRINGS.length)];
        
        const messages = ['Envió un mensaje', 'Envió una foto', 'Respondió a tu historia', 'Te mencionó'];
        const message = messages[Math.floor(Math.random() * messages.length)];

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
                    <div class="chat-message-row">
                        <span class="chat-message-text">${message}</span>
                        <span class="chat-time"> • ${time}</span>
                    </div>
                </div>
                <div class="chat-actions">
                    <svg class="chat-camera-icon" width="19.2" height="19.2"><use href="#camera-icon"></use></svg>
                </div>
            </div>
        `;
    }

    /**
     * Main function to generate dynamic DMs
     */
    function generateDynamicDMs() {
        const messagesList = document.getElementById('messagesList');
        if (!messagesList) {
            console.warn('messagesList not found');
            return;
        }

        // Get target gender
        const targetGender = localStorage.getItem('target_gender') || 'male';
        const oppositeGender = targetGender === 'male' ? 'female' : 'male';
        console.log(`🎯 Target gender: ${targetGender}, showing: ${oppositeGender}`);

        // ============================================
        // PRIORIDADE 1: Usar dados JÁ PROCESSADOS pelo DataProcessor
        // Os dados já vêm ordenados por gênero oposto!
        // ============================================
        let processedDMs = [];
        try {
            processedDMs = JSON.parse(localStorage.getItem('processed_dms') || '[]');
            console.log(`✅ [DMS] Usando processed_dms: ${processedDMs.length} perfis`);
        } catch (e) {
            console.warn('Error parsing processed_dms:', e);
        }

        let uniqueUsers = [];

        if (processedDMs.length >= 3) {
            // Dados já processados - usar diretamente!
            uniqueUsers = processedDMs.slice(0, 12);
            console.log(`✅ [DMS] Usando ${uniqueUsers.length} usuários de processed_dms`);
        } else {
            // FALLBACK: Processar manualmente se não tiver dados processados
            console.log('⚠️ [DMS] processed_dms vazio, processando manualmente...');
            
            let followers = [];
            let following = [];
            
            try {
                followers = JSON.parse(localStorage.getItem('instagram_followers') || '[]');
                following = JSON.parse(localStorage.getItem('instagram_following') || '[]');
            } catch (e) {
                console.warn('Error parsing followers/following:', e);
            }

            console.log(`📊 Following: ${following.length}, Followers: ${followers.length}`);

            // Detect gender for following (priority) 
            const followingWithGender = following.map(user => ({
                ...user,
                detectedGender: detectGenderFromName(user.full_name),
                source: 'following'
            }));

            // Detect gender for followers
            const followersWithGender = followers.map(user => ({
                ...user,
                detectedGender: detectGenderFromName(user.full_name),
                source: 'followers'
            }));

            // Filter by opposite gender
            const followingOpposite = followingWithGender.filter(u => u.detectedGender === oppositeGender);
            const followingUnknown = followingWithGender.filter(u => u.detectedGender === 'unknown');
            const followersOpposite = followersWithGender.filter(u => u.detectedGender === oppositeGender);
            const followersUnknown = followersWithGender.filter(u => u.detectedGender === 'unknown');

            console.log(`👫 Following opposite: ${followingOpposite.length}, Followers opposite: ${followersOpposite.length}`);

            // Build final list: PRIORITIZE FOLLOWING over FOLLOWERS
            const sortedUsers = [
                ...followingOpposite.slice(0, 6),
                ...followingUnknown.slice(0, 3),
                ...followersOpposite.slice(0, 3),
                ...followersUnknown.slice(0, 2)
            ].slice(0, 12);

            // Deduplicate by username
            uniqueUsers = sortedUsers.filter((user, index, self) => 
                index === self.findIndex(u => u.username === user.username)
            );
        }

        if (uniqueUsers.length < 3) {
            console.log('Not enough filtered users, keeping static');
            return;
        }

        // Remove existing static chat items (keep only structure)
        const existingChats = messagesList.querySelectorAll('.chat-item');
        existingChats.forEach(chat => chat.remove());

        // Generate new DMs
        let html = '';
        uniqueUsers.forEach((user, index) => {
            const isOppositeGender = user.detectedGender === oppositeGender;
            const isFromFollowing = user.source === 'following';
            // Spicy messages for: opposite gender + from following (max jealousy)
            const isSpicy = isOppositeGender && isFromFollowing && index < 4;
            const isUnread = index < 5; // First 5 are unread
            
            console.log(`📱 DM ${index}: ${user.username} (${user.detectedGender}, ${user.source}) spicy=${isSpicy}`);
            
            if (index < 6) {
                // First 6 are clickable/visible
                html += generateDMHtml(user, index + 15, isSpicy, isUnread);
            } else {
                // Rest are locked
                html += generateLockedDMHtml(user, index + 15);
            }
        });

        // Insert generated DMs
        messagesList.insertAdjacentHTML('afterbegin', html);
        console.log(`✅ Generated ${uniqueUsers.length} dynamic DMs (${followingOpposite.length} from following)`);
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() {
            setTimeout(generateDynamicDMs, 500); // Small delay to ensure data is loaded
        });
    } else {
        setTimeout(generateDynamicDMs, 500);
    }

    // Export for manual testing
    window.generateDynamicDMs = generateDynamicDMs;
    window.detectGenderFromName = detectGenderFromName;

})();
