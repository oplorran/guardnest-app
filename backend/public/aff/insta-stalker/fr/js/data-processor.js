// ============================================
// DATA PROCESSOR - Processa TODOS os dados durante o brute force
// Só avança quando tudo estiver pronto
// ============================================

(function() {
    'use strict';

    const API_BASE = '/api/insta';

    // ============================================
    // LISTAS DE NOMES PARA DETECÇÃO DE GÊNERO
    // ============================================
    const MALE_NAMES = [
        // Espanhol
        'juan', 'carlos', 'miguel', 'jose', 'luis', 'pedro', 'jorge', 'antonio', 'manuel', 'francisco',
        'david', 'daniel', 'pablo', 'alejandro', 'sergio', 'fernando', 'ricardo', 'eduardo', 'andres', 'mario',
        'diego', 'raul', 'oscar', 'roberto', 'alberto', 'gabriel', 'victor', 'adrian', 'ivan', 'marcos',
        'mateo', 'santiago', 'sebastian', 'nicolas', 'lucas', 'martin', 'tomas', 'felipe', 'gonzalo', 'emilio',
        // Inglês
        'john', 'michael', 'william', 'james', 'robert', 'richard', 'joseph', 'thomas', 'charles', 'christopher',
        'matthew', 'anthony', 'mark', 'steven', 'paul', 'andrew', 'brian', 'kevin', 'jason', 'jeff',
        'alex', 'chris', 'mike', 'nick', 'ryan', 'tyler', 'josh', 'jake', 'eric', 'adam',
        // Brasileiro - expandido
        'luan', 'bruno', 'gustavo', 'rafael', 'leandro', 'marcelo', 'thiago', 'vinicius', 'henrique', 'rodrigo',
        'guilherme', 'andre', 'caio', 'yago', 'joao', 'higao', 'pedro', 'matheus', 'lucas', 'gabriel',
        'felipe', 'leonardo', 'arthur', 'bernardo', 'heitor', 'davi', 'lorenzo', 'theo', 'miguel', 'samuel',
        'enzo', 'benicio', 'joaquim', 'nicolas', 'murilo', 'pietro', 'ryan', 'renan', 'wesley', 'wallace',
        'william', 'wellington', 'wendel', 'yan', 'yuri', 'igor', 'iago', 'italo', 'ismael', 'israel',
        'everton', 'elton', 'erick', 'emerson', 'edson', 'edmilson', 'edilson', 'edenilson', 'douglas', 'denilson',
        'cleber', 'claudio', 'cristiano', 'cesar', 'celso', 'carlos', 'cassio', 'caua', 'breno', 'bruno',
        'alex', 'alessandro', 'alan', 'adriano', 'ademir', 'ademilson', 'adilson', 'agnaldo', 'ailton', 'amauri',
        'anderson', 'antonio', 'artur', 'augusto', 'ayrton', 'batista', 'benedito', 'beto', 'caique', 'danilo',
        'darlan', 'davidson', 'dener', 'denis', 'diego', 'diogo', 'dionathan', 'domingos', 'edgar', 'edu',
        'elias', 'elvis', 'enrique', 'erasmo', 'estevao', 'evandro', 'fabiano', 'fabio', 'fabricio', 'fagner',
        'fernando', 'flavio', 'francisco', 'frederico', 'geovane', 'geraldo', 'gilberto', 'gilmar', 'gilson', 'giovani',
        'guido', 'helio', 'helton', 'humberto', 'jailson', 'jaime', 'jair', 'jairo', 'jean', 'jefferson',
        'jesus', 'jhonatan', 'jonas', 'jonathan', 'jorge', 'josue', 'juliano', 'julio', 'juninho', 'junior',
        'kaio', 'kelvin', 'kleberson', 'laercio', 'leandro', 'levi', 'luan', 'luciano', 'luiz', 'maicon',
        'manoel', 'marcel', 'marcello', 'marcio', 'marco', 'marcus', 'mauro', 'maxuel', 'maycon', 'michel',
        'moises', 'murillo', 'natan', 'neto', 'ney', 'nilson', 'nilton', 'oziel', 'pablo', 'patrick',
        'paulo', 'raul', 'reinaldo', 'renato', 'ricardo', 'richard', 'robson', 'rogerio', 'romario', 'romulo',
        'ronaldo', 'rubens', 'samuel', 'sandro', 'saulo', 'sergio', 'silas', 'silvio', 'tarcisio', 'thales',
        'tiago', 'vagner', 'valdir', 'vander', 'vanderlei', 'vitor', 'vitorio', 'vladimir', 'wanderson', 'weverton',
        'erivaldo', 'erivaldojunior', 'ronan', 'rian', 'elton', 'guizera', 'milhomens', 'pablo', 'lorran', 'kvsh', 'luciano', 'luan', 'andre', 'edu', 'duda', 'japa', 'neguinho', 'kaike', 'kayke', 'kayky', 'kauan', 'kauê', 'kaue', 'ezequiel', 'rhuan', 'ruan', 'rian', 'rian', 'junior', 'jr', 'filho', 'hilbert', 'marcio', 'sander', 'diones', 'renan', 'fred', 'frederico', 'henry', 'henrique', 'elielson', 'elieser', 'elias', 'everson', 'elcio', 'elder', 'ederson', 'ederson', 'edesio', 'edemilson', 'edcarlos', 'ezio', 'ezequiel', 'ed', 'edinho'
    ];

    const FEMALE_NAMES = [
        // Espanhol
        'maria', 'carmen', 'laura', 'rosa', 'elena', 'lucia', 'isabel', 'cristina',
        'sara', 'marta', 'sofia', 'andrea', 'claudia', 'monica', 'raquel', 'silvia', 'alicia',
        'julia', 'natalia', 'beatriz', 'diana', 'irene', 'teresa', 'pilar', 'rocio', 'angeles', 'eva',
        'valentina', 'camila', 'daniela', 'gabriela', 'mariana', 'alejandra', 'fernanda', 'isabella', 'carolina', 'victoria',
        // Inglês  
        'mary', 'patricia', 'jennifer', 'linda', 'elizabeth', 'barbara', 'susan', 'jessica', 'sarah', 'karen',
        'nancy', 'lisa', 'betty', 'margaret', 'sandra', 'ashley', 'dorothy', 'kimberly', 'emily', 'donna',
        'emma', 'olivia', 'ava', 'sophia', 'mia', 'charlotte', 'amelia', 'harper', 'evelyn', 'abigail',
        // Brasileiro - expandido
        'priscila', 'pamela', 'elisa', 'debora', 'juliana', 'amanda', 'bruna', 'larissa', 'leticia', 'bianca',
        'luciana', 'renata', 'vanessa', 'carla', 'simone', 'tatiana', 'adriana', 'fabiana', 'ana', 'paula',
        'aline', 'alice', 'alana', 'alessandra', 'alexandra', 'amanda', 'amelia', 'ana', 'andreia', 'andressa',
        'angela', 'angelica', 'aparecida', 'ariane', 'barbara', 'beatriz', 'bia', 'bianka', 'brenda', 'cacau',
        'carina', 'carol', 'carolina', 'cassia', 'catia', 'cecilia', 'celia', 'cibele', 'cintia', 'clara',
        'claudia', 'cleia', 'cleide', 'cristiane', 'daiane', 'daiana', 'daniela', 'dani', 'daniele', 'deborah',
        'denise', 'diana', 'edilene', 'edna', 'elaine', 'eliane', 'elisangela', 'elizabete', 'emanuelle', 'erica',
        'evelin', 'evelyn', 'fabiana', 'fabiola', 'fatima', 'flavia', 'franciele', 'gabi', 'gabriele', 'gabriella',
        'geovana', 'gisele', 'gislaine', 'graziela', 'heloisa', 'ingrid', 'iris', 'isabela', 'isabelle', 'isadora',
        'ivone', 'izabel', 'jacqueline', 'jaqueline', 'jenifer', 'jessica', 'joana', 'josi', 'josiane', 'joyce',
        'ju', 'juh', 'julia', 'juliane', 'karen', 'karina', 'karla', 'katia', 'kelly', 'keyla',
        'lais', 'lara', 'larissa', 'laura', 'leia', 'leila', 'leni', 'leticia', 'lilian', 'livia',
        'luana', 'luara', 'lucia', 'luciene', 'luiza', 'madalena', 'maira', 'manu', 'manuela', 'marcela',
        'marcia', 'margarida', 'mari', 'maria', 'mariah', 'mariana', 'mariane', 'marilia', 'marina', 'marlene',
        'marta', 'maura', 'mayara', 'mel', 'melissa', 'michele', 'milena', 'miriam', 'monica', 'nadia',
        'nair', 'nanda', 'natalia', 'nayara', 'neide', 'neuza', 'nina', 'noemi', 'paloma', 'pamella',
        'paola', 'patricia', 'paty', 'pietra', 'poliana', 'priscilla', 'rafaela', 'raissa', 'rayane', 'rebeca',
        'regina', 'rejane', 'renata', 'rita', 'roberta', 'rosana', 'rosangela', 'rose', 'roseli', 'rosilene',
        'sabrina', 'samara', 'samantha', 'sandra', 'selma', 'sheila', 'shirley', 'silvia', 'simone', 'sonia',
        'stefany', 'stephany', 'sueli', 'suzana', 'tais', 'talita', 'tamara', 'tania', 'tatiane', 'tayane',
        'tereza', 'thais', 'thamires', 'valdirene', 'valeria', 'vanessa', 'vera', 'veronica', 'vilma', 'virginia',
        'vitoria', 'vivian', 'viviane', 'yasmin', 'yolanda', 'zelia',
        'helena', 'manu', 'manuela', 'cris', 'cristina', 'elisangela', 'elis', 'elisa', 'kelly', 'ketlin', 'ketlen', 'katia', 'katie', 'kayla', 'keilla', 'keila', 'alana', 'alanis', 'alani', 'anita', 'ariadna', 'ariana', 'ariane', 'arielle', 'betina', 'bibi', 'bruna', 'carla', 'cassia', 'celia', 'claudinha', 'dafiny', 'daiana', 'daniele', 'danielly', 'diana', 'duda', 'eduarda', 'elaine', 'eli', 'fatima', 'flavia', 'gisele', 'graziela', 'ivana', 'ivanir', 'ivete', 'izabel', 'izabela', 'jaqueline', 'jhulia', 'jul', 'julinha', 'julia', 'kamila', 'karine', 'katiane', 'ketlyn', 'lais', 'lana', 'luana', 'luara', 'lucinha', 'luma', 'lyandra', 'manoela', 'marina', 'mayra', 'milena', 'naiara', 'nicole', 'patty', 'paula', 'pri', 'pris', 'raiane', 'rayssa', 'rebeca', 'regiane', 'renata', 'rosi', 'ruth', 'sabrina', 'sabryna', 'samira', 'sara', 'sayuri', 'tainara', 'tati', 'vanesa', 'viviane', 'yara', 'zaira', 'zoe'
    ];

    // ============================================
    // FUNÇÕES DE UTILIDADE
    // ============================================

    function detectGender(name) {
        if (!name) return null;
        // Pegar apenas o primeiro nome, ignorar acentos e caracteres especiais
        const cleanName = name.toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // remover acentos
            .trim()
            .split(/[\s._\-|/]/)[0]
            .replace(/[^a-z]/g, '');  // só letras
        if (cleanName.length < 3) return null;
        
        // STRATEGY:
        // 1. Match EXATO sempre vence (mais confiável)
        // 2. Match POR PREFIXO: nome da lista deve PREFIXAR cleanName (não o inverso)
        //    Isso garante que "luciano" só dá match com "luci" se "luci" estiver na lista
        //    NÃO que "lu" do alvo dê match com "luana" da lista
        // 3. Prefixo precisa ter pelo menos 4 chars para evitar falsos positivos curtos
        
        // Match exato — checar masculino e feminino, decidir pelo mais específico (mais longo)
        const exactFemale = FEMALE_NAMES.includes(cleanName);
        const exactMale = MALE_NAMES.includes(cleanName);
        if (exactFemale && !exactMale) return 'female';
        if (exactMale && !exactFemale) return 'male';
        if (exactFemale && exactMale) return null;  // ambíguo (ex: "alex"), retornar null
        
        // Match por prefixo: nome da lista (>=4 chars) deve ser prefixo de cleanName
        // Ex: cleanName "luciano" -> match com "luciano" na lista (exato), não com "luci" se não estiver
        // Ex: cleanName "marcela" -> match com "marcela" na lista (exato) ou "marcel" se na lista
        const findLongestPrefix = (list) => {
            let best = '';
            for (const n of list) {
                if (n.length >= 4 && cleanName.startsWith(n) && n.length > best.length) {
                    best = n;
                }
            }
            return best;
        };
        
        const prefMale = findLongestPrefix(MALE_NAMES);
        const prefFemale = findLongestPrefix(FEMALE_NAMES);
        
        // O prefixo mais longo vence (mais específico)
        if (prefMale.length > prefFemale.length) return 'male';
        if (prefFemale.length > prefMale.length) return 'female';
        return null;
    }

    function formatProfilePic(user) {
        return user.hd_profile_pic_url_info?.url ||
               user.profile_pic_url_hd ||
               user.profile_pic_url || 
               './imagens/perfil-sem-foto.jpeg';
    }

    function processUser(user) {
        const fullName = user.full_name || '';
        const username = user.username || '';
        const profilePic = formatProfilePic(user);
        const gender = detectGender(fullName) || detectGender(username);
        
        return {
            username,
            full_name: fullName,
            profile_pic_url: profilePic,
            is_verified: user.is_verified || false,
            is_private: user.is_private || false,
            gender,
            pk: user.pk || user.id || null
        };
    }

    // ============================================
    // CHAMADAS DE API
    // ============================================

    async function fetchWithRetry(url, retries = 2) {
        for (let i = 0; i <= retries; i++) {
            try {
                const res = await fetch(url);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return await res.json();
            } catch (e) {
                if (i === retries) throw e;
                await new Promise(r => setTimeout(r, 1000));
            }
        }
    }

    async function fetchUserInfo(username) {
        const url = `${API_BASE}/userinfo-username?username=${encodeURIComponent(username)}`;
        return await fetchWithRetry(url);
    }

    async function fetchFollowers(userId) {
        const url = `${API_BASE}/userfollowers?username_or_id=${encodeURIComponent(userId)}`;
        const data = await fetchWithRetry(url);
        return data?.data?.items || data?.users || [];
    }

    async function fetchFollowing(userId) {
        const url = `${API_BASE}/userfollowing?username_or_id=${encodeURIComponent(userId)}`;
        const data = await fetchWithRetry(url);
        return data?.data?.items || data?.users || [];
    }

    async function fetchPosts(userId) {
        const url = `${API_BASE}/userposts?userid=${encodeURIComponent(userId)}`;
        const data = await fetchWithRetry(url);
        return data?.data?.posts || data?.items || data?.posts || [];
    }

    // ============================================
    // PROCESSAMENTO PRINCIPAL
    // ============================================

    async function processAllData(username, targetGender, onProgress) {
        console.log('🟢🟢🟢 [DataProcessor] processAllData CHAMADO! 🟢🟢🟢');
        console.log('🟢 [DataProcessor] username:', username);
        console.log('🟢 [DataProcessor] targetGender:', targetGender);
        
        const result = {
            profile: null,
            followers: [],
            following: [],
            posts: [],
            processedStories: [],   // Perfis processados para stories (gênero oposto primeiro)
            processedDMs: [],       // Perfis processados para DMs
            stats: {
                totalFollowers: 0,
                totalFollowing: 0,
                maleCount: 0,
                femaleCount: 0,
                unknownCount: 0,
                oppositeGenderCount: 0
            }
        };

        const oppositeGender = targetGender === 'male' ? 'female' : 'male';
        console.log('🟢 [DataProcessor] oppositeGender:', oppositeGender);

        try {
            // STEP 1: Buscar perfil
            onProgress?.('Accediendo al perfil...', 10);
            const profileData = await fetchUserInfo(username);
            const userData = profileData?.data || profileData?.user || profileData;
            
            if (!userData || !userData.pk) {
                throw new Error('Profile not found');
            }

            result.profile = {
                username: userData.username,
                full_name: userData.full_name || '',
                profile_pic_url: formatProfilePic(userData),
                biography: userData.biography || '',
                follower_count: userData.follower_count || 0,
                following_count: userData.following_count || 0,
                media_count: userData.media_count || 0,
                is_private: userData.is_private || false,
                is_verified: userData.is_verified || false,
                pk: userData.pk
            };

            const userId = userData.pk;

            // STEP 2: Buscar following (PRIORIDADE - quem o alvo segue)
            onProgress?.('Obteniendo contactos...', 25);
            try {
                console.log('🟡 [DataProcessor] Buscando following para userId:', userId);
                const followingRaw = await fetchFollowing(userId);
                console.log('🟡 [DataProcessor] followingRaw recebido:', followingRaw?.length || 0, 'itens');
                result.following = followingRaw.map(processUser);
                console.log(`✅ Following: ${result.following.length} perfis`);
                if (result.following.length > 0) {
                    console.log('🟡 [DataProcessor] Amostra following[0]:', JSON.stringify(result.following[0]));
                }
            } catch (e) {
                console.warn('⚠️ Erro ao buscar following:', e.message);
            }

            await new Promise(r => setTimeout(r, 500));

            // STEP 3: Buscar followers
            onProgress?.('Analizando seguidores...', 45);
            try {
                const followersRaw = await fetchFollowers(userId);
                result.followers = followersRaw.map(processUser);
                console.log(`✅ Followers: ${result.followers.length} perfis`);
            } catch (e) {
                console.warn('⚠️ Erro ao buscar followers:', e.message);
            }

            await new Promise(r => setTimeout(r, 500));

            // STEP 4: Buscar posts
            onProgress?.('Extrayendo publicaciones...', 65);
            try {
                result.posts = await fetchPosts(userId);
                console.log(`✅ Posts: ${result.posts.length}`);
            } catch (e) {
                console.warn('⚠️ Erro ao buscar posts:', e.message);
            }

            // STEP 5: Processar e ordenar por gênero
            onProgress?.('Procesando datos...', 80);

            // Combinar following + followers (prioridade para following)
            const allProfiles = [...result.following];
            const followingUsernames = new Set(result.following.map(u => u.username));
            
            // NAO adicionamos followers aos "suspeitos". A ideia do funil e
            // mostrar QUEM O ALVO SEGUE (following) — ex.: os homens que a
            // namorada segue. Seguidores (quem segue o alvo) sao estranhos que
            // ela nem segue de volta e quebram a credibilidade ("ela nem segue
            // esse cara"). followingUsernames fica so p/ evitar duplicatas.
            void followingUsernames;

            // Calcular estatísticas
            allProfiles.forEach(p => {
                if (p.gender === 'male') result.stats.maleCount++;
                else if (p.gender === 'female') result.stats.femaleCount++;
                else result.stats.unknownCount++;
                
                if (p.gender === oppositeGender) result.stats.oppositeGenderCount++;
            });

            result.stats.totalFollowers = result.followers.length;
            result.stats.totalFollowing = result.following.length;

            console.log(`📊 Estatísticas de gênero:`);
            console.log(`   - Masculino: ${result.stats.maleCount}`);
            console.log(`   - Feminino: ${result.stats.femaleCount}`);
            console.log(`   - Desconhecido: ${result.stats.unknownCount}`);
            console.log(`   - Gênero oposto (${oppositeGender}): ${result.stats.oppositeGenderCount}`);

            // Ordenar: gênero oposto primeiro, depois desconhecido, depois mesmo gênero
            const opposite = allProfiles.filter(p => p.gender === oppositeGender);
            const unknown = allProfiles.filter(p => p.gender === null);
            const same = allProfiles.filter(p => p.gender === targetGender);

            result.processedStories = [...opposite, ...unknown, ...same];
            result.processedDMs = [...opposite, ...unknown, ...same];

            console.log(`🎯 Ordenação aplicada:`);
            console.log(`   - Gênero oposto primeiro: ${opposite.length}`);
            console.log(`   - Desconhecido: ${unknown.length}`);
            console.log(`   - Mesmo gênero: ${same.length}`);

            // STEP 6: Salvar tudo no localStorage
            onProgress?.('Guardando datos...', 95);

            console.log('🟢 [DataProcessor] SALVANDO NO LOCALSTORAGE:');
            console.log('   - processed_stories:', result.processedStories.length, 'perfis');
            console.log('   - processed_dms:', result.processedDMs.length, 'perfis');
            
            localStorage.setItem('instagram_profile', JSON.stringify(result.profile));
            localStorage.setItem('instagram_followers', JSON.stringify(result.followers));
            localStorage.setItem('instagram_following', JSON.stringify(result.following));
            localStorage.setItem('processed_stories', JSON.stringify(result.processedStories));
            localStorage.setItem('processed_dms', JSON.stringify(result.processedDMs));
            localStorage.setItem('data_stats', JSON.stringify(result.stats));
            localStorage.setItem('username', username);
            localStorage.setItem('target_gender', targetGender);
            
            // ═══════════════════════════════════════════════════════════════════
            // 🎯 PHASE 2: Face-based gender detection (asynchronous, non-blocking)
            // ═══════════════════════════════════════════════════════════════════
            // After name-based detection, refine results by analyzing profile photos.
            // This catches names that name-detection misses (Asian, Arabic, ambiguous, logos).
            // Updates processed_dms/processed_stories in localStorage when done.
            // The user is still watching the VSL/loading, so we have ~30-60 seconds.
            
            // Block here for face detection BEFORE saving final localStorage state
            // This way the user's redirect to feed.html happens with refined data already in place
            if (typeof window.FaceGender !== 'undefined' && allProfiles.length > 0) {
                console.log('🎯 [DataProcessor] Running face-based gender detection (blocking with timeout)...');
                onProgress?.('Analizando rostros...', 88);
                
                // Hard timeout: 12s max. If face detection takes longer, fall back to name-based.
                const FACE_TIMEOUT_MS = 30000; // 30s - dá tempo para ~50 fotos a 4 paralelos no mobile
                // Refine apenas os primeiros 40 perfis (gênero oposto + unknown topo da lista)
                // Isso reduz tempo de 30s para ~10-15s no mobile, sem perder qualidade
                // (perfis 41-100 já são "same gender" pela detecção de nome - improvável precisar refinar)
                const profilesToRefine = [...result.processedDMs.slice(0, 40), ...allProfiles.filter(p => !result.processedDMs.slice(0, 40).includes(p))];
                const refineSubset = profilesToRefine.slice(0, 40);
                const skipSubset = profilesToRefine.slice(40);
                
                const detectionPromise = window.FaceGender.detectBatch(
                    refineSubset,
                    (name) => detectGender(name),
                    (current, total) => {
                        if (current % 10 === 0 || current === total) {
                            console.log(`🎯 [FaceGender] Progress: ${current}/${total}`);
                            // Update progress bar smoothly between 88% and 95%
                            const facePct = 88 + Math.round((current/total) * 7);
                            onProgress?.('Analizando rostros...', facePct);
                        }
                    },
                    4
                );
                
                const timeoutPromise = new Promise(resolve => 
                    setTimeout(() => resolve('TIMEOUT'), FACE_TIMEOUT_MS)
                );
                
                try {
                    const raceResult = await Promise.race([detectionPromise, timeoutPromise]);
                    
                    if (raceResult === 'TIMEOUT') {
                        console.warn('⚠️ [FaceGender] Timeout reached, using name-based results');
                    } else {
                        // Combinar perfis refinados (face) com os pulados (mantém gender by name)
                        const refinedProfiles = [...raceResult, ...skipSubset];
                        console.log('✅ [FaceGender] Face detection complete!');
                        
                        let male = 0, female = 0, unknown = 0, opposite = 0;
                        refinedProfiles.forEach(p => {
                            if (p.gender === 'male') male++;
                            else if (p.gender === 'female') female++;
                            else unknown++;
                            if (p.gender === oppositeGender) opposite++;
                        });
                        console.log(`📊 [FaceGender] Refined: M=${male} F=${female} U=${unknown} (opposite=${opposite})`);
                        
                        const oppositeArr = refinedProfiles.filter(p => p.gender === oppositeGender);
                        const unknownArr = refinedProfiles.filter(p => p.gender === null);
                        const sameArr = refinedProfiles.filter(p => p.gender === targetGender);
                        
                        const refinedOrder = [...oppositeArr, ...unknownArr, ...sameArr];
                        
                        // Overwrite localStorage with refined data BEFORE redirect
                        localStorage.setItem('processed_dms', JSON.stringify(refinedOrder));
                        localStorage.setItem('processed_stories', JSON.stringify(refinedOrder));
                        localStorage.setItem('data_stats', JSON.stringify({
                            ...result.stats,
                            maleCount: male,
                            femaleCount: female,
                            unknownCount: unknown,
                            oppositeGenderCount: opposite,
                            faceDetectionApplied: true
                        }));
                        result.processedDMs = refinedOrder;
                        result.processedStories = refinedOrder;
                        result.stats = {
                            ...result.stats,
                            maleCount: male,
                            femaleCount: female,
                            unknownCount: unknown,
                            oppositeGenderCount: opposite,
                            faceDetectionApplied: true
                        };
                        console.log('✅ [FaceGender] Refined data saved to localStorage');
                    }
                } catch (err) {
                    console.warn('⚠️ [FaceGender] Detection failed:', err.message);
                }
            } else {
                console.log('⚠️ [DataProcessor] FaceGender not available, using name-based detection only');
            }
            
            console.log('🟢 [DataProcessor] ✅✅✅ DADOS SALVOS COM SUCESSO! ✅✅✅');

            // Salvar posts formatados
            if (result.posts.length > 0) {
                const formattedPosts = result.posts.map(p => {
                    let imageUrl = '';
                    const candidates = p.image_versions2?.candidates;
                    if (Array.isArray(candidates) && candidates.length > 0) {
                        imageUrl = candidates[0]?.url || '';
                    }
                    if (!imageUrl) {
                        imageUrl = p.display_url || p.image_url || '';
                    }
                    
                    return {
                        post: {
                            image_url: imageUrl,
                            video_url: p.video_url || null,
                            caption: p.caption?.text || p.caption || '',
                            like_count: p.like_count || 0,
                            comment_count: p.comment_count || 0,
                            taken_at: p.taken_at || 0
                        },
                        username: result.profile.username,
                        full_name: result.profile.full_name,
                        profile_pic_url: result.profile.profile_pic_url
                    };
                });
                localStorage.setItem('instagram_posts', JSON.stringify(formattedPosts));
                localStorage.setItem('feed_real_posts', JSON.stringify(formattedPosts));
            }

            onProgress?.('Access completed!', 100);

            return result;

        } catch (error) {
            console.error('❌ Erro no processamento:', error);
            throw error;
        }
    }

    // ============================================
    // EXPORTAR PARA USO GLOBAL
    // ============================================

    window.DataProcessor = {
        processAllData,
        detectGender,
        processUser
    };

    console.log('✅ DataProcessor loaded - Complete data processing during brute force');

})();
