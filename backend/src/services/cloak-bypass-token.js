/**
 * Token de bypass do cloaking (?cb= / cookie cloak_bypass).
 * Um token só, para todos os funis. Troca a cada 3 dias: grava no
 * app_settings (vale na hora) e atualiza CLOAKING_BYPASS_TOKEN na Render.
 */
const crypto = require('crypto');
const https = require('https');
const appSettings = require('./app-settings');

const KEY_TOKEN = 'cloak_bypass_token';
const KEY_AT = 'cloak_bypass_rotated_at';
const KEY_RENDER = 'cloak_bypass_render_note';
const INTERVAL_MS = 3 * 24 * 60 * 60 * 1000;
const SERVICE_NAME = process.env.RENDER_SERVICE || 'zapspy-funnel';

let rotating = false;

function mask(v) {
    const s = String(v || '');
    if (!s) return '(vazio)';
    if (s.length <= 8) return '***';
    return s.slice(0, 4) + '…' + s.slice(-4);
}

function generate() {
    return crypto.randomBytes(24).toString('base64url');
}

function current() {
    const fromDb = String(appSettings.get(KEY_TOKEN, '') || '').trim();
    if (fromDb) return fromDb;
    return String(process.env.CLOAKING_BYPASS_TOKEN || '').trim();
}

function rotatedAt() {
    const raw = appSettings.get(KEY_AT, '');
    const t = Date.parse(raw || '');
    return Number.isFinite(t) ? t : 0;
}

function status() {
    const token = current();
    const at = rotatedAt();
    const next = at ? at + INTERVAL_MS : Date.now();
    return {
        token,
        configured: !!token,
        rotatedAt: at ? new Date(at).toISOString() : null,
        nextAt: new Date(next).toISOString(),
        due: !at || (Date.now() - at) >= INTERVAL_MS,
        renderNote: appSettings.get(KEY_RENDER, '') || '',
    };
}

function renderRequest(method, path, body) {
    const key = String(process.env.RENDER_API_KEY || '').trim();
    if (!key) return Promise.reject(new Error('RENDER_API_KEY ausente no serviço'));
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = https.request({
            host: 'api.render.com',
            method,
            path,
            headers: {
                Authorization: 'Bearer ' + key,
                Accept: 'application/json',
                ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
            },
        }, (res) => {
            let buf = '';
            res.on('data', (d) => { buf += d; });
            res.on('end', () => {
                let json = null;
                try { json = buf ? JSON.parse(buf) : null; } catch { json = { raw: buf.slice(0, 200) }; }
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    const msg = (json && (json.message || json.error)) || buf.slice(0, 180);
                    const err = new Error('Render HTTP ' + res.statusCode + ': ' + msg);
                    err.status = res.statusCode;
                    return reject(err);
                }
                resolve(json);
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

function asList(payload) {
    if (Array.isArray(payload)) return payload;
    const arr = payload && (payload.items || payload.data);
    if (Array.isArray(arr)) return arr;
    return [];
}

async function serviceId() {
    const fixed = String(process.env.RENDER_SERVICE_ID || '').trim();
    if (fixed) return fixed;
    const list = asList(await renderRequest('GET', '/v1/services?limit=50'));
    const hit = list.map((x) => x.service || x).find((s) => s && s.name === SERVICE_NAME);
    if (!hit || !hit.id) throw new Error('serviço "' + SERVICE_NAME + '" não encontrado na Render');
    return hit.id;
}

async function pushRender(token) {
    const id = await serviceId();
    const path = '/v1/services/' + id + '/env-vars/CLOAKING_BYPASS_TOKEN';
    try {
        await renderRequest('PUT', path, { value: token });
    } catch (e) {
        if (e.status !== 404) throw e;
        await renderRequest('POST', '/v1/services/' + id + '/env-vars', { key: 'CLOAKING_BYPASS_TOKEN', value: token });
    }
    return id;
}

/**
 * Gera um token novo. O processo passa a aceitar só ele.
 * A Render é atualizada em seguida (reinicia o serviço com o mesmo valor).
 */
async function rotate(reason) {
    if (rotating) return status();
    rotating = true;
    try {
        const token = generate();
        await appSettings.set(KEY_TOKEN, token);
        await appSettings.set(KEY_AT, new Date().toISOString());
        let note = 'ok';
        try {
            const id = await pushRender(token);
            note = 'render atualizado (' + id + ')';
        } catch (e) {
            note = 'render não atualizado: ' + e.message;
            console.error('⚠️ cloak token: ' + note);
        }
        await appSettings.set(KEY_RENDER, note);
        console.log(`🔑 Cloak bypass girado (${reason || 'manual'}): ${mask(token)} — ${note}`);
        return status();
    } finally {
        rotating = false;
    }
}

async function syncExisting() {
    const token = String(appSettings.get(KEY_TOKEN, '') || '').trim();
    if (!token || !String(process.env.RENDER_API_KEY || '').trim()) return status();
    const note = String(appSettings.get(KEY_RENDER, '') || '');
    if (note.indexOf('render atualizado') === 0) return status();
    if (rotating) return status();
    rotating = true;
    try {
        const id = await pushRender(token);
        await appSettings.set(KEY_RENDER, 'render atualizado (' + id + ')');
        console.log('🔑 Cloak bypass sincronizado na Render: ' + mask(token));
    } catch (e) {
        await appSettings.set(KEY_RENDER, 'render não atualizado: ' + e.message);
        console.error('⚠️ cloak token sync: ' + e.message);
    } finally {
        rotating = false;
    }
    return status();
}

async function ensureFresh() {
    const at = rotatedAt();
    const hasDb = !!String(appSettings.get(KEY_TOKEN, '') || '').trim();
    if (!hasDb || !at || (Date.now() - at) >= INTERVAL_MS) {
        return rotate(!hasDb || !at ? 'primeiro giro' : '3 dias');
    }
    return syncExisting();
}

module.exports = { current, status, rotate, ensureFresh, INTERVAL_MS };
