'use strict';
/**
 * capi-mirror — pixels reserva que recebem uma cópia de todo Purchase ao vivo.
 * Mantém um pixel de backup "quente" (compras reais, dentro da janela de 7 dias)
 * para trocar de pixel sem começar do zero. Lista vazia = desligado.
 */
const appSettings = require('./app-settings');

const KEY = 'capi_mirror_pixels'; // [{ id, name, token, scope }]

// scope 'gestor' = só vendas de domínio de gestor (zapstalker/oak), que são as
// únicas com produto "| 2027". scope 'all' = toda venda.
const SCOPES = ['gestor', 'all'];
const normScope = (s) => (SCOPES.includes(s) ? s : 'gestor');

function covers(mirror, productName) {
    return mirror.scope === 'all' || /\|\s*2027\s*$/.test(productName || '');
}

let _cacheRaw = null, _cache = [];
function list() {
    let raw = '';
    try { raw = appSettings.get(KEY, '') || ''; } catch (_) {}
    if (raw === _cacheRaw) return _cache;
    _cacheRaw = raw;
    try {
        const a = JSON.parse(raw);
        _cache = Array.isArray(a)
            ? a.filter(p => p && /^\d{10,20}$/.test(String(p.id)) && p.token)
                .map(p => ({ id: String(p.id), name: String(p.name || ''), token: String(p.token), scope: normScope(p.scope) }))
            : [];
    } catch (_) { _cache = []; }
    return _cache;
}

function listMasked() {
    return list().map(p => ({ id: p.id, name: p.name, scope: p.scope, token: '••••' + p.token.slice(-4) }));
}

async function save(pixels) {
    if (!Array.isArray(pixels)) throw new Error('lista inválida');
    const atual = new Map(list().map(p => [p.id, p]));
    const clean = [];
    for (const p of pixels) {
        const id = String((p && p.id) || '').trim();
        if (!/^\d{10,20}$/.test(id)) continue;
        let token = String((p && p.token) || '').trim();
        // Token vazio/mascarado = mantém o salvo daquele id.
        if (!token || token.startsWith('••••')) token = (atual.get(id) || {}).token || '';
        if (!token) continue;
        clean.push({ id, name: String((p && p.name) || '').trim(), token, scope: normScope(p && p.scope) });
    }
    await appSettings.set(KEY, JSON.stringify(clean));
    _cacheRaw = null;
    return listMasked();
}

module.exports = { KEY, list, listMasked, save, covers };
