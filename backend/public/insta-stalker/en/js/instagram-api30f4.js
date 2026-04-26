// ===================================
// INSTAGRAM API - Clean Integration
// API: RapidAPI - Instagram Premium API 2023
// ===================================

const RAPIDAPI_BASE_URL = 'https://instagram-premium-api-2023.p.rapidapi.com';
const RAPIDAPI_KEY = '7352a72a99msh5191c911d221cc6p1b28d7jsnfcece2b91934';
const RAPIDAPI_HOST = 'instagram-premium-api-2023.p.rapidapi.com';
const REQUEST_TIMEOUT = 30000; // 30 seconds

// Default headers for RapidAPI
const RAPIDAPI_HEADERS = {
    'X-RapidAPI-Key': RAPIDAPI_KEY,
    'X-RapidAPI-Host': RAPIDAPI_HOST,
    'Accept': 'application/json'
};

// Available endpoints (RapidAPI):
// - /user/profile?username=X                    → Basic profile
// - /user/followers?username=X                   → Followers list
// - /user/posts?username=X                       → Posts list
// - /user/suggested?username=X                   → Suggested profiles (private)

// ===================================
// UTILITY FUNCTIONS
// ===================================

/**
 * Image proxy to avoid CORS (only for external URLs)
 */
function getProxyImageUrl(imageUrl) {
    if (!imageUrl || imageUrl.trim() === '') {
        return './imagens/perfil-sem-foto.jpeg';
    }
    // Don't apply proxy to local URLs
    if (imageUrl.startsWith('./') || imageUrl.startsWith('/') || imageUrl.startsWith('../')) {
        return imageUrl;
    }
    // If already has proxy, return as is
    if (imageUrl.includes('images.weserv.nl') || imageUrl.includes('proxt-insta.projetinho-solo.workers.dev')) {
        return imageUrl;
    }
    // Only apply proxy to external URLs (http/https)
    if (!imageUrl.startsWith('http')) {
        return imageUrl;
    }
    return `https://proxt-insta.projetinho-solo.workers.dev/?url=${encodeURIComponent(imageUrl)}`;
}

/**
 * Image proxy for avatars (light version - stories)
 * Uses weserv.nl with reduced quality/size to load faster
 */
function getProxyImageUrlLight(imageUrl) {
    if (!imageUrl || imageUrl.trim() === '') {
        return './imagens/perfil-sem-foto.jpeg';
    }
    if (imageUrl.startsWith('./') || imageUrl.startsWith('/') || imageUrl.startsWith('../')) {
        return imageUrl;
    }
    if (imageUrl.includes('images.weserv.nl') || imageUrl.includes('proxt-insta.projetinho-solo.workers.dev')) {
        return imageUrl;
    }
    if (!imageUrl.startsWith('http')) {
        return imageUrl;
    }
    // Use weserv.nl with small size (80px) and low quality (50) for avatars
    const urlWithoutProtocol = imageUrl.replace(/^https?:\/\//, '');
    return `https://images.weserv.nl/?url=${encodeURIComponent(urlWithoutProtocol)}&w=80&h=80&fit=cover&q=50`;
}

/**
 * Fetch with timeout
 */
async function fetchWithTimeout(url, options = {}, timeout = REQUEST_TIMEOUT) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal,
            headers: {
                ...RAPIDAPI_HEADERS,
                ...options.headers
            }
        });

        clearTimeout(timeoutId);

        let data;
        try {
            data = await response.json();
        } catch (parseError) {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            throw parseError;
        }

        return data;
    } catch (error) {
        clearTimeout(timeoutId);

        if (error.name === 'AbortError') {
            throw new Error('Request timeout');
        }

        throw error;
    }
}

/**
 * Fetch com MÚLTIPLAS tentativas PARALELAS e SEM timeout curto
 * Faz 2 requisições simultâneas, continua tentando até maxTime
 */
async function fetchWithParallelRetry(url, options = {}, maxTime = 40000) {
    const startTime = Date.now();
    let round = 0;
    
    while (Date.now() - startTime < maxTime) {
        round++;
        const roundStart = Date.now();
        
        console.log(`⚡⚡ Round ${round}: Making 2 PARALLEL requests`);
        
        try {
            // Make 2 requests AT THE SAME TIME, without short timeout
            // Usa Promise.race para pegar a primeira que responder
            const promises = [
                fetch(url, {
                    ...options,
                    headers: {
                        ...RAPIDAPI_HEADERS,
                        ...options.headers
                    }
                }).then(async (response) => {
                    // Verificar status HTTP antes de fazer parse
                    if (!response.ok) {
                        // Tentar fazer parse do JSON mesmo em caso de erro
                        let errorData = null;
                        try {
                            errorData = await response.json();
                        } catch (e) {
                            // Se não conseguir fazer parse, usar mensagem padrão
                        }
                        
                        const error = new Error(errorData?.error || errorData?.message || `HTTP ${response.status}: ${response.statusText}`);
                        // Se for 404, marcar como fatal (usuário não encontrado)
                        if (response.status === 404) {
                            error.isFatal = true;
                        }
                        return { success: false, error, attempt: 1 };
                    }
                    
                    // Se resposta OK, fazer parse do JSON
                    const data = await response.json();
                    
                    // Verificar se a resposta tem status "ok" na estrutura
                    if (data && data.status === 'ok' && data.user) {
                        return { success: true, data, attempt: 1 };
                    }
                    
                    // Check if response contains error
                    if (data && data.error) {
                        const error = new Error(data.error);
                        // Se for erro de usuário não encontrado, marcar como fatal
                        if (data.error.includes('não encontrado') || 
                            data.error.includes('not found') || 
                            data.error.includes('User not found')) {
                            error.isFatal = true;
                        }
                        return { success: false, error, attempt: 1 };
                    }
                    
                    // Se não tem erro mas também não tem dados válidos, considerar como sucesso parcial
                    return { success: true, data, attempt: 1 };
                }).catch(err => ({ success: false, error: err, attempt: 1 })),
                
                fetch(url, {
                    ...options,
                    headers: {
                        ...RAPIDAPI_HEADERS,
                        ...options.headers
                    }
                }).then(async (response) => {
                    // Verificar status HTTP antes de fazer parse
                    if (!response.ok) {
                        // Tentar fazer parse do JSON mesmo em caso de erro
                        let errorData = null;
                        try {
                            errorData = await response.json();
                        } catch (e) {
                            // Se não conseguir fazer parse, usar mensagem padrão
                        }
                        
                        const error = new Error(errorData?.error || errorData?.message || `HTTP ${response.status}: ${response.statusText}`);
                        // Se for 404, marcar como fatal (usuário não encontrado)
                        if (response.status === 404) {
                            error.isFatal = true;
                        }
                        return { success: false, error, attempt: 2 };
                    }
                    
                    // Se resposta OK, fazer parse do JSON
                    const data = await response.json();
                    
                    // Verificar se a resposta tem status "ok" na estrutura
                    if (data && data.status === 'ok' && data.user) {
                        return { success: true, data, attempt: 2 };
                    }
                    
                    // Check if response contains error
                    if (data && data.error) {
                        const error = new Error(data.error);
                        // Se for erro de usuário não encontrado, marcar como fatal
                        if (data.error.includes('não encontrado') || 
                            data.error.includes('not found') || 
                            data.error.includes('User not found')) {
                            error.isFatal = true;
                        }
                        return { success: false, error, attempt: 2 };
                    }
                    
                    // Se não tem erro mas também não tem dados válidos, considerar como sucesso parcial
                    return { success: true, data, attempt: 2 };
                }).catch(err => ({ success: false, error: err, attempt: 2 }))
            ];
            
            // Wait for ANY ONE to respond (the fastest)
            const result = await Promise.race(promises);
            const roundDuration = Date.now() - roundStart;
            
            if (result.success) {
                // Check if data is valid before returning
                const responseData = result.data;
                
                // Verificar se a resposta tem a estrutura esperada: { status: "ok", user: {...} }
                if (responseData && responseData.status === 'ok' && responseData.user) {
                    console.log(`✅ VALID SUCCESS in round ${round} (attempt #${result.attempt}) in ${roundDuration}ms`);
                    return responseData;
                }
                
                // Tentar outras estruturas possíveis
                const profileData = responseData?.data || responseData?.user || responseData;
                const hasValidData = (profileData && profileData.username) || 
                                    (profileData && profileData.perfil_buscado && profileData.perfil_buscado.username) ||
                                    (responseData && responseData.user && responseData.user.username);
                
                if (hasValidData) {
                    console.log(`✅ VALID SUCCESS in round ${round} (attempt #${result.attempt}) in ${roundDuration}ms`);
                    return responseData;
                } else {
                    console.warn(`⚠️ Round ${round} returned invalid data in ${roundDuration}ms (attempt #${result.attempt}) - CONTINUING...`);
                    console.warn(`📊 Dados recebidos:`, responseData);
                }
            } else {
                // Se for erro fatal (usuário não encontrado), parar imediatamente
                if (result.error && result.error.isFatal) {
                    console.error(`🚫 Erro fatal detectado: ${result.error.message} - PARANDO tentativas`);
                    throw result.error;
                }
                console.warn(`❌ Round ${round} falhou em ${roundDuration}ms (tentativa #${result.attempt}):`, result.error?.message, '- CONTINUANDO...');
            }
            
        } catch (error) {
            const roundDuration = Date.now() - roundStart;
            console.warn(`❌ Round ${round} exception em ${roundDuration}ms:`, error.message);
        }
        
        // Check if there's still time
        const elapsed = Date.now() - startTime;
        if (elapsed >= maxTime) {
            console.error(`⏱️ Time limit of ${maxTime}ms reached after ${round} rounds`);
            throw new Error('Nenhuma API conseguiu retornar o perfil');
        }
        
        // Wait 2 seconds between attempts to avoid overloading
        console.log(`🔄 Waiting 2s before next attempt... (elapsed time: ${elapsed}ms / ${maxTime}ms)`);
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
    
    throw new Error('Tempo máximo excedido sem sucesso');
}

// ===================================
// API ENDPOINTS
// ===================================

/**
 * Buscar perfil por username (RÁPIDO - para modal de confirmação)
 * Endpoint: /api/first?tipo=perfil&username=X
 */
async function fetchProfileByUsername(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();

        if (!cleanUsername) {
            throw new Error('Username inválido');
        }

        console.log('🔍 Searching profile quickly:', cleanUsername);

        // Usar endpoint /v2/user/by/username (seguindo exemplo fornecido)
        const data = await fetchWithParallelRetry(
            `${RAPIDAPI_BASE_URL}/v2/user/by/username?username=${encodeURIComponent(cleanUsername)}`,
            {},
            40000
        );

        console.log('📦 Resposta da API:', data);
        
        // Log full API response structure for debugging
        console.log('🔍 [DEBUG] Full API response structure:', JSON.stringify(data, null, 2).substring(0, 500));

        if (!data || data.error) {
            throw new Error(data?.error || 'Error fetching profile');
        }

        // RapidAPI may return error in format { error: "..." } or { message: "..." }
        if (!data || data.error || data.message) {
            throw new Error(data?.error || data?.message || 'Error fetching profile');
        }

        // A API retorna: { status: "ok", user: {...} }
        // Verificar estrutura da resposta
        let userData = null;
        
        // Estrutura do /v1/user/web_profile_info: { user: {...} } (mesma do PHP)
        if (data && data.user) {
            // Resposta direta com user (formato esperado do PHP)
            userData = data.user;
            console.log('✅ [DEBUG] Estrutura correta detectada: { user: {...} }');
        } else if (data && data.data && data.data.user) {
            // Resposta aninhada
            userData = data.data.user;
            console.log('✅ [DEBUG] Estrutura com data.user');
        } else if (data && data.data) {
            // Resposta com data direto
            userData = data.data;
            console.log('✅ [DEBUG] Estrutura com data');
        } else if (data && data.status === 'ok' && data.user) {
            // Resposta com status ok
            userData = data.user;
            console.log('✅ [DEBUG] Estrutura com status ok');
        } else {
            // Tentar usar data diretamente
            userData = data;
            console.log('✅ [DEBUG] Usando data diretamente');
        }
        
        // Log profile data structure for debugging
        console.log('🔍 [DEBUG] User data structure:', JSON.stringify(userData, null, 2).substring(0, 500));
        
        if (userData && userData.username) {
            // Adapt RapidAPI response structure
            
            // Map full name - try multiple possible fields
            const fullName = userData.full_name || 
                           userData.fullName || 
                           userData.name || 
                           userData.display_name || 
                           userData.displayName ||
                           userData.fullname ||
                           '';
            
            // Validate username - ensure it matches the searched username (case-insensitive)
            const apiUsername = (userData.username || '').toLowerCase();
            const searchedUsername = cleanUsername.toLowerCase();
            
            // If API returns different username, use the searched one and log warning
            if (apiUsername && apiUsername !== searchedUsername) {
                console.warn(`⚠️ API returned different username: "${userData.username}" but searched for "${cleanUsername}". Using searched username.`);
            }
            
            // Map profile picture (mesma lógica do PHP: profile_pic_url_hd primeiro)
            const profilePicUrl = userData.profile_pic_url_hd || 
                                 userData.profile_pic_url || 
                                 userData.profilePicUrl || 
                                 userData.profilePicUrlHd ||
                                 userData.profile_picture || 
                                 userData.profilePicture ||
                                 userData.profilePic ||
                                 userData.avatar ||
                                 userData.avatar_url ||
                                 userData.picture ||
                                 userData.picture_url ||
                                 userData.image ||
                                 userData.image_url ||
                                 './imagens/perfil-sem-foto.jpeg';
            
            // Log profile picture URL for debugging
            if (profilePicUrl && profilePicUrl !== './imagens/perfil-sem-foto.jpeg') {
                console.log('📸 Profile picture URL found:', profilePicUrl.substring(0, 100));
            } else {
                console.warn('⚠️ No profile picture URL found in API response. Available fields:', Object.keys(userData).filter(k => k.toLowerCase().includes('pic') || k.toLowerCase().includes('avatar') || k.toLowerCase().includes('image') || k.toLowerCase().includes('picture')));
            }
            
            // Seguir o padrão do exemplo fornecido
            const profile = {
                pk: userData.id ?? String(userData.pk ?? ""),
                username: cleanUsername, // Always use the searched username
                full_name: userData.full_name ?? "",
                biography: userData.biography ?? "",
                profile_pic_url: userData.profile_pic_url ?? "",
                is_verified: userData.is_verified ?? false,
                is_private: userData.is_private ?? false,
                is_business: userData.is_business ?? false,
                media_count: userData.media_count ?? 0,
                follower_count: userData.follower_count ?? 0,
                following_count: userData.following_count ?? 0
            };

            console.log('📋 Profile recebido:', {
                pk: profile.pk,
                username: profile.username,
                full_name: profile.full_name,
                is_private: profile.is_private,
                follower_count: profile.follower_count
            });

            console.log('✅ Perfil carregado:', profile.username);
            return profile;
        }

        throw new Error('Perfil não encontrado. Verifique se o nome de usuário está correto.');
    } catch (error) {
        console.error('❌ Error fetching profile:', error);
        throw error;
    }
}

/**
 * Buscar dados completos (após confirmar perfil)
 * Endpoint: /api/first?tipo=busca_completa&username=X
 * 
 * Resposta esperada:
 * {
 *   perfil_buscado: { username, full_name, profile_pic_url, is_private },
 *   lista_perfis_publicos: [{ username, full_name, profile_pic_url, is_verified }],
 *   posts: [{ de_usuario: {...}, post: { image_url, video_url, is_video, ... } }]
 * }
 */
async function fetchCompleteData(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();

        console.log('🔎 Buscando dados completos:', cleanUsername);

        // Primeiro buscar perfil para obter user_id (necessário para medias e following)
        // Usar /v2/user/by/username seguindo o exemplo fornecido
        const profileForId = await fetch(`${RAPIDAPI_BASE_URL}/v2/user/by/username?username=${encodeURIComponent(cleanUsername)}`, {
            method: 'GET',
            headers: RAPIDAPI_HEADERS
        }).then(r => r.ok ? r.json() : null).catch(() => null);
        
        const userId = profileForId?.user?.id ?? String(profileForId?.user?.pk ?? "");
        
        console.log('🔍 [fetchCompleteData] User ID obtido:', userId);
        console.log('🔍 [fetchCompleteData] Profile data:', JSON.stringify(profileForId, null, 2).substring(0, 500));
        
        if (!userId) {
            console.error('❌ [fetchCompleteData] Não foi possível obter user_id do perfil');
        }
        
        // Fetch data in parallel: profile, following (quem o usuário segue) e posts
        // Usar /v2/user/by/username seguindo o exemplo fornecido
        const [profileResponse, followersResponse, postsResponse] = await Promise.allSettled([
            fetch(`${RAPIDAPI_BASE_URL}/v2/user/by/username?username=${encodeURIComponent(cleanUsername)}`, {
                method: 'GET',
                headers: RAPIDAPI_HEADERS
            }),
            // Usar /v2/user/following com user_id (mesmo do PHP) - quem o usuário segue
            userId ? fetch(`${RAPIDAPI_BASE_URL}/v2/user/following?user_id=${encodeURIComponent(userId)}`, {
                method: 'GET',
                headers: RAPIDAPI_HEADERS
            }) : Promise.reject(new Error('User ID não encontrado para buscar following')),
            // Usar /v1/user/medias com user_id (mesmo do PHP)
            userId ? fetch(`${RAPIDAPI_BASE_URL}/v1/user/medias?user_id=${encodeURIComponent(userId)}&amount=20`, {
                method: 'GET',
                headers: RAPIDAPI_HEADERS
            }) : Promise.reject(new Error('User ID não encontrado para buscar medias'))
        ]);

        // Process profile response (estrutura: { user: {...} })
        let profileData = null;
        if (profileResponse.status === 'fulfilled' && profileResponse.value.ok) {
            profileData = await profileResponse.value.json();
            console.log('📦 [fetchCompleteData] Profile response:', JSON.stringify(profileData, null, 2).substring(0, 500));
        } else {
            console.warn('⚠️ [fetchCompleteData] Profile response failed:', profileResponse.status, profileResponse.reason);
        }
        
        // Extrair userData da estrutura correta (mesma do PHP)
        const userData = profileData?.user || profileData?.data?.user || profileData?.data || profileData || {};

        // Process following response (quem o usuário segue) - formato: { response: { users: [...] } }
        let followersData = [];
        if (followersResponse.status === 'fulfilled' && followersResponse.value.ok) {
            const followersJson = await followersResponse.value.json();
            console.log('📦 [fetchCompleteData] Following response raw:', JSON.stringify(followersJson, null, 2).substring(0, 500));
            
            // A API retorna: { response: { users: [...] }, status: "ok" }
            if (followersJson.response && followersJson.response.users && Array.isArray(followersJson.response.users)) {
                followersData = followersJson.response.users;
                console.log('✅ [fetchCompleteData] Following encontrados em response.users:', followersData.length, 'usuários');
            } else if (Array.isArray(followersJson.data)) {
                followersData = followersJson.data;
                console.log('✅ [fetchCompleteData] Following encontrados em data:', followersData.length, 'usuários');
            } else if (Array.isArray(followersJson.followers)) {
                followersData = followersJson.followers;
                console.log('✅ [fetchCompleteData] Following encontrados em followers:', followersData.length, 'usuários');
            } else if (Array.isArray(followersJson.results)) {
                followersData = followersJson.results;
                console.log('✅ [fetchCompleteData] Following encontrados em results:', followersData.length, 'usuários');
            } else if (Array.isArray(followersJson)) {
                followersData = followersJson;
                console.log('✅ [fetchCompleteData] Following é array direto:', followersData.length, 'usuários');
            } else {
                console.warn('⚠️ [fetchCompleteData] Formato de resposta de following desconhecido. Chaves disponíveis:', Object.keys(followersJson));
                if (followersJson.response) {
                    console.warn('⚠️ [fetchCompleteData] Estrutura de response:', Object.keys(followersJson.response));
                }
            }
            
            if (followersData.length > 0) {
                console.log('📦 [fetchCompleteData] Sample following user:', JSON.stringify(followersData[0], null, 2).substring(0, 400));
                console.log('📸 [fetchCompleteData] Sample following profile_pic_url:', followersData[0].profile_pic_url?.substring(0, 100));
            } else {
                console.warn('⚠️ [fetchCompleteData] Nenhum usuário encontrado na resposta de following');
            }
        } else {
            console.warn('⚠️ [fetchCompleteData] Following response failed:', followersResponse.status, followersResponse.reason);
            if (followersResponse.reason) {
                console.error('❌ [fetchCompleteData] Erro detalhado:', followersResponse.reason);
            }
        }

        // Process posts response (estrutura: array direto de medias)
        let postsData = [];
        if (postsResponse.status === 'fulfilled' && postsResponse.value.ok) {
            const postsJson = await postsResponse.value.json();
            // /v1/user/medias retorna array direto ou { data: [...] }
            postsData = Array.isArray(postsJson) ? postsJson : (postsJson.data || postsJson.posts || postsJson.results || []);
            console.log('📦 [fetchCompleteData] Posts response:', postsData.length, 'posts');
            if (postsData.length > 0) {
                console.log('📦 [fetchCompleteData] Sample post:', JSON.stringify(postsData[0], null, 2).substring(0, 300));
            }
        } else {
            console.warn('⚠️ [fetchCompleteData] Posts response failed:', postsResponse.status, postsResponse.reason);
        }
        
        // Mapear nome completo - tentar múltiplos campos possíveis
        const fullName = userData.full_name || 
                        userData.fullName || 
                        userData.name || 
                        userData.display_name || 
                        userData.displayName ||
                        userData.fullname ||
                        '';
        
        // Map profile picture for main user (mesma lógica do PHP: profile_pic_url_hd primeiro)
        const userProfilePicUrl = userData.profile_pic_url_hd || 
                                 userData.profile_pic_url || 
                                 userData.profilePicUrl || 
                                 userData.profilePicUrlHd ||
                                 userData.profile_picture || 
                                 userData.profilePicture ||
                                 userData.profilePic ||
                                 userData.avatar ||
                                 userData.avatar_url ||
                                 userData.picture ||
                                 userData.picture_url ||
                                 userData.image ||
                                 userData.image_url ||
                                 './imagens/perfil-sem-foto.jpeg';
        
        // Extrair seguidores (mesma estrutura do PHP: edge_followed_by.count)
        const followersCount = userData.edge_followed_by?.count || userData.follower_count || userData.followerCount || userData.followers || 0;
        
        // Helper function to extract profile picture from follower/user object
        const getProfilePicUrl = (user) => {
            // Tentar múltiplos campos possíveis (em ordem de prioridade)
            const possibleFields = [
                'profile_pic_url',
                'profilePicUrl',
                'profile_pic_url_hd',
                'profilePicUrlHd',
                'profile_picture',
                'profilePicture',
                'profilePic',
                'avatar',
                'avatar_url',
                'picture',
                'picture_url',
                'image',
                'image_url'
            ];
            
            for (const field of possibleFields) {
                if (user[field] && typeof user[field] === 'string' && user[field].trim() !== '') {
                    // Retornar se for URL válida (http/https) ou se já tem proxy aplicado
                    if (user[field].startsWith('http') || user[field].startsWith('./') || user[field].startsWith('/')) {
                        return user[field];
                    }
                }
            }
            
            // Se não encontrou nenhuma URL válida, retornar fallback
            return './imagens/perfil-sem-foto.jpeg';
        };
        
        console.log('📸 [fetchCompleteData] User profile picture URL:', userProfilePicUrl.substring(0, 100));
        if (followersData.length > 0) {
            console.log('📸 [fetchCompleteData] Sample follower profile picture:', getProfilePicUrl(followersData[0]).substring(0, 100));
        }
        
        // Seguir o padrão do exemplo fornecido: extrair dados diretamente de userData
        const data = {
            perfil_buscado: {
                username: cleanUsername, // Always use the searched username
                full_name: userData.full_name ?? "",
                profile_pic_url: userProfilePicUrl,
                biography: userData.biography ?? "",
                media_count: userData.media_count ?? 0,
                follower_count: userData.follower_count ?? 0,
                following_count: userData.following_count ?? 0,
                is_private: userData.is_private ?? false,
                is_verified: userData.is_verified ?? false,
                is_business: userData.is_business ?? false,
                pk: userData.id ?? String(userData.pk ?? "")
            },
            lista_perfis_publicos: Array.isArray(followersData) ? followersData.map(f => {
                const profilePic = getProfilePicUrl(f);
                const username = f.username || '';
                const fullName = f.full_name || f.fullName || f.name || f.display_name || f.displayName || f.fullname || '';
                
                // Log para debug
                if (!profilePic || profilePic === './imagens/perfil-sem-foto.jpeg') {
                    console.warn('⚠️ [fetchCompleteData] Follower sem foto válida:', username, '| Campos disponíveis:', Object.keys(f).filter(k => k.toLowerCase().includes('pic') || k.toLowerCase().includes('avatar') || k.toLowerCase().includes('image')));
                }
                
                return {
                    username: username,
                    full_name: fullName,
                    profile_pic_url: profilePic,
                    is_verified: f.is_verified || f.isVerified || false,
                    is_private: f.is_private || f.isPrivate || false
                };
            }) : [],
            posts: Array.isArray(postsData) ? postsData.map(p => {
                // Processar imagem (mesma lógica do PHP: choosePreviewUrl)
                let imageUrl = '';
                if (p.image_versions && Array.isArray(p.image_versions) && p.image_versions.length > 0) {
                    // Escolher melhor imagem (mesma lógica do PHP: pickBestImage)
                    for (const version of p.image_versions) {
                        const url = version.url || '';
                        if (url.includes('p750x750') || url.includes('s750x750')) {
                            imageUrl = url;
                            break;
                        }
                    }
                    if (!imageUrl) {
                        for (const version of p.image_versions) {
                            const url = version.url || '';
                            if (url.includes('dst-jpg')) {
                                imageUrl = url;
                                break;
                            }
                        }
                    }
                    if (!imageUrl && p.image_versions[0]) {
                        imageUrl = p.image_versions[0].url || '';
                    }
                }
                // Verificar resources (carousel)
                if (!imageUrl && p.resources && Array.isArray(p.resources)) {
                    for (const resource of p.resources) {
                        if (resource.image_versions && Array.isArray(resource.image_versions)) {
                            for (const version of resource.image_versions) {
                                const url = version.url || '';
                                if (url.includes('p750x750') || url.includes('s750x750')) {
                                    imageUrl = url;
                                    break;
                                }
                            }
                            if (imageUrl) break;
                        }
                        if (!imageUrl && resource.thumbnail_url) {
                            imageUrl = resource.thumbnail_url;
                            break;
                        }
                    }
                }
                // Fallback para outros campos
                if (!imageUrl) {
                    imageUrl = p.thumbnail_url || p.image_url || p.imageUrl || p.display_url || '';
                }
                
                // Processar vídeo
                let videoUrl = p.video_url || p.videoUrl || null;
                
                // Processar timestamp (mesma lógica do PHP)
                let timestamp = 0;
                if (p.taken_at_ts) {
                    timestamp = parseInt(p.taken_at_ts);
                } else if (p.taken_at) {
                    timestamp = typeof p.taken_at === 'string' ? Math.floor(new Date(p.taken_at).getTime() / 1000) : parseInt(p.taken_at);
                } else if (p.timestamp) {
                    timestamp = parseInt(p.timestamp);
                }
                
                // Processar media_type (mesma lógica do PHP: 1=photo, 2=video, 8=carousel)
                const mediaType = parseInt(p.media_type || 0);
                const isVideo = mediaType === 2;
                
                return {
                    de_usuario: {
                        username: cleanUsername, // Sempre usar o username pesquisado
                        full_name: fullName,
                        profile_pic_url: userProfilePicUrl
                    },
                    post: {
                        id: p.id || p.pk || '',
                        shortcode: p.code || p.shortcode || '',
                        image_url: imageUrl,
                        video_url: videoUrl,
                        is_video: isVideo,
                        caption: p.caption_text || p.caption || p.text || '',
                        like_count: parseInt(p.like_count || 0),
                        comment_count: parseInt(p.comment_count || 0),
                        taken_at: timestamp,
                        media_type: mediaType
                    }
                };
            }) : []
        };

        console.log('📦 Dados completos recebidos:', data);

        if (data) {
            // 1. Salvar perfil do usuário principal primeiro (com foto)
            if (data.perfil_buscado) {
                const profileData = {
                    username: data.perfil_buscado.username || cleanUsername,
                    full_name: data.perfil_buscado.full_name || '',
                    profile_pic_url: data.perfil_buscado.profile_pic_url || './imagens/perfil-sem-foto.jpeg',
                    is_private: data.perfil_buscado.is_private || false,
                    is_verified: data.perfil_buscado.is_verified || false,
                    biography: data.perfil_buscado.biography || '',
                    media_count: data.perfil_buscado.media_count || 0,
                    follower_count: data.perfil_buscado.follower_count || 0,
                    following_count: data.perfil_buscado.following_count || 0,
                    pk: data.perfil_buscado.pk || null
                };
                localStorage.setItem('instagram_profile', JSON.stringify(profileData));
                console.log('💾 [SAVE] Perfil do usuário principal salvo:', profileData.username, '| Foto:', profileData.profile_pic_url.substring(0, 100), '| Posts:', profileData.media_count);
            }
            
            // 2. Salvar lista de perfis públicos como followers (para stories)
            if (data.lista_perfis_publicos && data.lista_perfis_publicos.length > 0) {
                const followers = data.lista_perfis_publicos.map((p, idx) => {
                    const followerData = {
                        username: p.username || '',
                        full_name: p.full_name || '',
                        profile_pic_url: p.profile_pic_url || './imagens/perfil-sem-foto.jpeg',
                        is_verified: p.is_verified || false,
                        is_private: p.is_private || false
                    };
                    if (idx < 3) {
                        console.log('💾 [SAVE] Follower', idx, ':', followerData.username, '| Foto:', followerData.profile_pic_url.substring(0, 100));
                    }
                    return followerData;
                });
                localStorage.setItem('followers', JSON.stringify(followers));
                localStorage.setItem('instagram_followers', JSON.stringify(followers));
                localStorage.setItem('chaining_results', JSON.stringify(followers));
                console.log('💾 [SAVE] Followers/Stories salvos:', followers.length, 'usuários');
                if (followers.length > 0) {
                    console.log('📸 [SAVE] Primeiros 3 followers salvos:', followers.slice(0, 3).map(f => ({ username: f.username, profile_pic_url: f.profile_pic_url.substring(0, 80) })));
                }
            } else {
                console.warn('⚠️ [SAVE] Nenhum follower para salvar! lista_perfis_publicos está vazio ou não existe.');
            }
            
            // 2. Salvar posts (mantendo formato esperado pelo feed.html)
            // O feed espera: { post: { image_url, ... }, username: "..." }
            if (data.posts && data.posts.length > 0) {
                const posts = data.posts.map(item => {
                    // Garantir que username sempre existe
                    const postUsername = item.de_usuario?.username || cleanUsername || '';
                    const postFullName = item.de_usuario?.full_name || fullName || '';
                    const postProfilePic = item.de_usuario?.profile_pic_url || userProfilePicUrl || './imagens/perfil-sem-foto.jpeg';
                    
                    console.log('💾 [SAVE POSTS] Salvando post com username:', postUsername, '| profile_pic_url:', postProfilePic.substring(0, 80));
                    
                    return {
                        // Dados aninhados do post (formato esperado pelo feed.html)
                        post: {
                            id: item.post?.id || '',
                            shortcode: item.post?.shortcode || '',
                            image_url: item.post?.image_url || '',
                            video_url: item.post?.video_url || null,
                            is_video: item.post?.is_video || false,
                            caption: item.post?.caption || '',
                            like_count: item.post?.like_count || 0,
                            comment_count: item.post?.comment_count || 0,
                            taken_at: item.post?.taken_at || 0,
                            media_type: item.post?.media_type || (item.post?.is_video ? 'VIDEO' : 'IMAGE')
                        },
                        // Dados de quem postou - SEMPRE preencher com valores válidos
                        username: postUsername,
                        full_name: postFullName,
                        profile_pic_url: postProfilePic
                    };
                });
                localStorage.setItem('feed_real_posts', JSON.stringify(posts));
                localStorage.setItem('instagram_posts', JSON.stringify(posts));
                console.log('💾 Posts salvos:', posts.length);
            }
            
            // 3. Salvar/atualizar perfil buscado
            if (data.perfil_buscado) {
                const existingProfile = JSON.parse(localStorage.getItem('instagram_profile') || '{}');
                const updatedProfile = { 
                    ...existingProfile, 
                    ...data.perfil_buscado,
                    timestamp: Date.now()
                };
                localStorage.setItem('instagram_profile', JSON.stringify(updatedProfile));
                console.log('💾 Perfil atualizado com media_count:', updatedProfile.media_count);
            }
            
            console.log('✅ Todos os dados foram salvos no localStorage');
        }

        return data;
    } catch (error) {
        console.error('❌ Error fetching complete data:', error);
        return null;
    }
}

/**
 * Buscar seguidores/sugeridos (para perfis privados)
 * Endpoint: /api/field?campo=perfis_sugeridos&username=X
 */
async function fetchPrivateProfile(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();

        console.log('🔒 Buscando perfis sugeridos:', cleanUsername);

        const data = await fetchWithTimeout(
            `${RAPIDAPI_BASE_URL}/user/suggested?username=${encodeURIComponent(cleanUsername)}&limit=12`
        );

        const users = [];
        
        // RapidAPI may return in different formats
        const usersArray = data.data || data.results || data.suggested || data.users || [];
        
        if (Array.isArray(usersArray) && usersArray.length > 0) {
            usersArray.forEach(user => {
                // Map profile picture - try multiple possible fields
                const profilePicUrl = user.profile_pic_url || 
                                     user.profilePicUrl || 
                                     user.profile_pic_url_hd || 
                                     user.profilePicUrlHd ||
                                     user.profile_picture || 
                                     user.profilePicture ||
                                     user.profilePic ||
                                     user.avatar ||
                                     user.avatar_url ||
                                     user.picture ||
                                     user.picture_url ||
                                     user.image ||
                                     user.image_url ||
                                     './imagens/perfil-sem-foto.jpeg';
                
                users.push({
                    username: user.username || '',
                    full_name: user.full_name || user.fullName || user.name || user.display_name || user.displayName || user.fullname || '',
                    profile_pic_url: profilePicUrl,
                    is_verified: user.is_verified || user.isVerified || false,
                    is_private: user.is_private || user.isPrivate || false,
                    pk: user.id || user.user_id || user.pk || ''
                });
            });
        }

        // Remove duplicates by username
        const uniqueUsers = users.filter((user, index, self) => 
            index === self.findIndex(u => u.username === user.username)
        ).slice(0, 12);

        if (uniqueUsers.length > 0) {
            localStorage.setItem('chaining_results', JSON.stringify(uniqueUsers));
            localStorage.setItem('followers', JSON.stringify(uniqueUsers));
            console.log('💾 Perfis sugeridos salvos:', uniqueUsers.length);
            if (uniqueUsers.length > 0 && uniqueUsers[0].profile_pic_url) {
                console.log('📸 Sample suggested profile picture:', uniqueUsers[0].profile_pic_url.substring(0, 100));
            }
        }

        return {
            profile: null,
            chaining_results: uniqueUsers,
            posts: []
        };
    } catch (error) {
        console.error('❌ Error fetching suggested profiles:', error.message);
        return null;
    }
}

/**
 * Buscar seguidores (para perfis públicos)
 * Endpoint: /api/field?campo=lista_seguidores&username=X
 */
async function fetchPublicProfile(username) {
    try {
        const cleanUsername = typeof username === 'string' ? username.replace(/^@+/, '').trim() : username;

        console.log('🔓 Buscando seguidores:', cleanUsername);

        const data = await fetchWithTimeout(
            `${RAPIDAPI_BASE_URL}/user/followers?username=${encodeURIComponent(cleanUsername)}&limit=20`
        );

        const users = [];
        
        // RapidAPI may return in different formats
        const usersArray = data.data || data.results || data.followers || [];
        
        if (Array.isArray(usersArray) && usersArray.length > 0) {
            usersArray.forEach(user => {
                // Map profile picture - try multiple possible fields
                const profilePicUrl = user.profile_pic_url || 
                                     user.profilePicUrl || 
                                     user.profile_pic_url_hd || 
                                     user.profilePicUrlHd ||
                                     user.profile_picture || 
                                     user.profilePicture ||
                                     user.profilePic ||
                                     user.avatar ||
                                     user.avatar_url ||
                                     user.picture ||
                                     user.picture_url ||
                                     user.image ||
                                     user.image_url ||
                                     './imagens/perfil-sem-foto.jpeg';
                
                users.push({
                    username: user.username || '',
                    full_name: user.full_name || user.fullName || user.name || user.display_name || user.displayName || user.fullname || '',
                    profile_pic_url: profilePicUrl,
                    is_verified: user.is_verified || user.isVerified || false,
                    is_private: user.is_private || user.isPrivate || false,
                    pk: user.id || user.user_id || user.pk || ''
                });
            });
        }

        // Remove duplicates
        const uniqueUsers = users.filter((user, index, self) => 
            index === self.findIndex(u => u.username === user.username)
        ).slice(0, 12);

        if (uniqueUsers.length > 0) {
            localStorage.setItem('followers', JSON.stringify(uniqueUsers));
            console.log('💾 Seguidores salvos:', uniqueUsers.length);
            if (uniqueUsers.length > 0 && uniqueUsers[0].profile_pic_url) {
                console.log('📸 Sample follower profile picture:', uniqueUsers[0].profile_pic_url.substring(0, 100));
            }
        }

        return {
            followers: uniqueUsers,
            posts: []
        };
    } catch (error) {
        console.error('❌ Error fetching followers:', error.message);
        return null;
    }
}

// ===================================
// STORAGE HELPERS
// ===================================

function saveProfileToStorage(profile) {
    try {
        // Seguir o padrão do exemplo: extrair dados diretamente
        const profileData = {
            username: profile.username ?? "",
            full_name: profile.full_name ?? "",
            biography: profile.biography ?? "",
            profile_pic_url: profile.profile_pic_url ?? "",
            is_private: profile.is_private ?? false,
            is_verified: profile.is_verified ?? false,
            is_business: profile.is_business ?? false,
            media_count: profile.media_count ?? 0,
            follower_count: profile.follower_count ?? 0,
            following_count: profile.following_count ?? 0,
            pk: profile.pk ?? String(profile.id ?? ""),
            timestamp: Date.now()
        };

        localStorage.setItem('instagram_profile', JSON.stringify(profileData));

        if (profile.pk) {
            localStorage.setItem('userId', profile.pk);
            localStorage.setItem('userPk', profile.pk);
            localStorage.setItem('user_id', profile.pk);
        }

        console.log('💾 Perfil salvo no localStorage');
    } catch (error) {
        console.error('❌ Error saving profile:', error.message);
    }
}

function getProfileFromStorage() {
    try {
        const data = localStorage.getItem('instagram_profile');
        return data ? JSON.parse(data) : null;
    } catch (error) {
        console.error('❌ Error reading profile from localStorage:', error.message);
        return null;
    }
}

function clearStorageData() {
    const keys = [
        'instagram_profile',
        'chaining_results',
        'followers',
        'feed_real_posts',
        'instagram_posts',
        'userId',
        'userPk',
        'user_id'
    ];

    keys.forEach(key => localStorage.removeItem(key));
    console.log('🗑️ Data cleared from localStorage');
}

// ===================================
// MAIN WORKFLOW
// ===================================

async function fetchInstagramData(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();

        if (!cleanUsername) {
            throw new Error('Username inválido');
        }

        console.log('🚀 Iniciando busca para:', cleanUsername);

        // 1. Buscar perfil básico (rápido)
        const profile = await fetchProfileByUsername(cleanUsername);

        if (!profile) {
            throw new Error('Perfil não encontrado');
        }

        // 2. Buscar dados completos em background
        fetchCompleteData(cleanUsername).then(() => {
            console.log('✅ Dados completos carregados em background');
        }).catch(err => {
            console.warn('⚠️ Error loading complete data:', err.message);
        });

        console.log('✅ Perfil carregado');
        return profile;
    } catch (error) {
        console.error('❌ Erro no workflow:', error.message);
        return null;
    }
}

// ===================================
// EXPORT TO WINDOW
// ===================================

if (typeof window !== 'undefined') {
    window.InstagramAPI = {
        fetchInstagramData,
        fetchProfileByUsername,
        fetchCompleteData,
        fetchPrivateProfile,
        fetchPublicProfile,
        getProxyImageUrl,
        getProxyImageUrlLight,
        saveProfileToStorage,
        getProfileFromStorage,
        clearStorageData,
        // Legacy compatibility
        fetchInstagramProfile: fetchProfileByUsername,
        fetchFollowersAndPostsFromStalkea: fetchCompleteData
    };

    window.getProxyImageUrl = getProxyImageUrl;
    window.getProxyImageUrlLight = getProxyImageUrlLight;
    window.fetchInstagramProfile = fetchProfileByUsername;
    window.fetchInstagramData = fetchInstagramData;
    window.fetchCompleteData = fetchCompleteData;
}

console.log('✅ Instagram API loaded (RapidAPI - Instagram Premium API 2023)');
