/**
 * Instagram via barricadas de produção.
 *
 * A Stable é a chamada. A Real-Time entra quando a lista volta vazia, porque a
 * reserva da barricada não dispara nesse caso. Sem o token, o funil segue na
 * cadeia antiga.
 *
 * Quem chama manda o @. A barricada monta a URL da Stable.
 */

const DEFAULT_BASE = 'https://barricadacupula.online';
const TIMEOUT_MS = 25000;

const OPS = {
    userinfo_username: { stable: 'instagram-stable/perfil', realtime: 'realtime-instagram/perfil', kind: 'profile' },
    userinfo: { stable: 'instagram-stable/perfil', realtime: 'realtime-instagram/perfil', kind: 'profile' },
    userid: { stable: 'instagram-stable/perfil', realtime: 'realtime-instagram/perfil', kind: 'profile' },
    userposts: { stable: 'instagram-stable/posts', realtime: 'realtime-instagram/posts', kind: 'posts' },
    userfollowers: { stable: 'instagram-stable/seguidores', realtime: 'realtime-instagram/seguidores', kind: 'users' },
    userfollowing: { stable: 'instagram-stable/seguindo', realtime: 'realtime-instagram/seguindo', kind: 'users' },
    similarusers: { stable: 'instagram-stable/similares', realtime: 'realtime-instagram/similares', kind: 'users' },
    usertaggedposts: { stable: 'instagram-stable/marcacoes', realtime: 'realtime-instagram/marcacoes', kind: 'items' }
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
    if (!handle || /^\d+$/.test(handle)) return null;

    const query = { username_or_url: handle };
    if (extra && extra.pagination_token) query.pagination_token = String(extra.pagination_token);
    const primary = await callBarricade(op.stable, query);
    if (!primary.ok) return null;

    if (op.kind === 'profile') {
        const chosen = hasProfile(primary.json) ? primary : null;
        const second = chosen ? null : await callBarricade(op.realtime, query);
        const hit = chosen || (second && second.ok && hasProfile(second.json) ? second : null);
        if (hit) {
            const json = withProfilePhoto(hit.json);
            return { json, durationMs: primary.durationMs + (second ? second.durationMs : 0) };
        }
        if (looksNotFound(primary.json) || (second && looksNotFound(second.json))) return { notFound: true };
        return null;
    }

    const rows = listOf(primary.json, op.kind);
    if (rows && rows.length) return { json: primary.json, durationMs: primary.durationMs };
    if (query.pagination_token) return { json: primary.json || {}, durationMs: primary.durationMs };

    const second = await callBarricade(op.realtime, query);
    if (second.ok) {
        const more = listOf(second.json, op.kind);
        if (more && more.length) return { json: second.json, durationMs: primary.durationMs + second.durationMs };
    }
    if (rows) return { json: primary.json, durationMs: primary.durationMs };
    return null;
}

module.exports = { fetchInstaBarricade, isInstaBarricadeEnabled, tokenFor };
