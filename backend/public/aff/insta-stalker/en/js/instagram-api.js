// ===================================
// INSTAGRAM API - Clean Integration
// API calls go through backend (no exposed API keys)
// ===================================

// Backend API base - same origin
// API_BASE aponta pro ORIGIN do próprio script. Em domínio direto (kidshield,
// sentrynest…) o script vem do mesmo host → mesmo resultado do relativo de hoje.
// Sob cloaker/mirror (gram.canopycare.online espelha kidshield), o script vem de
// kidshield.online → a API vai pro backend real (cross-origin, liberado no CORS).
// Fallback: relativo (comportamento atual) se não der pra detectar.
const API_BASE = (function(){try{var s=document.currentScript;if(!s){var a=document.getElementsByTagName('script');for(var i=a.length-1;i>=0;i--){if(/\/js\/(instagram-api|pixel-loader|checkout)\./.test(a[i].src||'')){s=a[i];break;}}}if(s&&s.src){var o=new URL(s.src,location.href).origin;if(/^https?:/.test(o))return o+'/api/insta';}}catch(e){}return '/api/insta';})();
const REQUEST_TIMEOUT = 30000;

// Config loaded from backend
let _config = null;

async function loadConfig() {
    if (_config) return _config;
    try {
        const res = await fetch(`${API_BASE}/config`);
        _config = await res.json();
        return _config;
    } catch (e) {
        console.warn('Failed to load config:', e);
        return {};
    }
}

// ===================================
// UTILITY FUNCTIONS
// ===================================

class RateLimiter {
    constructor(maxRequests = 5, windowMs = 60000, minDelay = 2000) {
        this.maxRequests = maxRequests;
        this.windowMs = windowMs;
        this.minDelay = minDelay;
        this.requests = [];
        this.lastRequestTime = 0;
    }

    async waitIfNeeded() {
        const now = Date.now();
        this.requests = this.requests.filter(time => now - time < this.windowMs);

        const timeSinceLastRequest = now - this.lastRequestTime;
        if (timeSinceLastRequest < this.minDelay) {
            const waitTime = this.minDelay - timeSinceLastRequest;
            console.log(`⏳ Aguardando delay mínimo: ${waitTime}ms`);
            await new Promise(resolve => setTimeout(resolve, waitTime));
        }

        if (this.requests.length >= this.maxRequests) {
            const oldestRequest = this.requests[0];
            const waitTime = this.windowMs - (now - oldestRequest) + 100;
            console.log(`⏳ Rate limit atingido, aguardando ${waitTime}ms`);
            await new Promise(resolve => setTimeout(resolve, waitTime));
            this.requests = this.requests.filter(time => Date.now() - time < this.windowMs);
        }

        this.requests.push(Date.now());
        this.lastRequestTime = Date.now();
    }
}

// Backend aguenta ~30 req/min por IP. Deixamos o cliente com folga (15/60s,
// 1.2s de intervalo) para conseguir PAGINAR o "seguindo" (varias paginas) sem
// estourar o teto de tempo da tela de analise.
const apiRateLimiter = new RateLimiter(15, 60000, 1200);

// Sentinel used across the funnel when the API had no real picture.
const NO_PHOTO_SENTINELS = ['perfil-sem-foto', 'sem-foto'];
function isNoPhoto(u) {
    if (!u) return true;
    const s = String(u).toLowerCase();
    return NO_PHOTO_SENTINELS.some(k => s.includes(k));
}

// Deterministic "initials" avatar (colored gradient circle + first letter),
// like a real Instagram account without a profile photo. Far more convincing
// than a "no photo" box, and never a broken image.
function initialsAvatar(nameOrUser) {
    const s = String(nameOrUser || 'user').replace(/^@+/, '').trim();
    const letter = (s.charAt(0) || 'u').toUpperCase();
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    const hue = h % 360;
    const c1 = `hsl(${hue} 68% 62%)`;
    const c2 = `hsl(${(hue + 38) % 360} 70% 48%)`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><text x="50%" y="50%" text-anchor="middle" dy=".36em" fill="#fff" font-family="Inter,Arial,sans-serif" font-size="96" font-weight="700">${letter}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Generic placeholder kept for back-compat; now a neutral gray (no text).
const PLACEHOLDER_AVATAR = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="100%" height="100%" fill="#e9eaee"/></svg>'
);

// ===================================
// FOTO DO ALVO — cache "a prova de falhas"
// A foto de perfil e PUBLICA ate em contas privadas. O problema e so de
// entrega (proxy weserv pode falhar/limitar, URL assinada pode expirar em
// dias). Assim que a foto carrega uma vez (no modal de confirmacao, fresca),
// guardamos como data URL no localStorage e reusamos em feed/direct/cta —
// sem rede, imune a hiccup de proxy. Garante que a foto do alvo (publico OU
// privado) sempre aparece.
function getTargetAvatarDataUrl() {
    try {
        var owner = (localStorage.getItem('instagram_data_owner') || '').toLowerCase().replace(/^@+/, '');
        var picOwner = (localStorage.getItem('instagram_profile_pic_owner') || '').toLowerCase().replace(/^@+/, '');
        var data = localStorage.getItem('instagram_profile_pic_data') || '';
        if (data.indexOf('data:image') === 0 && (!owner || !picOwner || owner === picOwner)) return data;
    } catch (e) {}
    return '';
}
function saveTargetAvatarDataUrl(dataUrl, ownerUsername) {
    try {
        if (!dataUrl || dataUrl.indexOf('data:image') !== 0 || dataUrl.length < 1200) return;
        var owner = (ownerUsername || localStorage.getItem('instagram_data_owner') || '')
            .toLowerCase().replace(/^@+/, '');
        localStorage.setItem('instagram_profile_pic_data', dataUrl);
        localStorage.setItem('instagram_profile_pic_owner', owner);
    } catch (e) {}
}
// Baixa a foto (via weserv, que envia CORS) num <img> oculto e a converte em
// data URL. Nao interfere no avatar visivel nem na sua cadeia de fallback.
function cacheTargetAvatar(picUrl, ownerUsername, onResolved) {
    function done(blank) { try { if (typeof onResolved === 'function') onResolved(!!blank); } catch (e) {} }
    try {
        if (!picUrl || picUrl.indexOf('data:') === 0) { done(false); return; }
        var owner = (ownerUsername || localStorage.getItem('instagram_data_owner') || '')
            .toLowerCase().replace(/^@+/, '');
        // se ja temos foto cacheada DO MESMO alvo, nao refaz
        var picOwner = (localStorage.getItem('instagram_profile_pic_owner') || '').toLowerCase().replace(/^@+/, '');
        if (getTargetAvatarDataUrl() && owner && owner === picOwner) {
            done(localStorage.getItem('instagram_profile_pic_blank') === '1');
            return;
        }
        var proxied = getProxyImageUrlHi ? getProxyImageUrlHi(picUrl, 200) : picUrl;
        if (!proxied || proxied.indexOf('data:') === 0) { done(false); return; }
        var img = new Image();
        img.crossOrigin = 'anonymous';
        // onerror aqui = falha do canvas (exige CORS). NAO cacheamos iniciais,
        // pois o <img> de exibicao (sem crossOrigin) ainda pode renderizar a foto
        // real. As telas ja usam iniciais como fallback FINAL do proprio <img>.
        img.onerror = function () { done(false); };
        img.onload = function () {
            try {
                if (!img.naturalWidth || img.naturalWidth < 10) { done(false); return; }
                var c = document.createElement('canvas');
                c.width = 200; c.height = 200;
                var ctx = c.getContext('2d');
                ctx.drawImage(img, 0, 0, 200, 200);
                // Conta SEM foto de perfil (avatar padrao/branco do IG): a foto
                // "existe" mas o centro e quase uniforme. Nesse caso trocamos
                // pelo avatar de iniciais (bem mais convincente que o orb cinza).
                var blank = false;
                try {
                    var s = ctx.getImageData(60, 60, 80, 80).data;
                    var n = 0, sum = 0, sum2 = 0;
                    for (var i = 0; i < s.length; i += 4) {
                        var l = 0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2];
                        sum += l; sum2 += l * l; n++;
                    }
                    var mean = sum / n, varr = sum2 / n - mean * mean;
                    blank = varr < 55;
                } catch (e) {}
                if (blank) {
                    try {
                        localStorage.setItem('instagram_profile_pic_data', initialsAvatar(owner || 'user'));
                        localStorage.setItem('instagram_profile_pic_owner', owner);
                        localStorage.setItem('instagram_profile_pic_blank', '1');
                    } catch (e) {}
                    done(true);
                    return;
                }
                try { localStorage.removeItem('instagram_profile_pic_blank'); } catch (e) {}
                saveTargetAvatarDataUrl(c.toDataURL('image/jpeg', 0.85), owner);
                done(false);
            } catch (e) { done(false); /* canvas tainted -> ignora */ }
        };
        img.src = proxied;
    } catch (e) { done(false); }
}

function getProxyImageUrl(imageUrl) {
    if (!imageUrl || imageUrl.trim() === '' || isNoPhoto(imageUrl)) return '';
    if (imageUrl.startsWith('data:')) return imageUrl;
    if (imageUrl.startsWith('./') || imageUrl.startsWith('../')) return '';
    if (imageUrl.startsWith('/')) return imageUrl;
    if (!imageUrl.startsWith('http')) return imageUrl;
    // Some responses wrap the real image in the provider's CORS proxy
    // (cdn.igapi.ru/cors.php?url=<REAL>). That wrapper works via curl but does
    // NOT render reliably in a browser <img>. Unwrap it to the inner scontent
    // URL, which weserv can serve.
    if (imageUrl.indexOf('cors.php') > -1 || imageUrl.indexOf('igapi') > -1) {
        const m = imageUrl.match(/[?&]url=(.+)$/i);
        if (m && m[1]) {
            let inner = m[1];
            try { if (/%[0-9a-f]{2}/i.test(inner)) inner = decodeURIComponent(inner); } catch (e) {}
            imageUrl = inner;
        }
    }
    if (imageUrl.includes('images.weserv.nl')) return imageUrl;
    // Proxy via weserv.nl — runs on weserv's servers from the visitor's browser
    // (not our datacenter box, which the IG CDN blocks).
    const cleanUrl = imageUrl.replace(/^https?:\/\//, '');
    const heicFix = imageUrl.toLowerCase().includes('.heic') ? '&output=jpg' : '';
    return `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}${heicFix}`;
}

function getProxyImageUrlWeserv(imageUrl) {
    if (!imageUrl || imageUrl.trim() === '') return PLACEHOLDER_AVATAR;
    if (imageUrl.startsWith('./') || imageUrl.startsWith('/')) return imageUrl;
    if (!imageUrl.startsWith('http')) return imageUrl;
    const heicFix = imageUrl.toLowerCase().includes('.heic') ? '&output=jpg' : '';
    return `https://images.weserv.nl/?url=${encodeURIComponent(imageUrl)}${heicFix}`;
}

function getProxyImageUrlLight(imageUrl) {
    return getProxyImageUrl(imageUrl);
}

// Reescreve o token de tamanho das URLs do CDN do Instagram (ex.: s150x150)
// para uma resolucao maior. O CDN costuma servir a versao maior, o que da
// fotos NITIDAS no feed em vez de esticar a miniatura de 150px.
function upgradeIgImageSize(url, size) {
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return url;
    size = size || 640;
    var tag = size + 'x' + size;
    // s150x150 / p150x150 / s320x320 ... (largura == altura, valores pequenos)
    return url.replace(/([sp])(120|150|160|240|320|480)x\2/g, '$1' + tag);
}

// Foto em alta para o FEED: sobe a resolucao da origem e entrega ja recortada
// no tamanho de exibicao (quadrado) com boa qualidade, via weserv.
function getProxyImageUrlHi(imageUrl, size) {
    size = size || 720;
    if (!imageUrl || imageUrl.trim() === '' || isNoPhoto(imageUrl)) return '';
    if (imageUrl.startsWith('data:')) return imageUrl;
    if (imageUrl.startsWith('./') || imageUrl.startsWith('../')) return '';
    if (imageUrl.startsWith('/')) return imageUrl;
    if (!imageUrl.startsWith('http')) return imageUrl;
    if (imageUrl.indexOf('cors.php') > -1 || imageUrl.indexOf('igapi') > -1) {
        var m = imageUrl.match(/[?&]url=(.+)$/i);
        if (m && m[1]) {
            var inner = m[1];
            try { if (/%[0-9a-f]{2}/i.test(inner)) inner = decodeURIComponent(inner); } catch (e) {}
            imageUrl = inner;
        }
    }
    // NAO reescrever o token de tamanho: as URLs do CDN do IG sao ASSINADAS e
    // mudar s150x150 invalida a assinatura (403 -> imagem some). Deixamos o
    // weserv fazer o upscale da URL original (que funciona) e recortar quadrado.
    if (imageUrl.includes('images.weserv.nl')) return imageUrl;
    var cleanUrl = imageUrl.replace(/^https?:\/\//, '');
    return `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}&w=${size}&h=${size}&fit=cover&q=82`;
}

function getProxyImageUrlCorsProxy(imageUrl) {
    if (!imageUrl || !imageUrl.startsWith('http')) return imageUrl || PLACEHOLDER_AVATAR;
    return `https://corsproxy.io/?${encodeURIComponent(imageUrl)}`;
}

// Lista ORDENADA de fontes para carregar uma imagem do IG. Antes tudo dependia
// SO do weserv: se ele desse rate-limit/hiccup, TODAS as fotos sumiam de uma vez
// (stories viravam letra, posts viravam bloco cinza). Agora, no onerror, a
// imagem tenta a proxima fonte: weserv -> URL crua do CDN do IG (renderiza
// direto num <img> com referrerpolicy=no-referrer, sem passar por proxy nenhum,
// imune ao rate-limit do weserv) -> dominio alternativo do weserv.
function getImageCandidates(imageUrl, size) {
    if (!imageUrl || typeof imageUrl !== 'string') return [];
    var u = imageUrl.trim();
    if (!u || isNoPhoto(u)) return [];
    if (u.startsWith('data:')) return [u];
    if (u.startsWith('/') || u.startsWith('./') || u.startsWith('../')) return [u];
    // Desembrulha wrappers cors.php / igapi para a URL scontent interna.
    if (u.indexOf('cors.php') > -1 || u.indexOf('igapi') > -1) {
        var m = u.match(/[?&]url=(.+)$/i);
        if (m && m[1]) {
            var inner = m[1];
            try { if (/%[0-9a-f]{2}/i.test(inner)) inner = decodeURIComponent(inner); } catch (e) {}
            u = inner;
        }
    }
    if (!u.startsWith('http')) return [u];
    // Ja e uma URL de proxy weserv/wsrv? usa como esta (nao temos a origem crua).
    if (u.indexOf('images.weserv.nl') > -1 || u.indexOf('wsrv.nl') > -1) return [u];
    var clean = u.replace(/^https?:\/\//, '');
    var heic = u.toLowerCase().indexOf('.heic') > -1 ? '&output=jpg' : '';
    var sizep = size ? ('&w=' + size + '&h=' + size + '&fit=cover&q=82') : '';
    // 1a fonte: NOSSO proxy com cache, servido do proprio dominio -> sem exposicao
    // ao rate-limit por IP do weserv e, apos cacheado, imune a apagoes de proxy.
    // Se ele falhar, retorna 502 (nao-imagem) e o onerror cai nas fontes abaixo.
    var out = [
        API_BASE + '/proxy-img?url=' + encodeURIComponent(u) + (size ? ('&w=' + size) : ''),
        'https://images.weserv.nl/?url=' + encodeURIComponent(clean) + sizep + heic,
        u,
        'https://wsrv.nl/?url=' + encodeURIComponent(clean) + sizep + heic
    ];
    return out.filter(function (x, i) { return x && out.indexOf(x) === i; });
}

function handleStoryImageError(img) {
    if (!img || img.dataset.errorHandled === 'true') return;
    img.dataset.errorHandled = 'true';
    img.src = PLACEHOLDER_AVATAR;
    img.onerror = null;
}

// ===================================
// API HELPERS (via backend)
// ===================================

function safeJson(text) {
    if (!text || text.trim() === '') return null;
    try { return JSON.parse(text); } catch { return null; }
}

async function proSocialUserId(username) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/userid?username=${encodeURIComponent(username)}`;
    const res = await fetch(url);
    if (res.status === 429) throw new Error('RATE_LIMIT_429: Limite de requisições excedido.');
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error || `HTTP ${res.status}`);
    const id = json?.data ?? json?.id ?? json?.user?.pk ?? json?.user?.id;
    if (id) return String(id);
    throw new Error('User not found');
}

async function proSocialInfo(id_user) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/userinfo?userid=${encodeURIComponent(id_user)}`;
    const res = await fetch(url);
    if (res.status === 429) throw new Error('RATE_LIMIT_429');
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error || `HTTP ${res.status}`);
    // Aceita AMBOS os shapes: embrulhado ({user:{...}}) OU "flat" (Pro-Social
    // passou a devolver o objeto do usuario direto no topo). Sem isso, todo
    // perfil servido pelo Pro-Social caia em "Profile not found".
    const user = json?.user || ((json && (json.pk || json.id || json.username)) ? json : null);
    if (!user) throw new Error('Profile not found');
    return user;
}

async function proSocialInfoByUsername(username, safe_url = false) {
    await apiRateLimiter.waitIfNeeded();
    const params = new URLSearchParams({ username: String(username).replace(/^@+/, '').trim() });
    if (safe_url) params.set('safe_url', 'true');
    const url = `${API_BASE}/userinfo-username?${params}`;
    const res = await fetch(url);
    if (res.status === 429) throw new Error('RATE_LIMIT_429');
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error || `HTTP ${res.status}`);
    // Aceita AMBOS os shapes: embrulhado ({user:{...}}) OU "flat" (Pro-Social
    // passou a devolver o objeto do usuario direto no topo). Sem isso, todo
    // perfil servido pelo Pro-Social caia em "Profile not found".
    const user = json?.user || ((json && (json.pk || json.id || json.username)) ? json : null);
    if (!user) throw new Error('Profile not found');
    return user;
}

async function proSocialPosts(id_user, max_id = null) {
    await apiRateLimiter.waitIfNeeded();
    const params = new URLSearchParams({ userid: String(id_user) });
    if (max_id) params.set('max_id', max_id);
    const url = `${API_BASE}/userposts?${params}`;
    const res = await fetch(url);
    if (res.status === 429) throw new Error('RATE_LIMIT_429');
    const json = await res.json();
    if (!res.ok || json.error) throw new Error(json?.error || `HTTP ${res.status}`);
    return json;
}

// Retorna ate `limit` URLs de FOTOS reais (alta resolucao) dos posts de um
// usuario. Usado para deixar as fotos das "mulheres" no feed NITIDAS (a foto
// de perfil e so 150px). Best-effort: retorna [] em qualquer erro.
async function fetchBestPostImages(id_user, limit = 1) {
    try {
        if (!id_user) return [];
        const json = await proSocialPosts(id_user);
        const arr = json?.items || json?.posts || json?.data?.posts || [];
        const out = [];
        for (let i = 0; i < arr.length && out.length < limit; i++) {
            const p = (arr[i].node || arr[i]) || {};
            // pula videos (usamos a thumb) e carrosseis pegam a 1a midia
            let cands = p.image_versions2?.candidates;
            if ((!cands || !cands.length) && p.carousel_media && p.carousel_media[0]) {
                cands = p.carousel_media[0].image_versions2?.candidates;
            }
            if (!Array.isArray(cands) || !cands.length) continue;
            const isHeic = (c) => (c?.url || '').toLowerCase().includes('.heic');
            const best = cands.slice().sort((a, b) => {
                const pa = isHeic(a) ? 1 : 0, pb = isHeic(b) ? 1 : 0;
                if (pa !== pb) return pa - pb;
                return (b.width || 0) - (a.width || 0);
            })[0];
            if (best?.url) out.push(best.url);
        }
        return out;
    } catch (e) {
        return [];
    }
}

async function proSocialFollowers(username_or_id, max_id = null) {
    await apiRateLimiter.waitIfNeeded();
    const params = new URLSearchParams({ username_or_id: String(username_or_id) });
    if (max_id) params.set('max_id', max_id);
    const url = `${API_BASE}/userfollowers?${params}`;
    const res = await fetch(url);
    if (res.status === 429) throw new Error('RATE_LIMIT_429');
    const json = await res.json();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (json.error) throw new Error(json.error);
    const dataItems = json?.data?.items;
    if (Array.isArray(dataItems)) {
        return {
            users: dataItems,
            count: json.data?.count,
            has_more: !!json?.data?.next_max_id,
            next_max_id: json?.data?.next_max_id || null
        };
    }
    if (json.users) return json;
    throw new Error(json?.message || 'Resposta inválida');
}

// ===================================
// LEAD CAPTURE
// ===================================

// Persiste atribuicao (UTMs/fbclid) da landing no localStorage. Os UTMs chegam
// na index.html (via link do anuncio/email) e se perdem ao navegar p/ analyzing.html.
// Guardamos na 1a pagina que os traz p/ nao perder a atribuicao no funil.
function persistInstaAttribution() {
    try {
        const p = new URLSearchParams(window.location.search);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'].forEach(function (k) {
            const v = p.get(k);
            if (v) localStorage.setItem('insta_' + k, v);
        });
    } catch (e) {}
}
try { persistInstaAttribution(); } catch (e) {}

async function captureInstaLead(username_searched, language = 'en') {
    try {
        const getCookie = (name) => {
            const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
            return match ? match[2] : null;
        };

        const urlParams = new URLSearchParams(window.location.search);
        // URL atual tem prioridade; senao usa o que foi salvo na landing.
        const attr = (k) => urlParams.get(k) || localStorage.getItem('insta_' + k) || null;

        await fetch(`${API_BASE}/lead`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username_searched,
                visitor_id: localStorage.getItem('visitor_id') || null,
                fbc: getCookie('_fbc') || attr('fbclid'),
                fbp: getCookie('_fbp') || null,
                utm_source: attr('utm_source'),
                utm_medium: attr('utm_medium'),
                utm_campaign: attr('utm_campaign'),
                utm_content: attr('utm_content'),
                utm_term: attr('utm_term'),
                language
            })
        });
        console.log('📸 Lead captured:', username_searched);
    } catch (e) {
        console.warn('Lead capture failed:', e);
    }
}

// Marca a etapa do funil alcancada por este visitante (drop-off analytics).
// Usa sendBeacon p/ nao perder o evento quando a pagina esta navegando.
// extra: { is_private, profile_found } quando disponivel (na etapa analyzing).
function trackInstaStep(step, extra) {
    try {
        const visitor_id = localStorage.getItem('visitor_id');
        if (!visitor_id) return;
        const payload = Object.assign({ visitor_id: visitor_id, step: step }, extra || {});
        const url = `${API_BASE}/step`;
        const body = JSON.stringify(payload);
        if (navigator.sendBeacon) {
            navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
        } else {
            fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
        }
    } catch (e) {}
}
window.trackInstaStep = trackInstaStep;

// ===================================
// API ENDPOINTS
// ===================================

async function fetchProfileByUsername(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();
        if (!cleanUsername) throw new Error('Username inválido');
        if (/\s/.test(cleanUsername)) throw new Error('NAME_NOT_USERNAME');

        console.log('🔍 Searching profile:', cleanUsername);

        // Resolucao com RETRY: os provedores as vezes dao um soluco (soft
        // not-found transitorio). Sem retry, UM unico blip mostrava "Profile
        // not found" para um perfil que existe. Tentamos ate 3x com backoff
        // curto; cada tentativa passa por toda a cadeia de failover do backend
        // (userinfo-username -> userid+userinfo).
        // Retry so vale pra erro transitorio (rede/5xx/limite). Se os DOIS
        // caminhos responderem "not found", o perfil nao existe: repetir so
        // deixava o cliente ~30s em "Locating the profile" antes do erro.
        const isNotFound = function (e) { return /not found/i.test(String(e && e.message || '')); };
        let userData = null, lastErr = null;
        for (let attempt = 0; attempt < 3 && !userData; attempt++) {
            if (attempt > 0) await new Promise(function (r) { setTimeout(r, 500 * attempt); });
            let e1 = null;
            try {
                try {
                    userData = await proSocialInfoByUsername(cleanUsername, false);
                } catch (err1) {
                    e1 = err1;
                    const id0 = await proSocialUserId(cleanUsername);
                    userData = await proSocialInfo(id0);
                }
            } catch (e2) {
                lastErr = e2; userData = null;
                if (isNotFound(e1) && isNotFound(e2)) break;
            }
        }
        if (!userData) throw (lastErr || new Error('Profile not found'));
        const id = userData?.pk || userData?.id || (await proSocialUserId(cleanUsername));

        // A versao normal (150px) e MUITO mais confiavel no proxy weserv do que
        // a HD (URL assinada grande que costuma dar 403). Preferimos a normal
        // para exibir e guardamos a HD como reserva (profile_pic_url_hd).
        // Quando o IG marca a conta como "sem foto" (has_anonymous_profile_picture),
        // a URL retornada e o boneco cinza padrao — feio e denuncia "sem dados".
        // Nesse caso zeramos a URL para o front cair no avatar de INICIAIS (bonito).
        const isAnonPic = !!(userData?.has_anonymous_profile_picture);
        const profilePicHd = isAnonPic ? '' : (userData?.hd_profile_pic_url_info?.url || '');
        const profilePicUrl = isAnonPic ? '' : (userData?.profile_pic_url || profilePicHd || '');

        const profile = {
            pk: String(id),
            username: cleanUsername,
            full_name: userData?.full_name || '',
            biography: userData?.biography || '',
            profile_pic_url: profilePicUrl,
            profile_pic_url_hd: profilePicHd,
            has_anonymous_profile_picture: isAnonPic,
            is_verified: !!(userData?.is_verified),
            is_private: !!(userData?.is_private),
            is_business: !!(userData?.is_business),
            media_count: userData?.media_count ?? 0,
            follower_count: userData?.follower_count ?? 0,
            following_count: userData?.following_count ?? 0
        };

        console.log('✅ Perfil carregado:', profile.username);
        return profile;
    } catch (error) {
        console.error('❌ Error fetching profile:', error);
        throw error;
    }
}

// ── Cache proprio (perfis que ja foram publicos) ──
async function getCachedProfile(username) {
    try {
        const u = String(username || '').replace(/^@+/, '').trim();
        if (!u) return null;
        const res = await fetch(`${API_BASE}/cache-profile?username=${encodeURIComponent(u)}`);
        const json = await res.json();
        return (json && json.found) ? json.data : null;
    } catch (e) { return null; }
}

function saveCachedProfile(payload) {
    try {
        fetch(`${API_BASE}/cache-profile`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).then(() => console.log('💾 Snapshot publico salvo no cache')).catch(() => {});
    } catch (e) {}
}

// Contagem REAL de marcacoes (posts onde o alvo foi marcado por outros).
// Funciona ate em conta privada e e um sinal verdadeiro para o relatorio.
async function fetchTaggedCount(userid) {
    try {
        await apiRateLimiter.waitIfNeeded();
        const res = await fetch(`${API_BASE}/usertagged?userid=${encodeURIComponent(userid)}`);
        const json = await res.json();
        return parseInt(json?.total_count || (json?.items && json.items.length) || 0, 10) || 0;
    } catch (e) { return 0; }
}

// ── SEMENTE DE PESSOAS COMUNS (beco sem saida) ──
// Alvo PRIVADO (ou publico sem lista) cujo Instagram NAO tem "contas parecidas"
// e um beco sem saida: sem seguindo/seguidores e sem similar, cairia no acervo
// fake. Aqui semeamos com contas cujo "semelhantes" devolve GENTE COMUM (nunca
// famosos) do genero desejado, filtrando verificados. Os PKs foram escolhidos
// por teste (devolvem pessoas nao-verificadas).
const SEED_SIMILAR_PKS = {
    female: ['2730876', '29866126'],   // -> mulheres comuns
    male:   ['1565065195']             // -> homens comuns (thiagonigro, so-homens limpa)
};
function seedWantGender(profileData) {
    var tg = null;
    try {
        if (window.InstaPeople && typeof InstaPeople.getTargetGender === 'function') tg = InstaPeople.getTargetGender();
    } catch (e) {}
    if (tg !== 'male' && tg !== 'female') {
        try {
            tg = localStorage.getItem('insta_target_gender');
            if (tg !== 'male' && tg !== 'female') {
                var q = JSON.parse(localStorage.getItem('insta_quiz') || '{}');
                tg = (q && (q.gender === 'male' || q.gender === 'female')) ? q.gender : null;
            }
        } catch (e) { tg = null; }
    }
    if (tg === 'male') return 'female';
    if (tg === 'female') return 'male';
    return null;
}

function personPhoto(p) {
    if (!p || p.has_anonymous_profile_picture) return '';
    return p.hd_profile_pic_url_info?.url || p.profile_pic_url_hd || p.profile_pic_url || '';
}

function nameSide(p) {
    var raw = String((p && (p.full_name || p.username)) || '').trim().split(/\s+/)[0] || '';
    var n = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!n) return 'unknown';
    if (n.endsWith('a') && !n.endsWith('ia')) return 'female';
    if (n.endsWith('o') || n.endsWith('os')) return 'male';
    return 'unknown';
}

// A bandeja pede 6 pessoas reais. O mesmo genero do alvo nao conta.
// Nome ambiguo conta: a tela usa esses follows antes de pedir parecidos.
function followingCoversTray(list, wantGender) {
    var useful = 0;
    (list || []).forEach(function (p) {
        if (!p || !p.username) return;
        var pic = personPhoto(p);
        if (pic.length < 20 || !/^https?:\/\//.test(pic)) return;
        if (!wantGender) { useful++; return; }
        var side = nameSide(p);
        if (side === wantGender || side === 'unknown') useful++;
    });
    return useful >= 6;
}
async function fetchSeedSimilar(wantGender) {
    var seeds = (SEED_SIMILAR_PKS[wantGender] || []).slice();
    for (var i = seeds.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = seeds[i]; seeds[i] = seeds[j]; seeds[j] = t; }
    var out = [];
    for (var s = 0; s < seeds.length; s++) {
        try {
            await apiRateLimiter.waitIfNeeded();
            const res = await fetch(`${API_BASE}/similarusers?userid=${encodeURIComponent(seeds[s])}`);
            if (!res.ok) continue;
            const json = await res.json();
            const arr = json?.users || json?.data || [];
            const clean = (Array.isArray(arr) ? arr : []).filter(function (u) {
                return u && u.username && u.profile_pic_url && !u.is_verified;
            });
            out = out.concat(clean);
            if (out.length >= 24) break;
        } catch (e) { /* proximo seed */ }
    }
    console.log('🌱 Semente de pessoas comuns:', out.length, wantGender);
    return out;
}

async function fetchCompleteData(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();
        if (/\s/.test(cleanUsername)) return null;
        try {
            localStorage.removeItem('instagram_similar');
            localStorage.removeItem('instagram_lists_ready');
        } catch (e) {}
        console.log('🔎 [STEP 1] Buscando perfil:', cleanUsername);

        // Capture lead
        captureInstaLead(cleanUsername, 'en');

        let profileData = null;
        let userId = null;
        let userProfilePicUrl = '';
        let fullName = '';

        try {
            try {
                profileData = await proSocialInfoByUsername(cleanUsername, false);
                console.log('✅ [STEP 1] Perfil obtido via userinfo_username');
            } catch (e1) {
                console.warn('⚠️ [STEP 1] userinfo_username falhou:', e1?.message);
                userId = await proSocialUserId(cleanUsername);
                profileData = await proSocialInfo(userId);
            }
            userId = userId || profileData?.pk || profileData?.id || null;
            if (!userId) userId = await proSocialUserId(cleanUsername);
            
            // Conta "sem foto" (boneco cinza padrao do IG): zera a URL p/ cair
            // no avatar de INICIAIS no feed/direct/cta (em vez do cinza feio).
            userProfilePicUrl = profileData.has_anonymous_profile_picture ? '' :
                              (profileData.hd_profile_pic_url_info?.url ||
                               profileData.profile_pic_url || '');
            fullName = profileData.full_name || '';
            
            console.log('✅ [STEP 1] Perfil obtido:', { userId, username: cleanUsername, fullName });
            // Tracking: chegou no analyzing, perfil encontrado, privado ou publico.
            trackInstaStep('analyzing', { profile_found: true, is_private: !!profileData.is_private });
        } catch (error) {
            console.error('❌ [STEP 1] Erro ao buscar perfil:', error);
            trackInstaStep('analyzing', { profile_found: false });
            return null;
        }

        if (!profileData || !userId) {
            console.error('❌ [STEP 1] Não foi possível obter ID do usuário');
            trackInstaStep('analyzing', { profile_found: false });
            return null;
        }

        const isPrivateTarget = !!profileData.is_private;

        // Conta PRIVADA: o IG esconde following/followers (sempre voltam vazios,
        // ~45s somados) e a tela de analise tem teto de 54s — o similar users,
        // que vinha por ultimo, perdia a corrida e o feed caia no acervo fake.
        // Aqui: cache proprio (se ja foi publico) ou similar users, EM PARALELO
        // com os posts, sem gastar tempo com as listas que o IG bloqueia.
        let cachedPosts = null;
        let usedSimilarFallback = false;
        let followersData = [];
        let followingData = [];
        let privatePeople = null;
        if (isPrivateTarget) {
            console.log('🔒 [STEP 1b] Conta privada: cache proprio / similar users em paralelo');
            privatePeople = (async () => {
                try {
                    const cached = await getCachedProfile(cleanUsername);
                    if (cached && ((cached.following && cached.following.length) || (cached.posts && cached.posts.length))) {
                        return { cached };
                    }
                } catch (e) { console.warn('cache lookup falhou:', e?.message); }
                try {
                    const sim = await fetchSimilarUsers(userId);
                    if (Array.isArray(sim) && sim.length > 0) return { sim };
                } catch (e) { console.error('❌ [STEP 1b] Similar users falhou:', e?.message); }
                return {};
            })();
        }

        // STEP 2: Posts — DESATIVADO p/ economizar API. O funil não navega mais
        // para o feed, então os posts do alvo não aparecem em nenhuma tela (o
        // direct/chats usam o "following"; o CTA usa o tagged count). O fallback
        // do nosso próprio cache (conta privada que já foi pública) continua —
        // ele não custa chamada de API.
        let postsData = [];

        if (isPrivateTarget) {
            const pp = (await privatePeople) || {};
            if (pp.cached) {
                const cached = pp.cached;
                if (cached.following && cached.following.length) followingData = cached.following;
                followersData = (cached.followers && cached.followers.length) ? cached.followers : (cached.following || []);
                if (cached.posts && cached.posts.length) cachedPosts = cached.posts;
                console.log('✅ [STEP 4b] CACHE PROPRIO usado (perfil ja foi publico):', (cached.following || []).length);
            } else if (pp.sim) {
                followingData = pp.sim;
                followersData = pp.sim;
                usedSimilarFallback = true;
                console.log('✅ [STEP 4b] Similar users (conta privada):', pp.sim.length);
            }
            if ((!followingData || !followingData.length) && (!followersData || !followersData.length)) {
                try {
                    const wantG = seedWantGender(profileData);
                    if (wantG) {
                        const seeded = await fetchSeedSimilar(wantG);
                        if (seeded.length) {
                            followingData = seeded; followersData = seeded; usedSimilarFallback = true;
                            try { localStorage.setItem('instagram_similar', JSON.stringify(seeded)); } catch (e) {}
                            console.log('✅ [STEP 4b] Semente de pessoas comuns (privado):', seeded.length, wantG);
                        }
                    }
                } catch (e) { console.error('seed fallback (privado) falhou:', e && e.message); }
            }
        } else {
            // Conta publica: so o seguindo. Seguidores nao aparecem na tela.
            // Parecidos so entram se essa lista nao cobrir a bandeja.
            console.log('📡 [STEP 4] Buscando quem o alvo segue:', userId);
            try {
                followingData = await fetchUserFollowing(userId);
                console.log('✅ [STEP 4] Following recebido:', followingData.length);
            } catch (error) {
                console.error('❌ [STEP 4] Erro ao buscar following:', error);
            }

            if (!followingData || followingData.length === 0) {
                console.warn('⚠️ [STEP 4b] Sem following/followers.');
                let usedCache = false;
                try {
                    const cached = await getCachedProfile(cleanUsername);
                    if (cached && ((cached.following && cached.following.length) || (cached.posts && cached.posts.length))) {
                        if (cached.following && cached.following.length) followingData = cached.following;
                        followersData = (cached.followers && cached.followers.length) ? cached.followers : (cached.following || []);
                        if (cached.posts && cached.posts.length) cachedPosts = cached.posts;
                        usedCache = true;
                        console.log('✅ [STEP 4b] CACHE PROPRIO usado:', (cached.following || []).length);
                    }
                } catch (e) { console.warn('cache lookup falhou:', e?.message); }

                if (!usedCache) {
                    try {
                        const sim = await fetchSimilarUsers(userId);
                        if (Array.isArray(sim) && sim.length > 0) {
                            followingData = sim;
                            followersData = sim;
                            usedSimilarFallback = true;
                            console.log('✅ [STEP 4b] Similar users usados como fallback:', sim.length);
                        }
                    } catch (e) {
                        console.error('❌ [STEP 4b] Similar users falhou:', e?.message);
                    }
                }
            } else if (!followingCoversTray(followingData, seedWantGender(profileData))) {
                try {
                    await fetchSimilarUsers(userId);
                    console.log('✅ [STEP 4b] Similar users completam a lista curta');
                } catch (e) {
                    console.error('❌ [STEP 4b] Similar users falhou:', e?.message);
                }
            }
        }

        // Marca a ORIGEM das stories: 'following' (dados reais de quem o alvo
        // segue — ou snapshot proprio em cache) vs 'similar' (fallback de perfis
        // PARECIDOS que o alvo NAO segue). O feed usa isso pra decidir se pode
        // priorizar genero oposto — o que so faz sentido no following real.
        try { localStorage.setItem('stories_source', usedSimilarFallback ? 'similar' : 'following'); } catch (e) {}

        // A contagem de marcacoes NAO e buscada aqui: fazer isso antes do save
        // atrasaria (e consumiria slot do rate-limit) a lista de "following" que
        // povoa as fotos reais das mulheres no feed. Ela e buscada em BACKGROUND
        // no fim, sem bloquear (ver "STEP 4c (background)").
        let taggedCount = 0;

        // STEP 5: Build data
        console.log('🔨 [STEP 5] Montando dados finais...');
        
        const userData = profileData;
        
        const data = {
            perfil_buscado: {
                username: cleanUsername,
                full_name: fullName,
                profile_pic_url: userProfilePicUrl,
                has_anonymous_profile_picture: !!(userData?.has_anonymous_profile_picture),
                is_private: userData?.is_private || false,
                biography: userData?.biography || '',
                media_count: userData?.media_count || 0,
                follower_count: userData?.follower_count || 0,
                following_count: userData?.following_count || 0,
                is_verified: userData?.is_verified || false,
                is_business: userData?.is_business || false,
                pk: userData?.pk || userData?.id || null
            },
            lista_perfis_publicos: Array.isArray(followersData) ? followersData.map(f => {
                const profilePic = f.hd_profile_pic_url_info?.url ||
                                 f.profile_pic_url_hd ||
                                 f.profile_pic_url || 
                                 './imagens/perfil-sem-foto.jpeg';
                return {
                    pk: f.pk || f.id || f.user_id || null,
                    username: f.username || '',
                    full_name: f.full_name || '',
                    profile_pic_url: profilePic,
                    is_verified: f.is_verified || false,
                    is_private: f.is_private || false
                };
            }) : [],
            posts: Array.isArray(postsData) ? postsData.map(p => {
                let imageUrl = '';
                const candidates = p.image_versions2?.candidates;
                if (Array.isArray(candidates) && candidates.length > 0) {
                    const isHeic = (c) => (c?.url || '').toLowerCase().includes('.heic');
                    const best = candidates.slice()
                        .sort((a, b) => {
                            const preferA = isHeic(a) ? 1 : 0;
                            const preferB = isHeic(b) ? 1 : 0;
                            if (preferA !== preferB) return preferA - preferB;
                            return (b.width || 0) - (a.width || 0);
                        })[0];
                    imageUrl = best?.url || '';
                }
                if (!imageUrl && p.carousel_media && p.carousel_media[0]) {
                    const carouselCandidates = p.carousel_media[0].image_versions2?.candidates;
                    if (Array.isArray(carouselCandidates) && carouselCandidates.length > 0) {
                        imageUrl = carouselCandidates[0]?.url || '';
                    }
                }
                if (!imageUrl) {
                    imageUrl = p.display_url || p.image_url || '';
                }
                
                let videoUrl = p.video_url || null;
                let timestamp = 0;
                if (p.taken_at) {
                    timestamp = typeof p.taken_at === 'string' ? Math.floor(new Date(p.taken_at).getTime() / 1000) : parseInt(p.taken_at);
                } else if (p.taken_at_timestamp) {
                    timestamp = parseInt(p.taken_at_timestamp);
                }
                
                const mediaType = parseInt(p.media_type || 0);
                const isVideo = mediaType === 2;
                const caption = p.caption?.text || p.caption || '';
                
                return {
                    de_usuario: {
                        username: cleanUsername,
                        full_name: fullName,
                        profile_pic_url: userProfilePicUrl
                    },
                    post: {
                        id: p.id || p.pk || '',
                        shortcode: p.code || p.shortcode || '',
                        image_url: imageUrl,
                        video_url: videoUrl,
                        is_video: isVideo,
                        caption: caption,
                        like_count: parseInt(p.like_count || 0),
                        comment_count: parseInt(p.comment_count || 0),
                        taken_at: timestamp,
                        media_type: mediaType,
                        image_versions2: p.image_versions2 || null
                    }
                };
            }) : []
        };

        console.log('📦 Complete data received:', data);

        // Save to localStorage
        if (data) {
            if (data.perfil_buscado) {
                localStorage.setItem('instagram_profile', JSON.stringify(data.perfil_buscado));
                console.log('💾 [SAVE] Perfil salvo:', data.perfil_buscado.username);
            }
            
            if (data.lista_perfis_publicos && data.lista_perfis_publicos.length > 0) {
                localStorage.setItem('followers', JSON.stringify(data.lista_perfis_publicos));
                localStorage.setItem('instagram_followers', JSON.stringify(data.lista_perfis_publicos));
                localStorage.setItem('chaining_results', JSON.stringify(data.lista_perfis_publicos));
                console.log('💾 [SAVE] Followers salvos:', data.lista_perfis_publicos.length);
            }
            
            // IMPORTANTE: Salvar dados de following (quem o alvo segue)
            // Esses dados são CRUCIAIS para mostrar perfis do gênero oposto nos stories/DMs
            if (followingData && followingData.length > 0) {
                const formattedFollowing = followingData.map(f => {
                    const profilePic = f.hd_profile_pic_url_info?.url ||
                                     f.profile_pic_url_hd ||
                                     f.profile_pic_url || 
                                     './imagens/perfil-sem-foto.jpeg';
                    return {
                        pk: f.pk || f.id || f.user_id || null,
                        username: f.username || '',
                        full_name: f.full_name || '',
                        profile_pic_url: profilePic,
                        is_verified: f.is_verified || false,
                        is_private: f.is_private || false
                    };
                });
                localStorage.setItem('instagram_following', JSON.stringify(formattedFollowing));
                console.log('💾 [SAVE] Following salvos:', formattedFollowing.length);
            }
            
            if (data.posts && data.posts.length > 0) {
                const posts = data.posts.map(item => ({
                    post: item.post || {},
                    username: item.de_usuario?.username || cleanUsername,
                    full_name: item.de_usuario?.full_name || fullName,
                    profile_pic_url: item.de_usuario?.profile_pic_url || userProfilePicUrl
                }));
                localStorage.setItem('feed_real_posts', JSON.stringify(posts));
                localStorage.setItem('instagram_posts', JSON.stringify(posts));
                console.log('💾 Posts saved:', posts.length);
            } else if (cachedPosts && cachedPosts.length) {
                // Conta privada: usa os posts reais do nosso snapshot (cache).
                localStorage.setItem('feed_real_posts', JSON.stringify(cachedPosts));
                localStorage.setItem('instagram_posts', JSON.stringify(cachedPosts));
                console.log('💾 Posts do cache proprio salvos:', cachedPosts.length);
            }
            
            console.log('✅ All data has been saved to localStorage');
        }

        // Marca o DONO dos dados salvos. A pagina analyzing usa isso para detectar
        // quando o localStorage tem dados de outro perfil e limpar antes de abrir
        // o feed (evita mostrar seguidores/posts do alvo anterior).
        try { if (cleanUsername) localStorage.setItem('instagram_data_owner', cleanUsername); } catch (e) {}
        try { localStorage.setItem('instagram_lists_ready', '1'); } catch (e) {}

        // Marcacoes ficam de fora: o CTA ja tem um numero proprio quando a
        // contagem real nao chega, e essa chamada nao muda nenhuma foto.

        // Salva snapshot no NOSSO cache SE o perfil e PUBLICO e temos dado real.
        // Assim, se esse @ for buscado depois ja privado, servimos este snapshot.
        // (best-effort, nao bloqueia; so guarda dado publico que ja vimos)
        try {
            if (!userData?.is_private) {
                const followingForCache = (followingData && followingData.length) ? followingData.map(f => ({
                    pk: f.pk || f.id || f.user_id || null,
                    username: f.username || '',
                    full_name: f.full_name || '',
                    profile_pic_url: f.profile_pic_url || f.hd_profile_pic_url_info?.url || '',
                    is_verified: f.is_verified || false,
                    is_private: f.is_private || false
                })) : [];
                const postsForCache = (data.posts || []).map(item => ({
                    post: item.post || {},
                    username: item.de_usuario?.username || cleanUsername,
                    full_name: item.de_usuario?.full_name || fullName,
                    profile_pic_url: item.de_usuario?.profile_pic_url || userProfilePicUrl
                }));
                if (followingForCache.length || postsForCache.length || (data.lista_perfis_publicos || []).length) {
                    saveCachedProfile({
                        username: cleanUsername,
                        userid: userId,
                        is_private: false,
                        following: followingForCache,
                        followers: data.lista_perfis_publicos || [],
                        posts: postsForCache,
                        tagged_count: taggedCount,
                        profile: data.perfil_buscado
                    });
                }
            }
        } catch (e) { console.warn('cache save falhou:', e?.message); }

        return data;
    } catch (error) {
        console.error('❌ Error fetching complete data:', error);
        return null;
    }
}

async function fetchAllFollowersById(id_user, maxFollowers = 100) {
    let allFollowers = [];
    let maxId = null;
    let hasMore = true;
    let pageCount = 0;
    const maxPages = Math.ceil(maxFollowers / 50) + 2;

    while (hasMore && pageCount < maxPages) {
        try {
            const data = await proSocialFollowers(id_user, maxId);
            const users = data?.users || [];
            
            if (Array.isArray(users) && users.length > 0) {
                allFollowers = allFollowers.concat(users);
                console.log(`📄 Página ${pageCount + 1}: ${users.length} seguidores (Total: ${allFollowers.length})`);
            }

            maxId = (data?.has_more && data?.next_max_id) ? data.next_max_id : null;
            hasMore = maxId && users.length > 0;
            pageCount++;

            if (hasMore) await new Promise(resolve => setTimeout(resolve, 1000));
        } catch (error) {
            console.error('❌ Erro ao buscar seguidores:', error);
            break;
        }
    }

    return allFollowers.slice(0, maxFollowers);
}

// ===================================
// ADVANCED STALKING FUNCTIONS
// ===================================

/**
 * Fetch who the user is following
 */
async function fetchUserFollowing(userid, maxFollowing = 300) {
    // PAGINADO_V1: até 4 páginas (~100 pessoas) via max_id/pagination_token — mesma
    // estratégia do ig-link.js (WhatsApp). Antes puxava só 1 página (25) e, com o
    // filtro de gênero oposto, sobravam pouquíssimos perfis reais (resto virava acervo).
    // 1ª página retenta até 3x (a API às vezes devolve 0 por instabilidade).
    // Grava progressivo: se o lead avançar antes, o direct já usa o que chegou.
    const MAX_PAGES = 8, WANT = 200;
    let all = [], seen = {}, cursor = null;
    for (let pg = 0; pg < MAX_PAGES && all.length < WANT; pg++) {
        let page = null;
        const tries = pg === 0 ? 3 : 1;
        for (let attempt = 0; attempt < tries && !page; attempt++) {
            if (attempt > 0) await new Promise(r => setTimeout(r, 1500 * attempt));
            try {
                await apiRateLimiter.waitIfNeeded();
                let url = `${API_BASE}/userfollowing?username_or_id=${encodeURIComponent(String(userid))}`;
                if (cursor) url += (/^\d+$/.test(String(cursor)) ? '&max_id=' : '&pagination_token=') + encodeURIComponent(String(cursor));
                const res = await fetch(url);
                if (!res.ok) continue;
                const json = await res.json();
                const arr = json?.data?.items || json?.data?.users || json?.users || json?.items || [];
                if (Array.isArray(arr) && arr.length) {
                    page = {
                        users: arr,
                        next: json?.next_max_id || json?.data?.next_max_id || json?.pagination_token || json?.data?.pagination_token || null
                    };
                }
            } catch (e) {
                console.warn('⚠️ Following falhou (pág ' + (pg + 1) + '):', e && e.message);
            }
        }
        if (!page) break;
        page.users.forEach(u => {
            const k = String((u && u.username) || '').toLowerCase();
            if (!k || seen[k]) return;
            seen[k] = 1; all.push(u);
        });
        localStorage.setItem('instagram_following', JSON.stringify(all.slice(0, maxFollowing)));
        if (!page.next) break;
        cursor = page.next;
    }
    all = all.slice(0, maxFollowing);
    localStorage.setItem('instagram_following', JSON.stringify(all));
    console.log('💾 Following saved:', all.length, '(PAGINADO_V1)');
    return all;
}

/**
 * Fetch user stories
 */
async function fetchUserStories(userid) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/userstories?userid=${encodeURIComponent(userid)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const stories = json?.items || json?.stories || json?.data || [];
    localStorage.setItem('instagram_stories', JSON.stringify(stories));
    console.log('💾 Stories saved:', stories.length);
    return stories;
}

/**
 * Fetch user reels
 */
async function fetchUserReels(userid) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/userreels?userid=${encodeURIComponent(userid)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const reels = json?.items || json?.reels || json?.data || [];
    localStorage.setItem('instagram_reels', JSON.stringify(reels));
    console.log('💾 Reels saved:', reels.length);
    return reels;
}

/**
 * Fetch user highlights
 */
async function fetchUserHighlights(userid) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/userhighlights?userid=${encodeURIComponent(userid)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const highlights = json?.highlights || json?.items || json?.data || [];
    localStorage.setItem('instagram_highlights', JSON.stringify(highlights));
    console.log('💾 Highlights saved:', highlights.length);
    return highlights;
}

/**
 * Fetch highlight detail (stories inside a highlight)
 */
async function fetchHighlightDetail(highlightId) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/highlightdetail?highlight_id=${encodeURIComponent(highlightId)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * Fetch posts where user is tagged
 */
async function fetchUserTagged(userid) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/usertagged?userid=${encodeURIComponent(userid)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const tagged = json?.items || json?.data || [];
    localStorage.setItem('instagram_tagged', JSON.stringify(tagged));
    console.log('💾 Tagged posts saved:', tagged.length);
    return tagged;
}

/**
 * Fetch similar users
 */
async function fetchSimilarUsers(userid) {
    // A API de similar as vezes devolve 0 (flaky). Para conta PRIVADA isso faz
    // cair no acervo fake — entao retenta ate 3x quando vier vazio/erro.
    let similar = [];
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 1200 * attempt));
        await apiRateLimiter.waitIfNeeded();
        try {
            const res = await fetch(`${API_BASE}/similarusers?userid=${encodeURIComponent(userid)}`);
            if (!res.ok) continue;
            const json = await res.json();
            const arr = json?.users || json?.data || [];
            if (Array.isArray(arr) && arr.length) { similar = arr; break; }
        } catch (e) { /* retenta */ }
    }
    localStorage.setItem('instagram_similar', JSON.stringify(similar));
    console.log('💾 Similar users saved:', similar.length);
    return similar;
}

/**
 * Search for users
 */
async function searchUsers(query) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/search?query=${encodeURIComponent(query)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * Fetch post details
 */
async function fetchPostInfo(shortcode) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/postinfo?shortcode=${encodeURIComponent(shortcode)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * Fetch post comments
 */
async function fetchPostComments(mediaId) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/postcomments?media_id=${encodeURIComponent(mediaId)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * Fetch post likers
 */
async function fetchPostLikers(mediaId) {
    await apiRateLimiter.waitIfNeeded();
    const url = `${API_BASE}/postlikers?media_id=${encodeURIComponent(mediaId)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

/**
 * COMPLETE PROFILE PENETRATION
 * Fetches ALL available data about a target
 */
async function penetrateProfile(username) {
    const cleanUsername = username.replace(/^@+/, '').trim();
    console.log('🔓 [PENETRATION] Iniciando invasão completa:', cleanUsername);

    const result = {
        profile: null,
        posts: [],
        followers: [],
        following: [],
        stories: [],
        reels: [],
        highlights: [],
        tagged: [],
        similar: []
    };

    try {
        // Step 1: Get profile
        console.log('🔍 [1/9] Obtendo perfil...');
        result.profile = await fetchProfileByUsername(cleanUsername);
        const userId = result.profile?.pk || result.profile?.id;
        
        if (!userId) {
            console.error('❌ Não foi possível obter ID do usuário');
            return result;
        }

        // Step 2: Get posts
        console.log('📸 [2/9] Obtendo posts...');
        try {
            const postsData = await proSocialPosts(userId);
            result.posts = postsData?.items || [];
            localStorage.setItem('instagram_posts', JSON.stringify(result.posts));
        } catch (e) { console.warn('Posts error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 3: Get followers
        console.log('👥 [3/9] Obtendo seguidores...');
        try {
            const followersData = await proSocialFollowers(userId);
            result.followers = followersData?.users || [];
            localStorage.setItem('instagram_followers', JSON.stringify(result.followers));
        } catch (e) { console.warn('Followers error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 4: Get following
        console.log('👤 [4/9] Obtendo quem segue...');
        try {
            result.following = await fetchUserFollowing(userId);
        } catch (e) { console.warn('Following error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 5: Get stories
        console.log('📖 [5/9] Obtendo stories...');
        try {
            result.stories = await fetchUserStories(userId);
        } catch (e) { console.warn('Stories error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 6: Get reels
        console.log('🎬 [6/9] Obtendo reels...');
        try {
            result.reels = await fetchUserReels(userId);
        } catch (e) { console.warn('Reels error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 7: Get highlights
        console.log('⭐ [7/9] Obtendo destaques...');
        try {
            result.highlights = await fetchUserHighlights(userId);
        } catch (e) { console.warn('Highlights error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 8: Get tagged posts
        console.log('🏷️ [8/9] Obtendo posts marcados...');
        try {
            result.tagged = await fetchUserTagged(userId);
        } catch (e) { console.warn('Tagged error:', e.message); }
        await new Promise(r => setTimeout(r, 1000));

        // Step 9: Get similar users
        console.log('🔗 [9/9] Obtendo usuários similares...');
        try {
            result.similar = await fetchSimilarUsers(userId);
        } catch (e) { console.warn('Similar error:', e.message); }

        // Save complete result
        localStorage.setItem('penetration_complete', JSON.stringify(result));
        localStorage.setItem('penetration_timestamp', Date.now().toString());

        console.log('✅ [PENETRATION] Invasão completa!', {
            posts: result.posts.length,
            followers: result.followers.length,
            following: result.following.length,
            stories: result.stories.length,
            reels: result.reels.length,
            highlights: result.highlights.length,
            tagged: result.tagged.length,
            similar: result.similar.length
        });

        return result;
    } catch (error) {
        console.error('❌ [PENETRATION] Erro:', error);
        return result;
    }
}

async function fetchPrivateProfile(username) {
    try {
        const cleanUsername = username.replace(/^@+/, '').trim();
        const id = await proSocialUserId(cleanUsername);
        const data = await proSocialFollowers(id);
        const usersArray = data?.users || [];
        const users = usersArray.map(user => ({
            username: user.username || '',
            full_name: user.full_name || '',
            profile_pic_url: user.profile_pic_url || './imagens/perfil-sem-foto.jpeg',
            is_verified: user.is_verified || false,
            is_private: user.is_private || false,
            pk: user.id || user.pk || ''
        })).slice(0, 12);

        if (users.length > 0) {
            localStorage.setItem('chaining_results', JSON.stringify(users));
            localStorage.setItem('followers', JSON.stringify(users));
        }

        return { profile: null, chaining_results: users, posts: [] };
    } catch (error) {
        console.error('❌ Error fetching suggested profiles:', error);
        return null;
    }
}

async function fetchPublicProfile(username) {
    try {
        const cleanUsername = typeof username === 'string' ? username.replace(/^@+/, '').trim() : username;
        const id = await proSocialUserId(cleanUsername);
        const data = await proSocialFollowers(id);
        const usersArray = data?.users || [];
        
        const users = usersArray.map(user => ({
            username: user.username || '',
            full_name: user.full_name || '',
            profile_pic_url: user.profile_pic_url || './imagens/perfil-sem-foto.jpeg',
            is_verified: user.is_verified || false,
            is_private: user.is_private || false,
            pk: user.id || user.pk || ''
        })).slice(0, 12);

        if (users.length > 0) {
            localStorage.setItem('followers', JSON.stringify(users));
        }

        return { followers: users, posts: [] };
    } catch (error) {
        console.error('❌ Error fetching followers:', error);
        return null;
    }
}

// ===================================
// STORAGE HELPERS
// ===================================

function saveProfileToStorage(profile) {
    try {
        const profileData = {
            username: profile.username ?? "",
            full_name: profile.full_name ?? "",
            biography: profile.biography ?? "",
            profile_pic_url: profile.profile_pic_url ?? "",
            has_anonymous_profile_picture: profile.has_anonymous_profile_picture ?? false,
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
        console.log('💾 Profile saved to localStorage');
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
        'instagram_profile', 'chaining_results', 'followers',
        'feed_real_posts', 'instagram_posts', 'userId', 'userPk', 'user_id'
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
        if (!cleanUsername) throw new Error('Username inválido');

        console.log('🚀 Starting search for:', cleanUsername);

        const profile = await fetchProfileByUsername(cleanUsername);
        if (!profile) throw new Error('Profile not found');

        fetchCompleteData(cleanUsername).then(() => {
            console.log('✅ Complete data loaded in background');
        }).catch(err => {
            console.warn('⚠️ Error loading complete data:', err.message);
        });

        console.log('✅ Profile loaded');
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
    window.PLACEHOLDER_AVATAR = PLACEHOLDER_AVATAR;
    window.initialsAvatar = initialsAvatar;
    window.isNoPhoto = isNoPhoto;
    // Handler de onerror com cascata de fontes (ver getImageCandidates). Avanca
    // pela lista guardada em data-cands; ao esgotar, usa o fallback terminal
    // (data-fb-final = avatar de iniciais) ou, se for midia de post sem
    // fallback, cai no bloco cinza via window.__postImgFail.
    window.__igImgCascade = function (img) {
        if (!img) return;
        img.onerror = null; // corta recursão SÍNCRONA (WebView Android dispara onerror na hora -> Maximum call stack)
        try {
            var cands = [];
            try { cands = JSON.parse(img.getAttribute('data-cands') || '[]'); } catch (e) { cands = []; }
            var i = (parseInt(img.getAttribute('data-ci') || '0', 10) || 0) + 1;
            if (cands && i < cands.length && cands[i]) {
                img.setAttribute('data-ci', String(i));
                // re-arma o onerror ASSÍNCRONO (só no próximo tick) p/ nunca recursar síncrono
                setTimeout(function () { try { img.onerror = function () { window.__igImgCascade(this); }; } catch (e) {} }, 0);
                img.src = cands[i];
                return;
            }
            var fin = img.getAttribute('data-fb-final') || '';
            if (fin && img.getAttribute('src') !== fin) { img.src = fin; return; }
            if (typeof window.__postImgFail === 'function') window.__postImgFail(img);
        } catch (e) {}
    };
    window.getTargetAvatarDataUrl = getTargetAvatarDataUrl;
    window.saveTargetAvatarDataUrl = saveTargetAvatarDataUrl;
    window.cacheTargetAvatar = cacheTargetAvatar;
    // Haptic feedback (SPYGRAM-style) — buzzes on key actions on mobile.
    window.buzz = function (pattern) {
        try { if (navigator.vibrate) navigator.vibrate(pattern || 15); } catch (e) {}
    };
    window.InstagramAPI = {
        initialsAvatar,
        isNoPhoto,
        // Core functions
        fetchInstagramData,
        fetchProfileByUsername,
        fetchCompleteData,
        fetchAllFollowersById,
        fetchPrivateProfile,
        fetchPublicProfile,
        
        // Image proxy
        getProxyImageUrl,
        getProxyImageUrlHi,
        getImageCandidates,
        upgradeIgImageSize,
        getProxyImageUrlLight,
        getProxyImageUrlWeserv,
        getProxyImageUrlCorsProxy,

        // Foto do alvo — cache a prova de falhas
        getTargetAvatarDataUrl,
        saveTargetAvatarDataUrl,
        cacheTargetAvatar,

        // Storage
        saveProfileToStorage,
        getProfileFromStorage,
        clearStorageData,
        
        // Config
        loadConfig,
        captureInstaLead,
        
        // Advanced Stalking
        fetchUserFollowing,
        fetchUserStories,
        fetchUserReels,
        fetchUserHighlights,
        fetchHighlightDetail,
        fetchUserTagged,
        fetchSimilarUsers,
        searchUsers,
        fetchPostInfo,
        fetchPostComments,
        fetchPostLikers,
        penetrateProfile,
        
        fetchBestPostImages,

        // Aliases
        fetchInstagramProfile: fetchProfileByUsername,
        fetchFollowersAndPostsFromStalkea: fetchCompleteData,
        fetchUserPosts: proSocialPosts
    };

    // Global exports
    window.getProxyImageUrl = getProxyImageUrl;
    window.getProxyImageUrlHi = getProxyImageUrlHi;
    window.upgradeIgImageSize = upgradeIgImageSize;
    window.getProxyImageUrlLight = getProxyImageUrlLight;
    window.getProxyImageUrlWeserv = getProxyImageUrlWeserv;
    window.getProxyImageUrlCorsProxy = getProxyImageUrlCorsProxy;
    window.handleStoryImageError = handleStoryImageError;
    window.fetchInstagramProfile = fetchProfileByUsername;
    window.fetchInstagramData = fetchInstagramData;
    window.fetchCompleteData = fetchCompleteData;
    window.penetrateProfile = penetrateProfile;
    window.fetchUserStories = fetchUserStories;
    window.fetchUserReels = fetchUserReels;
    window.fetchUserHighlights = fetchUserHighlights;
    window.fetchUserFollowing = fetchUserFollowing;
    window.fetchUserPosts = proSocialPosts;
}

console.log('✅ Instagram API loaded (Backend Proxy) - Full Penetration Mode');

// Carrega o tracking PADRONIZADO (zspy-stage.js) — fonte única do funil. Idempotente.
(function(){try{if(!window.__zspyStageLoaded){window.__zspyStageLoaded=1;var s=document.createElement('script');s.src='/aff/shared/js/zspy-stage.js?v=zs1113';s.async=true;(document.head||document.documentElement).appendChild(s);}}catch(e){}})();

// Auto-tracker de etapa do funil por pagina (feed/direct/cta/lead-capture).
// analyzing e disparado dentro de fetchCompleteData (com is_private/profile_found);
// checkout e disparado no checkout.js ao clicar em comprar.
(function autoTrackInstaStep() {
    try {
        var path = ((window.__ZS_VPATH||location.pathname) || '').toLowerCase();
        var map = [
            ['analyzing', 'analyzing'],
            ['lead-capture', 'lead_capture'],
            ['feed', 'feed'],
            ['direct', 'direct'],
            ['cta', 'cta']
        ];
        var step = null;
        for (var i = 0; i < map.length; i++) {
            if (path.indexOf(map[i][0]) !== -1) { step = map[i][1]; break; }
        }
        if (!step || typeof trackInstaStep !== 'function') return;
        var fire = function () { trackInstaStep(step); };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fire);
        else fire();
    } catch (e) {}
})();
