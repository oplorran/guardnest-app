'use strict';
/**
 * cloak-pixel-pool — Pool de pixels por BM (contingência), selecionado por URL.
 * ==========================================================================
 *
 * Problema: muitas BMs anunciando pro MESMO funil/domínio. O backend não tem
 * como DEDUZIR a BM (produto/idioma/domínio são iguais). Solução: o anúncio
 * carrega `&px=<id_do_pixel>`; o servidor valida o id contra este pool e usa
 * ele (navegador + CAPI). O TOKEN nunca vai na URL — fica só aqui.
 *
 * SEGURO/ESCOPADO: só age em hosts da allowlist (CLOAKING_PX_HOSTS, default
 * zapstalker.com) E quando há `px` válido no pool. Sem isso, zero efeito —
 * todo o resto (tryfidelo/oakandtruth/EN-ES-PT) roda idêntico.
 */
const appSettings = require('./app-settings');

const KEY = 'cloak_pixel_pool';            // [{ id, name, token }]
const HOSTS_KEY = 'cloak_pixel_pool_hosts'; // ['zapstalker.com']
const DEFAULT_HOSTS = String(process.env.CLOAKING_PX_HOSTS || 'zapstalker.com')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

function normHost(h) {
    return String(h || '').toLowerCase().split(':')[0].replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
}

function hosts() {
    try {
        const v = appSettings.getList ? appSettings.getList(HOSTS_KEY) : null;
        if (v && v.length) return v.map(normHost).filter(Boolean);
    } catch (_) {}
    return DEFAULT_HOSTS;
}

function isPxHost(h) {
    h = normHost(h);
    return !!h && hosts().includes(h);
}

let _cacheRaw = null, _cache = [];
function list() {
    let raw = '';
    try { raw = appSettings.get(KEY, '') || ''; } catch (_) {}
    if (raw === _cacheRaw) return _cache;
    _cacheRaw = raw;
    try {
        const a = JSON.parse(raw);
        _cache = Array.isArray(a) ? a.filter(p => p && /^\d{10,20}$/.test(String(p.id))).map(p => ({ id: String(p.id), name: String(p.name || ''), token: String(p.token || ''), bm: String(p.bm || ''), bmId: String(p.bmId || ''), funnel: (p.funnel === 'whatsapp' || p.funnel === 'instagram') ? p.funnel : '' })) : [];
    } catch (_) { _cache = []; }
    return _cache;
}

// Versão sem token (pro painel/navegador).
function listMasked() {
    return list().map(p => ({ id: p.id, name: p.name, bm: p.bm, bmId: p.bmId, funnel: p.funnel, token: p.token ? '••••' + p.token.slice(-4) : '', hasToken: !!p.token }));
}

// Resolve um pixel do pool por id. Se `funnel` for passado e o pixel estiver
// preso a um funil diferente, devolve null (não aplica no funil errado).
function resolve(id, funnel) {
    id = String(id || '').trim();
    if (!/^\d{10,20}$/.test(id)) return null;
    const p = list().find(x => x.id === id) || null;
    if (!p) return null;
    if (funnel && p.funnel && p.funnel !== funnel) return null;
    return p;
}

async function save(pool, hostList) {
    if (!Array.isArray(pool)) throw new Error('pool precisa ser uma lista');
    const atual = new Map(list().map(p => [p.id, p]));
    const clean = [];
    for (const p of pool) {
        const id = String((p && p.id) || '').trim();
        if (!/^\d{10,20}$/.test(id)) continue;
        let token = String((p && p.token) || '').trim();
        // Token vazio/mascarado = mantém o salvo daquele id.
        if (!token || token.startsWith('••••')) token = (atual.get(id) || {}).token || '';
        clean.push({ id, name: String((p && p.name) || '').trim(), token, bm: String((p && p.bm) || '').trim(), bmId: String((p && p.bmId) || '').trim(), funnel: (p && (p.funnel === 'whatsapp' || p.funnel === 'instagram')) ? p.funnel : '' });
    }
    await appSettings.set(KEY, JSON.stringify(clean));
    if (Array.isArray(hostList)) {
        await appSettings.set(HOSTS_KEY, hostList.map(normHost).filter(Boolean).join(','));
    }
    _cacheRaw = null;
    return { pool: clean, hosts: hosts() };
}

module.exports = { KEY, HOSTS_KEY, list, listMasked, resolve, isPxHost, hosts, save, normHost };
