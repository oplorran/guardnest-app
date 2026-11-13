/**
 * Multi Notifications System for Instagram Stalker Feed
 *
 * Mostra MÚLTIPLAS notificações estilo iOS no feed seguindo a mesma lógica
 * dos stories e DMs: filtra perfis pelo gênero oposto ao alvo investigado.
 *
 * Tipos de notificação rotativos para variar (sem repetir):
 *   - "X sent you a message"      (DM)
 *   - "X liked your post"         (curtida)
 *   - "X started following you"   (follow)
 *   - "X viewed your story"       (story view)
 *
 * Sources de dados (mesma cascata dos stories):
 *   1) processed_stories  (já filtrado por gênero oposto)
 *   2) instagram_following (quem o alvo segue → cria mais ciúmes)
 *   3) direct-stories-data
 *   4) instagram_followers
 *
 * Click em qualquer notificação → chat-1.html (preserva fluxo de venda)
 *
 * Define window.__MULTI_NOTIFICATIONS_ACTIVE__ = true para o feed.html
 * desativar a notificação legada (showIOSNotification).
 */

(function () {
    'use strict';

    if (window.__MULTI_NOTIFICATIONS_ACTIVE__) return;
    window.__MULTI_NOTIFICATIONS_ACTIVE__ = true;

    const isSpanish = (document.documentElement.lang || '').toLowerCase().startsWith('es')
        || /\/insta-stalker\/es\//.test((window.__ZS_VPATH||location.pathname));

    const COPY = isSpanish ? {
        instagram: 'Instagram',
        sentMessage: 'te envió un mensaje',
        likedPost: 'le gustó tu publicación',
        startedFollowing: 'comenzó a seguirte',
        viewedStory: 'vio tu historia',
        timeAgo: 'Ahora'
    } : {
        instagram: 'Instagram',
        sentMessage: 'sent you a message',
        likedPost: 'liked your post',
        startedFollowing: 'started following you',
        viewedStory: 'viewed your story',
        timeAgo: 'Now'
    };

    const TIMING = {
        firstDelay: 8000,
        showDuration: 4500,
        gapBetween: 9000,
        maxNotifications: 8
    };

    const NOTIFICATION_TYPES = ['message', 'message', 'message', 'like', 'follow', 'message', 'view', 'message'];

    const LOCK_SVG = '<svg style="display:inline-block;width:11px;height:11px;vertical-align:middle;margin-left:4px;opacity:0.85;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';

    const MALE_HINTS = [
        'john','michael','william','james','robert','david','richard','joseph','thomas','charles',
        'christopher','matthew','anthony','mark','steven','paul','andrew','brian','kevin','jason',
        'tyler','brandon','jacob','austin','ryan','ethan','noah','aiden','liam','mason',
        'logan','lucas','jackson','connor','dylan','cameron','jordan','caleb','evan','jake',
        'george','henry','harry','oliver','edward','arthur','oscar','leo','theo','finn',
        'arjun','rohan','rahul','amit','vikram','ravi','raj','aditya','aryan','siddharth',
        'akash','nikhil','arnav','kabir','ishaan','aarav','dhruv','karthik','kiran',
        'jose','juan','carlos','pedro','manuel','antonio','francisco','angelo','daniel','gabriel','rafael',
        'ahmed','mohammed','mohamed','hassan','ali','omar','youssef','ibrahim','khaled','amir','samir','tariq','karim',
        'kwame','tunde','chinedu','emeka','tobias','thabo','sipho',
        'leonardo','gustavo','rodrigo','thiago','tiago','bruno','guilherme','gui','henrique','felipe','andre','marcelo','douglas','doug',
        'matheus','mateus','arthur','davi','samuel','eduardo','edu','caio','vitor','vinicius','fabio','flavio','eric','erick','igor','joao','jp','enzo','lorenzo'
    ];

    const FEMALE_HINTS = [
        'mary','patricia','jennifer','linda','elizabeth','barbara','susan','jessica','sarah','karen',
        'nancy','lisa','betty','margaret','sandra','ashley','dorothy','kimberly','emily','donna',
        'madison','brittany','amanda','samantha','megan','lauren','kayla','taylor','morgan','hannah',
        'olivia','emma','sophia','isabella','ava','mia','charlotte','amelia','evelyn','abigail',
        'grace','lily','chloe','ella','ruby','zoe','maya','lucy','ivy','nora',
        'priya','aisha','ananya','kavya','meera','pooja','riya','anjali','aditi','divya',
        'shreya','sneha','neha','aarya','kiara','myra','siya','ira',
        'maria','ana','rosa','gloria','carmen','angelica','marian','kristine',
        'fatima','zainab','mariam','noor','layla','amal','salma','huda','rania','nour','yasmin','leila',
        'ada','chiamaka','amara','ayanna','nia','imani',
        'beatriz','bia','mariana','mari','gabriela','gabi','fernanda','fer','juliana','ju','larissa','lari',
        'vanessa','vane','caroline','carol','isabela','isa','manuela','manu','helena','lena','eduarda','duda','bruna','bru',
        'leticia','leti','rafaela','rafa','sabrina','natalia','naty','priscila','pri','carla','paula','monica',
        'roberta','tatiana','tati','vivi','viviane','thais','tata','jess','milena','mi','flavia','lu','luana','luiza',
        'melissa','mel','camila','cami','daniela','dani','aline','simone','denise'
    ];

    function detectGender(rawName) {
        if (!rawName) return null;
        const first = String(rawName).toLowerCase().trim().split(/[\s._-]/)[0];
        if (!first) return null;
        if (MALE_HINTS.some(n => first.includes(n) || n.includes(first))) return 'male';
        if (FEMALE_HINTS.some(n => first.includes(n) || n.includes(first))) return 'female';
        if (first.endsWith('a') && !first.endsWith('ia')) return 'female';
        if (first.endsWith('o') || first.endsWith('os')) return 'male';
        return null;
    }

    function looksLikeBusiness(user) {
        if (!user || !user.username) return false;
        if (user.is_business === true) return true;
        const fn = (user.full_name || '').toLowerCase();
        const brandKw = ['ltda', 'shop', 'store', 'brand', 'oficial', 'official', 'studio', 'agency', 'agencia', 'tech', 'media'];
        if (brandKw.some(k => fn.includes(k))) return true;
        const u = user.username;
        if (!fn && (u === u.toUpperCase() || u.length <= 3)) return true;
        return false;
    }

    function applyProxy(url) {
        if (!url) return './imagens/perfil-sem-foto.jpeg';
        if (url.startsWith('./') || url.startsWith('/') || url.startsWith('data:')) return url;
        if (typeof window.applyImageProxy === 'function') return window.applyImageProxy(url);
        if (typeof window.getProxyImageUrl === 'function') return window.getProxyImageUrl(url);
        return url;
    }

    function maskName(rawName) {
        const first = (String(rawName || '').trim().split(' ')[0] || '').replace(/^@/, '');
        if (!first) return 'xxx******';
        const visible = first.length >= 3 ? first.substring(0, 3) : first;
        return visible + '******';
    }

    function readSource(key) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            const arr = Array.isArray(parsed) ? parsed : (parsed.users || parsed.data || []);
            return arr.filter(u => u && u.username && u.profile_pic_url);
        } catch (e) {
            return [];
        }
    }

    function buildCandidates() {
        const targetGender = (localStorage.getItem('target_gender') || 'male').toLowerCase();
        const oppositeGender = targetGender === 'female' ? 'male' : 'female';

        const sources = [
            'processed_stories',
            'instagram_following',
            'direct-stories-data',
            'processed_dms',
            'instagram_followers'
        ];

        const seen = new Set();
        const merged = [];
        for (const key of sources) {
            for (const u of readSource(key)) {
                if (looksLikeBusiness(u)) continue;
                if (seen.has(u.username)) continue;
                seen.add(u.username);
                merged.push(u);
            }
        }

        const withGender = merged.map(u => ({
            ...u,
            _gender: detectGender(u.full_name || u.username)
        }));

        const opposite = withGender.filter(u => u._gender === oppositeGender);
        const unknown = withGender.filter(u => u._gender === null);
        const same = withGender.filter(u => u._gender === targetGender);

        return [...opposite, ...unknown, ...same];
    }

    function pickType(index) {
        return NOTIFICATION_TYPES[index % NOTIFICATION_TYPES.length];
    }

    function buildMessage(type, displayName) {
        switch (type) {
            case 'like':
                return `<strong>${displayName}</strong> ${COPY.likedPost}`;
            case 'follow':
                return `<strong>${displayName}</strong> ${COPY.startedFollowing}`;
            case 'view':
                return `<strong>${displayName}</strong> ${COPY.viewedStory}`;
            case 'message':
            default:
                return `<strong>${displayName}</strong> ${COPY.sentMessage} ${LOCK_SVG}`;
        }
    }

    function setProfilePic(container, user) {
        container.innerHTML = '';
        const proxyUrl = applyProxy(user.profile_pic_url);
        const img = document.createElement('img');
        img.src = proxyUrl;
        img.alt = user.username || '';
        img.referrerPolicy = 'no-referrer';
        try { img.crossOrigin = 'anonymous'; } catch (e) {}
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'cover';
        img.style.borderRadius = '50%';
        img.onerror = function () {
            img.onerror = null;
            img.src = './imagens/Logo-notificcai.svg.png';
            img.style.objectFit = 'contain';
            img.style.borderRadius = '0';
        };
        container.appendChild(img);
    }

    function bindClick(notification, displayName) {
        notification.onclick = function () {
            hideNotification(notification);
            try {
                Object.keys(sessionStorage).forEach(key => {
                    if (key.includes('chat-') || key.includes('italo') || key.includes('hermes')) {
                        sessionStorage.removeItem(key);
                    }
                });
                sessionStorage.setItem('chat-1-user-name', displayName);
                sessionStorage.setItem('chat-1-user-photo', 'https://i.pravatar.cc/150?img=2');
            } catch (e) {}
            window.location.href = 'chat-1.html';
        };
    }

    function hideNotification(notification) {
        if (!notification || !notification.classList.contains('show')) return;
        notification.classList.add('hiding');
        setTimeout(() => {
            notification.classList.remove('show');
            notification.classList.remove('hiding');
        }, 350);
    }

    function showOne(user, type) {
        const notification = document.getElementById('ios-notification');
        const profilePic = document.getElementById('notification-profile-pic');
        const messageEl = document.getElementById('notification-message');
        if (!notification || !profilePic || !messageEl) return false;

        const displayName = maskName(user.full_name || user.username);

        setProfilePic(profilePic, user);

        const titleLine = notification.querySelector('.notification-text-line:not(#notification-message)');
        if (titleLine) titleLine.textContent = COPY.instagram;
        const timeEl = notification.querySelector('.notification-time');
        if (timeEl) timeEl.textContent = COPY.timeAgo;

        messageEl.innerHTML = buildMessage(type, displayName);

        bindClick(notification, displayName);

        notification.classList.remove('hiding');
        notification.classList.add('show');

        if (typeof window.updateUnreadMessagesCount === 'function') {
            try { window.updateUnreadMessagesCount(); } catch (e) {}
        }

        setTimeout(() => hideNotification(notification), TIMING.showDuration);

        return true;
    }

    function startSequence() {
        const POLL_INTERVAL = 250;
        const MAX_WAIT = 15000;
        let waited = 0;

        function tryStart() {
            const candidates = buildCandidates();
            if (candidates.length < 2 && waited < MAX_WAIT) {
                waited += POLL_INTERVAL;
                setTimeout(tryStart, POLL_INTERVAL);
                return;
            }

            if (candidates.length === 0) {
                console.warn('[multi-notif] No candidates found, aborting');
                return;
            }

            const limit = Math.min(TIMING.maxNotifications, candidates.length);
            console.log(`[multi-notif] Starting sequence: ${limit} notifications`);

            let i = 0;
            function next() {
                if (i >= limit) return;
                const user = candidates[i];
                const type = pickType(i);
                const ok = showOne(user, type);
                i++;
                if (ok) {
                    setTimeout(next, TIMING.showDuration + TIMING.gapBetween);
                } else {
                    setTimeout(next, 1500);
                }
            }
            next();
        }

        setTimeout(tryStart, TIMING.firstDelay);
    }

    function init() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', startSequence);
        } else {
            startSequence();
        }
    }

    init();

    window.startMultiNotifications = startSequence;
})();
