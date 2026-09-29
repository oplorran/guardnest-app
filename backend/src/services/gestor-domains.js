'use strict';

/**
 * Domínios próprios dos gestores de tráfego (tráfego direto, separado dos
 * domínios que os afiliados usam).
 *
 * Cada domínio de gestor serve TODOS os funis em TODOS os idiomas pelas mesmas
 * rotas limpas do tryfidelo (/whatsapp/{lang}/, /instagram/{lang}/) — não há
 * cópia de arquivo. O que muda por domínio é o checkout: `codes` troca os
 * códigos de plano da PerfectPay cravados no HTML/JS do funil pelos do gestor
 * no momento da entrega (middleware gestorCheckout). O arquivo em disco é o
 * mesmo pra todo mundo, então correção no funil vale pra todos os domínios.
 *
 * Config em app_settings.gestor_domains (JSON), editável sem deploy:
 *   [{ "gestor": "magnum", "hosts": ["dominio.com"],
 *      "codes": { "PPU38CQ7KHI": "PPUNOVOCOD1" } }]
 * `www.` do host é aceito automaticamente. Domínio listado aqui já entra no
 * allowlist de APIs (CORS/domainGuard) e no cloaking, como o tryfidelo.
 */

const appSettings = require('./app-settings');

const KEY = 'gestor_domains';
const CODE_RE = /^[A-Z0-9]{6,24}$/;

let cacheRaw = null;
let cacheParsed = [];

function normHost(h) {
    return String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
}

function sanitize(list) {
    if (!Array.isArray(list)) throw new Error('gestor_domains precisa ser uma lista');
    return list.map((e, i) => {
        const gestor = String((e && e.gestor) || '').trim().toLowerCase();
        if (!gestor) throw new Error(`item ${i}: gestor vazio`);
        const hosts = [...new Set((Array.isArray(e.hosts) ? e.hosts : []).map(normHost).filter(Boolean))];
        if (!hosts.length) throw new Error(`item ${i} (${gestor}): nenhum host`);
        const codes = {};
        for (const [de, para] of Object.entries(e.codes || {})) {
            const a = String(de).trim().toUpperCase();
            const b = String(para).trim().toUpperCase();
            if (!b) continue;
            if (!CODE_RE.test(a) || !CODE_RE.test(b)) throw new Error(`item ${i} (${gestor}): código inválido ${de} -> ${para}`);
            codes[a] = b;
        }
        return { gestor, nome: String(e.nome || gestor), hosts, codes };
    });
}

function list() {
    const raw = appSettings.get(KEY, '');
    if (raw === cacheRaw) return cacheParsed;
    cacheRaw = raw;
    try {
        cacheParsed = raw ? sanitize(JSON.parse(raw)) : [];
    } catch (e) {
        console.error('⚠️ gestor_domains inválido, ignorando:', e.message);
        cacheParsed = [];
    }
    return cacheParsed;
}

async function save(listIn) {
    const clean = sanitize(listIn);
    await appSettings.set(KEY, JSON.stringify(clean));
    return list();
}

function gestorForHost(host) {
    const h = normHost(host);
    if (!h) return null;
    return list().find((e) => e.hosts.includes(h)) || null;
}

function isGestorHost(host) {
    return !!gestorForHost(host);
}

function gestorForPlanCode(code) {
    const c = String(code || '').trim().toUpperCase();
    if (!c) return null;
    return list().find((e) => Object.values(e.codes).includes(c)) || null;
}

const reCache = new WeakMap();
function codeRegex(entry) {
    let re = reCache.get(entry);
    if (!re) {
        const keys = Object.keys(entry.codes);
        re = keys.length ? new RegExp(`\\b(${keys.join('|')})\\b`, 'g') : null;
        reCache.set(entry, re);
    }
    return re;
}

function swapCodes(entry, text) {
    const re = codeRegex(entry);
    if (!re) return text;
    return text.replace(re, (m) => entry.codes[m] || m);
}

module.exports = { KEY, list, save, gestorForHost, isGestorHost, gestorForPlanCode, swapCodes, normHost };
