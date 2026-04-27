// ============================================
// SHARED STORIES FUNCTIONS
// Funções compartilhadas para feed.html e direct.html
// ============================================

/**
 * Aplica proxy em URLs do Instagram (cdninstagram.com) para evitar CORS.
 * Usa getProxyImageUrl do instagram-api.js quando disponível.
 */
function applyImageProxy(url) {
    if (!url || url.startsWith('./') || url.startsWith('/') || url.startsWith('../')) {
        return url || './imagens/perfil-sem-foto.jpeg';
    }
    if (typeof getProxyImageUrl === 'function') {
        return getProxyImageUrl(url);
    }
    if (typeof getProxyImageUrlLight === 'function') {
        return getProxyImageUrlLight(url);
    }
    return url;
}

// ============================================
// GENDER DETECTION FOR STORIES
// Prioriza perfis do gênero oposto ao alvo
// ============================================

const MALE_NAMES_STORIES = [
    // Original ES/EN names
    'juan', 'carlos', 'miguel', 'jose', 'luis', 'pedro', 'jorge', 'antonio', 'manuel', 'francisco',
    'david', 'daniel', 'pablo', 'alejandro', 'sergio', 'fernando', 'ricardo', 'eduardo', 'andres', 'mario',
    'diego', 'raul', 'oscar', 'roberto', 'alberto', 'gabriel', 'victor', 'adrian', 'ivan', 'marcos',
    'mateo', 'santiago', 'sebastian', 'nicolas', 'lucas', 'martin', 'tomas', 'felipe', 'gonzalo', 'emilio',
    'john', 'michael', 'william', 'james', 'robert', 'richard', 'joseph', 'thomas', 'charles',
    'christopher', 'matthew', 'anthony', 'mark', 'steven', 'paul', 'andrew', 'brian', 'kevin', 'jason',
    // Brazilian names + common nicknames
    'guilherme', 'gui', 'douglas', 'doug', 'rafael', 'rafa', 'rodrigo', 'rod', 'gustavo', 'gus',
    'thiago', 'tiago', 'tigao', 'marcelo', 'marcao', 'marcio', 'leonardo', 'leo', 'henrique', 'henri',
    'vitor', 'vinicius', 'vini', 'arthur', 'lorenzo', 'bento', 'enzo', 'davi', 'levi', 'noah',
    'bruno', 'ze', 'igor', 'andre', 'fabio', 'flavio', 'samuel', 'samu', 'caio', 'cesar',
    'eric', 'erick', 'evandro', 'wesley', 'wallace', 'kaio', 'gleison', 'gledson', 'edson', 'denis',
    'joao', 'jp', 'matheus', 'mateus', 'theo', 'heitor', 'benicio', 'murilo', 'gael', 'ravi',
    'luiz', 'luan', 'luiz felipe', 'lf', 'ze felipe', 'kayky', 'kaique', 'cauã', 'caua', 'yuri',
    'pietro', 'gustavo', 'natan', 'lucca', 'enrique', 'erickson', 'ronaldo', 'ronaldinho',
    'silvio', 'walter', 'wagner', 'wilson', 'alan', 'alexandre', 'alex', 'amaro', 'beto',
    'cristiano', 'cris', 'denilson', 'douglas', 'edinho', 'edu', 'fabiano', 'fred', 'guto',
    'hugo', 'ivan', 'jeferson', 'jefferson', 'julinho', 'julio', 'luciano', 'lucio', 'marcio',
    'mauricio', 'mauro', 'nelson', 'nilson', 'paulo', 'paulinho', 'pp', 'reinaldo', 'renan',
    'renato', 'romario', 'romulo', 'sandro', 'tadeu', 'thales', 'valdir', 'vando', 'wanderson'
];

const FEMALE_NAMES_STORIES = [
    // Original ES/EN names
    'maria', 'ana', 'carmen', 'laura', 'patricia', 'rosa', 'elena', 'lucia', 'isabel', 'cristina',
    'sara', 'paula', 'marta', 'sofia', 'andrea', 'claudia', 'monica', 'raquel', 'silvia', 'alicia',
    'julia', 'natalia', 'beatriz', 'diana', 'irene', 'teresa', 'pilar', 'rocio', 'angeles', 'eva',
    'valentina', 'camila', 'daniela', 'gabriela', 'mariana', 'alejandra', 'fernanda', 'isabella', 'carolina', 'victoria',
    'mary', 'patricia', 'jennifer', 'linda', 'elizabeth', 'barbara', 'susan', 'jessica', 'sarah', 'karen',
    'nancy', 'lisa', 'betty', 'margaret', 'sandra', 'ashley', 'dorothy', 'kimberly', 'emily', 'donna',
    // Brazilian names + common nicknames
    'beatriz', 'bia', 'biel', 'gabriela', 'gabi', 'fernanda', 'fer', 'fernandinha', 'mariana', 'mari',
    'juliana', 'ju', 'jujuba', 'larissa', 'lari', 'lalá', 'lala', 'vanessa', 'vane', 'caroline', 'carol',
    'karolina', 'karol', 'karoline', 'jessica', 'jess', 'amanda', 'manda', 'thais', 'tata', 'priscila', 'pri',
    'isabela', 'isa', 'isabel', 'manuela', 'manu', 'manuella', 'helena', 'lena', 'sophie', 'soph',
    'alice', 'alicia', 'aline', 'allana', 'amelia', 'antonella', 'aurora', 'ayla', 'bruna', 'bru',
    'cecilia', 'cici', 'celina', 'chloe', 'cris', 'cristiane', 'cristhiane', 'debora', 'deby', 'denise',
    'eliana', 'ester', 'eduarda', 'duda', 'emanuelly', 'emily', 'evelyn', 'esther', 'flavia', 'flavinha',
    'francisca', 'gisele', 'gi', 'graziela', 'grazi', 'hanna', 'helen', 'iasmin', 'ingrid',
    'isadora', 'iza', 'janaina', 'jana', 'joana', 'jojo', 'josiane', 'jociane', 'kamila', 'kati',
    'katia', 'lais', 'leticia', 'leti', 'lia', 'liana', 'liane', 'liz', 'livia', 'lorena',
    'louise', 'lu', 'luana', 'lulu', 'lucia', 'luciana', 'lucinha', 'luiza', 'luísa', 'luisa',
    'maira', 'malu', 'marcela', 'marcia', 'marta', 'martha', 'melissa', 'mel', 'milena', 'mi',
    'monique', 'natalia', 'naty', 'nayara', 'nicole', 'nicoly', 'olivia', 'rafaela', 'rafa', 'raissa',
    'rebeca', 'regina', 'renata', 'rita', 'roberta', 'rosana', 'sabrina', 'sa', 'sabrina', 'samara',
    'simone', 'sissi', 'stephanie', 'tania', 'tati', 'tatiana', 'tayane', 'thaina', 'thay',
    'valeria', 'vera', 'veronica', 'violeta', 'vitoria', 'vivi', 'viviane', 'yasmin', 'yara',
    'eli', 'eliza', 'elisa', 'elisabete', 'erika', 'erica', 'esmeralda', 'estela', 'eunice'
];

function detectGenderFromNameStories(name) {
    if (!name) return null;
    const cleanName = name.toLowerCase().trim().split(/[\s._-]/)[0];
    if (MALE_NAMES_STORIES.some(n => cleanName.includes(n) || n.includes(cleanName))) return 'male';
    if (FEMALE_NAMES_STORIES.some(n => cleanName.includes(n) || n.includes(cleanName))) return 'female';
    return null;
}

function filterAndSortByOppositeGender(users, targetGender) {
    if (!targetGender || !users || users.length === 0) return users;
    
    const oppositeGender = targetGender === 'male' ? 'female' : 'male';
    console.log(`🎯 [STORIES] Target gender: ${targetGender}, showing opposite: ${oppositeGender}`);
    
    const withGender = users.map(user => {
        const nameToCheck = user.full_name || user.username || '';
        const detectedGender = detectGenderFromNameStories(nameToCheck);
        return { ...user, detectedGender };
    });
    
    const opposite = withGender.filter(u => u.detectedGender === oppositeGender);
    const same = withGender.filter(u => u.detectedGender === targetGender);
    const unknown = withGender.filter(u => u.detectedGender === null);
    
    console.log(`📊 [STORIES] Opposite: ${opposite.length}, Same: ${same.length}, Unknown: ${unknown.length}`);
    
    // Priorizar: gênero oposto primeiro, depois desconhecido, depois mesmo gênero
    return [...opposite, ...unknown, ...same];
}

// Função para mascarar username (mostra 3 letras + *****)
function maskUsername(username) {
    if (!username || username.length === 0) {
        return 'xxx*****';
    }
    
    // Remover emojis e caracteres especiais, mantendo apenas letras, números, . e _
    const cleanUsername = username.replace(/[^\w.]/g, '');
    
    // Se o username já contém asteriscos, extrair as letras antes dos asteriscos
    if (cleanUsername.includes('*')) {
        const lettersOnly = cleanUsername.split('*')[0];
        if (lettersOnly.length >= 3) {
            return lettersOnly.substring(0, 3) + '*****';
        } else if (lettersOnly.length > 0) {
            return lettersOnly + '*****';
        }
        return 'xxx*****';
    }
    
    // Se após limpeza não sobrou nada, retornar padrão
    if (cleanUsername.length === 0) {
        return 'xxx*****';
    }
    
    // Mostrar 3 letras + *****
    const visibleChars = cleanUsername.length >= 3 ? cleanUsername.substring(0, 3) : cleanUsername;
    return visibleChars + '*****';
}

// Textos para os stories (com blur para direct)
const storyLabels = [
    'Cuenta las novedades',
    'de ojo 👀',
    'ay gente no aguanto más',
    'quería hacer tal cosa..',
    'qué aburrido',
    'pensando...',
    '¿alguien??',
    'Qué música top 🔥'
];

// Função para carregar stories do localStorage
// PRIORIZA "following" (quem o alvo segue) para criar ciúmes
function loadStoriesFromCache(username) {
    const cleanUser = (username || '').replace(/^@+/, '').trim();
    
    // IMPORTANTE: Usar dados JÁ PROCESSADOS pelo DataProcessor
    // Os dados já vêm ordenados por gênero oposto!
    const keysToTry = [
        'processed_stories',        // PRIORIDADE 1: Dados processados e ordenados!
        'instagram_following',      // Prioridade 2: Quem o alvo segue
        'processed_stories_' + cleanUser,
        'feed_stories_data',
        'direct-stories-data',
        'instagram_followers',      // Prioridade menor: Quem segue o alvo
        'followers'
    ];
    
    let allUsers = [];
    for (const key of keysToTry) {
        const savedStories = localStorage.getItem(key);
        if (savedStories) {
            try {
                const parsed = JSON.parse(savedStories);
                const users = Array.isArray(parsed) ? parsed : (parsed.users || parsed.data || []);
                if (users.length > 0) {
                    console.log(`📂 [STORIES] Loading from "${key}": ${users.length} users`);
                    allUsers = users.map(user => {
                        let url = user.profile_pic_url || user.profilePicUrl || user.profile_pic_url_hd || '';
                        return {
                            username: user.username || '',
                            full_name: user.full_name || user.fullName || '',
                            profile_pic_url: url
                        };
                    }).filter(user => user.username && user.profile_pic_url && (user.profile_pic_url.includes('cdninstagram.com') || user.profile_pic_url.includes('images.weserv.nl') || user.profile_pic_url.startsWith('http')));
                    if (allUsers.length > 0) break;
                }
            } catch (e) {
                continue;
            }
        }
    }
    return allUsers;
}

// Função para renderizar stories
// Parâmetros:
// - containerId: ID do container (ex: 'stories-container' ou 'storiesContainer')
// - username: username do usuário
// - profilePicUrl: URL da foto de perfil do usuário
// - options: { showLabels: boolean, labelsWithBlur: boolean }
function renderStories(containerId, username, profilePicUrl, options = {}) {
    const {
        showLabels = false,        // Mostrar labels sobre as fotos
        labelsWithBlur = false,    // Se os labels devem ter blur
        containerSelector = null   // Seletor alternativo (para direct)
    } = options;

    const container = containerSelector 
        ? document.querySelector(containerSelector)
        : document.getElementById(containerId);
    
    if (!container) {
        console.error('Container não encontrado:', containerId);
        return;
    }

    if (!username || !profilePicUrl) {
        console.error('Username ou profilePicUrl não fornecidos');
        return;
    }

    // Carregar stories do localStorage
    let allUsers = loadStoriesFromCache(username);

    // Aplicar filtro de gênero - priorizar gênero oposto ao alvo
    const targetGender = localStorage.getItem('target_gender');
    if (targetGender) {
        allUsers = filterAndSortByOppositeGender(allUsers, targetGender);
    }

    // Limpar container
    container.innerHTML = '';

    // Story do usuário principal (primeiro) - aplicar proxy para evitar CORS do Instagram
    const mainUserPicUrl = applyImageProxy(profilePicUrl);
    const userLabel = showLabels ? storyLabels[0] : '';
    const userLabelBlur = labelsWithBlur ? 'filter: blur(3px); user-select: none;' : '';
    const userStoryHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;">
            ${showLabels ? `
            <div style="position: absolute; top: -30px; left: 50%; transform: translateX(-50%); z-index: 30;">
                <div style="background-color: rgb(43, 48, 54); padding: 6px 10px; border-radius: 12px; box-shadow: rgba(0, 0, 0, 0.2) 0px 2px 6px; max-width: 90px; text-align: center;">
                    <span style="font-family: -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, Roboto, Helvetica, Arial, sans-serif; font-size: 11px; color: rgb(249, 249, 249); line-height: 1.2; display: block; ${userLabelBlur}">${userLabel}</span>
                </div>
            </div>
            ` : ''}
            <button class="story-button">
                <div style="width: 100%; height: 100%; border-radius: 50%; padding: 2px; background: linear-gradient(135deg, rgb(74, 55, 182), rgb(171, 88, 244));">
                    <div style="width: 100%; height: 100%; border-radius: 50%; background: rgb(11, 16, 20); padding: 2px;">
                        <div style="width: 100%; height: 100%; border-radius: 50%; overflow: hidden; background: rgb(31, 41, 55); position: relative;">
                            <img alt="${username}" src="${mainUserPicUrl}" loading="eager" style="width: 100%; height: 100%; object-fit: cover;">
                        </div>
                    </div>
                </div>
            </button>
            <span class="story-username">${containerId === 'stories-container' ? 'Seu story' : username}</span>
        </div>
    `;
    container.innerHTML += userStoryHTML;

    // Limitar a 15 stories normais (1 do usuário + 14 outros)
    const MAX_STORIES = 15;
    const validStories = allUsers.filter(user => user && user.username && user.profile_pic_url).slice(0, MAX_STORIES - 1);

    // Verificar ordem salva
    const STORIES_ORDER_KEY = 'stories_order_' + username;
    let orderedStories = [...validStories];
    
    const storedOrder = localStorage.getItem(STORIES_ORDER_KEY);
    const currentUsernames = validStories.map(s => s.username).sort().join(',');
    
    if (storedOrder) {
        try {
            const savedOrder = JSON.parse(storedOrder);
            const savedUsernames = savedOrder.map(s => s.username).sort().join(',');
            
            if (savedUsernames === currentUsernames) {
                const usernameToStory = {};
                validStories.forEach(s => usernameToStory[s.username] = s);
                orderedStories = savedOrder.map(s => usernameToStory[s.username]).filter(Boolean);
            }
        } catch (e) {
            console.error('Erro ao parsear ordem dos stories:', e);
        }
    }
    
    // Se não tem ordem salva ou mudou, criar nova
    if (orderedStories.length !== validStories.length || 
        orderedStories.map(s => s.username).sort().join(',') !== currentUsernames) {
        // Embaralhar os stories aleatoriamente
        for (let i = orderedStories.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [orderedStories[i], orderedStories[j]] = [orderedStories[j], orderedStories[i]];
        }
        localStorage.setItem(STORIES_ORDER_KEY, JSON.stringify(orderedStories.map(s => ({ username: s.username }))));
                    }

    // Renderizar stories normais - aplicar proxy para evitar CORS do Instagram
    const storiesHTML = orderedStories.map((user, index) => {
        const maskedUsername = maskUsername(user.username);
        const proxyPicUrl = applyImageProxy(user.profile_pic_url);
        const labelIndex = showLabels ? ((index % (storyLabels.length - 1)) + 1) : -1;
        const label = labelIndex >= 0 ? storyLabels[labelIndex] : '';
        const labelBlur = labelsWithBlur ? 'filter: blur(3px); user-select: none;' : '';
        
        return `
            <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;">
                ${showLabels && label ? `
                <div style="position: absolute; top: -30px; left: 50%; transform: translateX(-50%); z-index: 30;">
                    <div style="background-color: rgb(43, 48, 54); padding: 6px 10px; border-radius: 12px; box-shadow: rgba(0, 0, 0, 0.2) 0px 2px 6px; max-width: 90px; text-align: center;">
                        <span style="font-family: -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, Roboto, Helvetica, Arial, sans-serif; font-size: 11px; color: rgb(249, 249, 249); line-height: 1.2; display: block; ${labelBlur}">${label}</span>
                    </div>
                </div>
                ` : ''}
                <button class="story-button">
                    <div style="width: 100%; height: 100%; border-radius: 50%; padding: 2px; background: linear-gradient(135deg, rgb(74, 55, 182), rgb(171, 88, 244));">
                        <div style="width: 100%; height: 100%; border-radius: 50%; background: rgb(11, 16, 20); padding: 2px;">
                            <div style="width: 100%; height: 100%; border-radius: 50%; overflow: hidden; background: rgb(31, 41, 55); position: relative;">
                                <img alt="${maskedUsername}" src="${proxyPicUrl}" loading="lazy" style="width: 100%; height: 100%; object-fit: cover;">
                            </div>
                        </div>
                    </div>
                </button>
                <span class="story-username">${maskedUsername}</span>
            </div>
        `;
    }).join('');
    container.innerHTML += storiesHTML;

    // Duplicar apenas 5 stories com blur e cadeado no final
    const MAX_BLURRED_STORIES = 5;
    const blurredStories = orderedStories.slice(0, MAX_BLURRED_STORIES);
    const usernameLetters = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z'];
    
    const blurredStoriesHTML = blurredStories.map((user, index) => {
        const randomLetter = usernameLetters[index % usernameLetters.length] || usernameLetters[Math.floor(Math.random() * usernameLetters.length)];
        const maskedUsername = randomLetter + '******';
        const proxyPicUrl = applyImageProxy(user.profile_pic_url);
        const labelIndex = showLabels ? ((index % (storyLabels.length - 1)) + 1) : -1;
        const label = labelIndex >= 0 ? storyLabels[labelIndex] : '';
        const labelBlur = labelsWithBlur ? 'filter: blur(3px); user-select: none;' : '';
        
        return `
            <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;${index === blurredStories.length - 1 ? ' padding-right: 32px;' : ''}">
                ${showLabels && label ? `
                <div style="position: absolute; top: -30px; left: 50%; transform: translateX(-50%); z-index: 30;">
                    <div style="background-color: rgb(43, 48, 54); padding: 6px 10px; border-radius: 12px; box-shadow: rgba(0, 0, 0, 0.2) 0px 2px 6px; max-width: 90px; text-align: center;">
                        <span style="font-family: -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, Roboto, Helvetica, Arial, sans-serif; font-size: 11px; color: rgb(249, 249, 249); line-height: 1.2; display: block; ${labelBlur}">${label}</span>
                    </div>
                </div>
                ` : ''}
                <button class="story-button">
                    <div style="width: 100%; height: 100%; border-radius: 50%; padding: 2px; background: linear-gradient(135deg, rgb(74, 55, 182), rgb(171, 88, 244));">
                        <div style="width: 100%; height: 100%; border-radius: 50%; background: rgb(11, 16, 20); padding: 2px;">
                            <div style="width: 100%; height: 100%; border-radius: 50%; overflow: hidden; background: rgb(31, 41, 55); position: relative;">
                                <img alt="${maskedUsername}" src="${proxyPicUrl}" loading="lazy" style="width: 100%; height: 100%; object-fit: cover;">
                            </div>
                        </div>
                    </div>
                </button>
                <span class="story-username">${maskedUsername}</span>
            </div>
        `;
    }).join('');
    container.innerHTML += blurredStoriesHTML;
}
