'use strict';

/**
 * Provedor de validação: MillionVerifier (https://millionverifier.com).
 *
 * Alternativa ao ZeroBounce. Cadastro instantâneo, crédito liberado na hora
 * (sem "hold" antifraude), créditos não expiram. API single em tempo real.
 *
 * Usa o cache/regra compartilhados de email-validation-store.js.
 *
 * Config:
 *   MILLIONVERIFIER_API_KEY   chave da conta (sem ela, no-op).
 *   MILLIONVERIFIER_CONCURRENCY  chamadas simultâneas (default 5).
 */

const https = require('https');
const store = require('./email-validation-store');

const HOST = 'api.millionverifier.com';
const NAME = 'millionverifier';

function apiKey() {
    return (process.env.MILLIONVERIFIER_API_KEY || '').trim();
}

function isConfigured() {
    return apiKey().length > 0;
}

function concurrency() {
    const n = parseInt(process.env.MILLIONVERIFIER_CONCURRENCY || '5', 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : 5;
}

function httpGet(path) {
    return new Promise((resolve, reject) => {
        const req = https.request({ host: HOST, path, method: 'GET', timeout: 15000 }, (res) => {
            let chunks = '';
            res.on('data', (c) => { chunks += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(chunks || '{}') }); }
                catch (_) { resolve({ status: res.statusCode, json: {} }); }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(new Error('millionverifier timeout')); });
        req.end();
    });
}

// Normaliza o `result` do MillionVerifier pro vocabulário do store
// (valid/catch-all/unknown/invalid/do_not_mail).
function normalizeStatus(result) {
    switch (String(result || '').toLowerCase()) {
        case 'ok': return 'valid';
        case 'catch_all': return 'catch-all';
        case 'unknown': return 'unknown';
        case 'invalid': return 'invalid';
        case 'disposable': return 'do_not_mail';
        default: return null; // erro/desconhecido => não cacheia, tenta de novo depois
    }
}

// Checa saldo com uma validação-sonda barata? A API não tem endpoint de saldo
// simples, mas toda resposta traz `credits`. Guardamos o último saldo visto.
let lastCredits = null;
async function hasCredits() {
    if (!isConfigured()) return false;
    if (lastCredits === null) return true; // ainda não sabemos; deixa tentar
    return lastCredits > 0;
}

async function validateOne(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return { email: em, sendable: false, status: 'invalid', cached: false };
    const cached = await store.getCached(em);
    if (cached) return { email: em, sendable: cached.sendable, status: cached.status, cached: true };
    if (!isConfigured()) return { email: em, sendable: true, status: 'unchecked', cached: false };
    const path = `/api/v3/?api=${encodeURIComponent(apiKey())}&email=${encodeURIComponent(em)}&timeout=10`;
    let resp;
    try { resp = await httpGet(path); } catch (_) { return { email: em, sendable: true, status: 'error', cached: false }; }
    const j = resp.json || {};
    if (typeof j.credits === 'number') lastCredits = j.credits;
    if (j.error) return { email: em, sendable: true, status: 'error', error: j.error, cached: false };
    const status = normalizeStatus(j.result);
    if (!status) return { email: em, sendable: true, status: 'unknown', cached: false };
    const sendable = await store.cacheResult(em, status, j.subresult || j.result, NAME);
    return { email: em, sendable, status, cached: false };
}

async function mapLimit(items, limit, fn) {
    const out = [];
    let i = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) {
            const idx = i++;
            out[idx] = await fn(items[idx]);
        }
    });
    await Promise.all(workers);
    return out;
}

// Valida um lote via chamadas single em paralelo controlado. O orquestrador já
// mandou só os que não estão em cache.
async function validateBatch(emails) {
    const todo = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (todo.length === 0 || !isConfigured()) return { checked: 0, sendable: 0, notSendable: 0 };

    let checked = 0, ok = 0, bad = 0, creditProblem = false;
    await mapLimit(todo, concurrency(), async (em) => {
        if (creditProblem) return;
        const r = await validateOne(em);
        if (r.error && /credit/i.test(String(r.error))) { creditProblem = true; return; }
        if (r.cached) return;
        if (r.status === 'error' || r.status === 'unchecked') return; // não contabiliza erro
        checked += 1;
        if (r.sendable) ok += 1; else bad += 1;
    });
    return { checked, sendable: ok, notSendable: bad, ...(creditProblem ? { skipped: 'no_credits' } : {}) };
}

module.exports = {
    name: NAME,
    isConfigured,
    hasCredits,
    validateOne,
    validateBatch,
};
