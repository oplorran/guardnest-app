'use strict';

/**
 * Orquestrador de validação de e-mail (multi-provedor com fallback em cadeia).
 *
 * Provedores suportados: ZeroBounce, MillionVerifier, Bouncer. Todos gravam no
 * MESMO cache (email_validation), então um e-mail validado por qualquer um nunca
 * é revalidado.
 *
 * Fallback em cadeia: cada tick, filtra quem já está em cache e passa o resto pro
 * 1º provedor com crédito; o que sobrar (erro/sem crédito) vai pro próximo. Assim:
 *   - Enquanto o ZeroBounce está travado, o MillionVerifier/Bouncer assume sozinho.
 *   - Quando o ZeroBounce voltar, ele valida a maior parte e o outro cobre o resto.
 *
 * Ordem: EMAIL_VERIFY_PROVIDERS (ex: "millionverifier,zerobounce") ou, se vazio,
 * a ordem padrão abaixo — sempre filtrando só os que têm API key.
 */

const store = require('./email-validation-store');
const zerobounce = require('./zerobounce');
const millionverifier = require('./millionverifier');
const bouncer = require('./bouncer');

const ALL = { zerobounce, millionverifier, bouncer };
const DEFAULT_ORDER = ['zerobounce', 'millionverifier', 'bouncer'];

function order() {
    const raw = (process.env.EMAIL_VERIFY_PROVIDERS || '').trim().toLowerCase();
    if (!raw) return DEFAULT_ORDER;
    const names = raw.split(',').map((s) => s.trim()).filter((s) => ALL[s]);
    // acrescenta os que ficaram de fora, na ordem padrão
    for (const n of DEFAULT_ORDER) if (!names.includes(n)) names.push(n);
    return names;
}

function activeProviders() {
    return order().map((n) => ALL[n]).filter((p) => p && p.isConfigured());
}

function isConfigured() {
    return activeProviders().length > 0;
}

async function providerStatus() {
    const out = [];
    for (const n of order()) {
        const p = ALL[n];
        const configured = p.isConfigured();
        let credits = null;
        if (configured && typeof p.hasCredits === 'function') {
            try { credits = await p.hasCredits(); } catch (_) { credits = null; }
        }
        out.push({ name: n, configured, hasCredits: credits });
    }
    return out;
}

async function validateOne(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return { email: em, sendable: false, status: 'invalid' };
    const cached = await store.getCached(em);
    if (cached) return { email: em, sendable: cached.sendable, status: cached.status, cached: true, provider: cached.provider };
    for (const p of activeProviders()) {
        try {
            const r = await p.validateOne(em);
            if (r && !r.error && r.status !== 'error' && r.status !== 'unchecked') {
                return { ...r, provider: p.name };
            }
        } catch (_) { /* tenta o próximo */ }
    }
    return { email: em, sendable: true, status: 'unchecked' };
}

// Valida um lote encadeando provedores. Retorna { checked, sendable, notSendable, byProvider }.
async function validateBatch(emails) {
    await store.ensureTable();
    let todo = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (todo.length === 0) return { checked: 0, sendable: 0, notSendable: 0, byProvider: {} };
    // remove já cacheados
    const known = await store.cachedSet(todo);
    todo = todo.filter((e) => !known.has(e));
    if (todo.length === 0) return { checked: 0, sendable: 0, notSendable: 0, byProvider: {} };

    const providers = activeProviders();
    if (providers.length === 0) return { checked: 0, sendable: 0, notSendable: 0, byProvider: {}, skipped: 'no_provider' };

    let checked = 0, ok = 0, bad = 0;
    const byProvider = {};
    for (const p of providers) {
        if (todo.length === 0) break;
        if (typeof p.hasCredits === 'function' && !(await p.hasCredits())) continue;
        let res;
        try { res = await p.validateBatch(todo); } catch (_) { continue; }
        if (res && res.checked) {
            checked += res.checked; ok += res.sendable; bad += res.notSendable;
            byProvider[p.name] = res.checked;
        }
        // recomputa o que ainda falta (o que este provedor gravou saiu do todo)
        const nowKnown = await store.cachedSet(todo);
        todo = todo.filter((e) => !nowKnown.has(e));
    }
    return { checked, sendable: ok, notSendable: bad, byProvider };
}

module.exports = {
    isConfigured,
    activeProviders,
    providerStatus,
    validateOne,
    validateBatch,
    ensureTable: store.ensureTable,
    dailyMax: store.dailyMax,
    validatedToday: store.validatedToday,
};
