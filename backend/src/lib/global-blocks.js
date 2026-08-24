/**
 * Blocklist global de visitantes/usuários.
 *
 * Fonte: tabela compartilhada `global_blocks` (mesmo Postgres do console).
 * Bloqueia por e-mail, IP e/ou telefone. Carregado em memória e revalidado
 * a cada REFRESH_MS para não bater no banco a cada request.
 *
 * Fail-open: se o banco falhar, NÃO derruba tráfego legítimo (retorna listas
 * vazias). O objetivo é barrar um abusador conhecido, não travar o site.
 */
const pool = require('../database');

const REFRESH_MS = 60 * 1000;

let cache = { at: 0, emails: new Set(), ips: new Set(), phones: new Set() };
let loading = null;

function normEmail(v) {
    return String(v || '').trim().toLowerCase();
}
function normPhone(v) {
    return String(v || '').replace(/[^0-9]/g, '');
}

async function load() {
    try {
        const r = await pool.queryRetry(
            `SELECT email, ip, phone FROM global_blocks WHERE active = true`
        );
        const emails = new Set();
        const ips = new Set();
        const phones = new Set();
        for (const row of r.rows) {
            if (row.email) emails.add(normEmail(row.email));
            if (row.ip) ips.add(String(row.ip).trim());
            if (row.phone) phones.add(normPhone(row.phone));
        }
        cache = { at: Date.now(), emails, ips, phones };
    } catch (e) {
        // Fail-open: mantém o cache anterior; se nunca carregou, listas vazias.
        cache.at = Date.now();
        if (process.env.NODE_ENV !== 'production') {
            console.warn('[global-blocks] load failed:', e.message);
        }
    }
    return cache;
}

async function ensureFresh() {
    if (Date.now() - cache.at < REFRESH_MS) return cache;
    if (!loading) loading = load().finally(() => { loading = null; });
    return loading;
}

function isEmailBlockedSync(email) {
    return cache.emails.has(normEmail(email));
}

/** Versão assíncrona (garante cache fresco antes de responder). */
async function isEmailBlocked(email) {
    await ensureFresh();
    return isEmailBlockedSync(email);
}
function isIpBlockedSync(ip) {
    return ip ? cache.ips.has(String(ip).trim()) : false;
}
function isPhoneBlockedSync(phone) {
    const p = normPhone(phone);
    return p ? cache.phones.has(p) : false;
}

/** Warm o cache no boot (não bloqueia). */
function warm() { void ensureFresh(); }

module.exports = {
    ensureFresh,
    isEmailBlocked,
    isEmailBlockedSync,
    isIpBlockedSync,
    isPhoneBlockedSync,
    normEmail,
    normPhone,
    warm,
    _cache: () => cache,
};
