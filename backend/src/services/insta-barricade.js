/**
 * Instagram via a barricada Stable.
 *
 * O funil chama só a Instagram Scraper Stable API. Se ela falhar, a plataforma
 * chama a Real-Time e, se essa também falhar, a Fast. As três devolvem o mesmo
 * JSON. Sem dado utilizável, devolve null e o funil segue na cadeia antiga.
 */

const DEFAULT_BASE = 'https://barricadacupula.online';
const TIMEOUT_MS = 60000;

const OPS = {
    userinfo_username: { stable: 'instagram-stable/perfil', kind: 'profile' },
    userinfo: { stable: 'instagram-stable/perfil', kind: 'profile' },
    userid: { stable: 'instagram-stable/perfil', kind: 'profile' },
    userposts: { stable: 'instagram-stable/posts', kind: 'posts' },
    userfollowers: { stable: 'instagram-stable/seguidores', kind: 'users' },
    userfollowing: { stable: 'instagram-stable/seguindo', kind: 'users' },
    similarusers: { stable: 'instagram-stable/similares', kind: 'users' },
    usertaggedposts: { stable: 'instagram-stable/marcacoes', kind: 'items' }
};

function baseUrl() {
    return (process.env.BARRICADA_BASE_URL || DEFAULT_BASE).replace(/\/$/, '');
}

function tokenFor(slug) {
    const key = 'BARRICADA_TOKEN_' + slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    return (process.env[key] || '').trim();
}

function isInstaBarricadeEnabled() {
    return !!tokenFor('instagram-stable/perfil') && process.env.INSTA_BARRICADE_OFF !== '1';
}

function bareUsername(value) {
    let name = String(value || '').trim().replace(/^@+/, '');
    const found = name.match(/instagram\.com\/([^/?#]+)/i);
    if (found) name = found[1];
    return name.replace(/\/+$/, '').trim();
}

function listOf(json, kind) {
    if (!json || typeof json !== 'object') return null;
    if (kind === 'posts') return Array.isArray(json.posts) ? json.posts : null;
    if (kind === 'items') return Array.isArray(json.items) ? json.items : null;
    if (kind === 'users') return Array.isArray(json.users) ? json.users : null;
    return null;
}

function hasProfile(json) {
    return !!(json && (json.pk || json.id || json.username));
}

function withProfilePhoto(json) {
    if (!json || typeof json !== 'object') return json;
    const hd = json.hd_profile_pic_url || json.profile_pic_url_hd;
    if (hd && !json.hd_profile_pic_url_info) {
        json.hd_profile_pic_url_info = { url: hd };
    }
    return json;
}

function looksNotFound(json) {
    const text = `${json && json.error || ''} ${json && json.message || ''}`.toLowerCase();
    return text.includes('not found') || text.includes('does not exist') || text.includes('nao encontrad');
}

async function callBarricade(slug, query) {
    const token = tokenFor(slug);
    if (!token) return { ok: false, status: 0, json: null, error: 'no_token' };
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value) params.set(key, value);
    }
    const url = `${baseUrl()}/api/barricada/${slug}?${params.toString()}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    const started = Date.now();
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${token}`,
                Origin: (process.env.BARRICADA_ORIGIN || process.env.BARRICADA_WPP_ORIGIN || 'http://localhost:3001').trim(),
                Accept: 'application/json'
            },
            signal: ac.signal
        });
        const json = await response.json().catch(() => null);
        return {
            ok: response.ok,
            status: response.status,
            json,
            error: response.ok ? null : ((json && (json.erro || json.mensagem)) || ('http_' + response.status)),
            durationMs: Date.now() - started
        };
    } catch (error) {
        return {
            ok: false,
            status: 0,
            json: null,
            error: error && error.name === 'AbortError' ? 'timeout' : 'conexao',
            durationMs: Date.now() - started
        };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * @returns {Promise<{json: object, durationMs: number}|{notFound: true}|null>}
 * null = barricada indisponível, o chamador segue nos provedores antigos.
 */
async function fetchInstaBarricade(operation, username, extra) {
    const op = OPS[operation];
    if (!op || !isInstaBarricadeEnabled()) return null;
    const handle = bareUsername(username);
    if (!handle) return null;

    const query = { username_or_url: handle };
    if (extra && extra.pagination_token) query.pagination_token = String(extra.pagination_token);

    // Parecidos e seguindo: até 3 GETs no mesmo slug Stable, com 1,2 s e 2,4 s
    // entre eles, enquanto a lista vier vazia ou a chamada falhar. Página
    // seguinte e as outras operações continuam com um GET só. null no fim faz
    // o funil cair no método antigo.
    const retryThree = operation === 'similarusers' || operation === 'userfollowing';
    const attempts = retryThree && !query.pagination_token ? 3 : 1;
    let spent = 0;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) {
            const pause = 1200 * attempt;
            spent += pause;
            await new Promise((resolve) => setTimeout(resolve, pause));
        }
        const hit = await callBarricade(op.stable, query);
        const durationMs = spent + (hit.durationMs || 0);
        if (op.kind === 'profile') {
            if (hit.ok && hasProfile(hit.json)) return { json: withProfilePhoto(hit.json), durationMs };
            if (hit.ok && looksNotFound(hit.json)) return { notFound: true };
            return null;
        }
        const rows = hit.ok ? listOf(hit.json, op.kind) : null;
        if (rows && rows.length) return { json: hit.json, durationMs };
        if (hit.ok && query.pagination_token) return { json: hit.json || {}, durationMs };
        spent = durationMs;
    }
    return null;
}

/**
 * Conta, na barricada que o funil chamou, de onde saiu o dado mostrado.
 * barricada = a resposta dela foi usada. externo = o método antigo foi usado.
 * falha_total = os dois falharam nessa etapa.
 * Não espera nem derruba a tela se o aviso falhar.
 */
function reportInstaOrigin(operation, origem) {
    const op = OPS[operation];
    if (!op || (origem !== 'barricada' && origem !== 'externo' && origem !== 'falha_total')) return;
    const token = tokenFor(op.stable);
    if (!token) return;
    const url = `${baseUrl()}/api/resultado/${op.stable}`;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4000);
    fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
        },
        body: JSON.stringify({ origem }),
        signal: ac.signal
    }).catch(() => {}).finally(() => clearTimeout(timer));
}

module.exports = { fetchInstaBarricade, isInstaBarricadeEnabled, tokenFor, reportInstaOrigin };
