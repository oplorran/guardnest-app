'use strict';

/**
 * Provedor de validação: Bouncer (https://usebouncer.com).
 *
 * Alternativa ao ZeroBounce. Cadastro instantâneo, 100 créditos grátis, crédito
 * pago liberado na hora, GDPR. API single em tempo real (header x-api-key).
 *
 * Usa o cache/regra compartilhados de email-validation-store.js.
 *
 * Config:
 *   BOUNCER_API_KEY        chave da conta (sem ela, no-op).
 *   BOUNCER_CONCURRENCY    chamadas simultâneas (default 5).
 */

const https = require('https');
const store = require('./email-validation-store');

const HOST = 'api.usebouncer.com';
const NAME = 'bouncer';

function apiKey() {
    return (process.env.BOUNCER_API_KEY || '').trim();
}

function isConfigured() {
    return apiKey().length > 0;
}

function concurrency() {
    const n = parseInt(process.env.BOUNCER_CONCURRENCY || '5', 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : 5;
}

function httpGet(path) {
    return new Promise((resolve, reject) => {
        const req = https.request({
            host: HOST, path, method: 'GET',
            headers: { 'x-api-key': apiKey(), Accept: 'application/json' },
            timeout: 15000,
        }, (res) => {
            let chunks = '';
            res.on('data', (c) => { chunks += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, json: JSON.parse(chunks || '{}') }); }
                catch (_) { resolve({ status: res.statusCode, json: {} }); }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(new Error('bouncer timeout')); });
        req.end();
    });
}

// Normaliza o `status` do Bouncer pro vocabulário do store.
function normalizeStatus(status) {
    switch (String(status || '').toLowerCase()) {
        case 'deliverable': return 'valid';
        case 'undeliverable': return 'invalid';
        case 'risky': return 'unknown'; // catch-all/role/low-quality => sendável por padrão
        case 'unknown': return 'unknown';
        default: return null;
    }
}

let creditProblemUntil = 0;
async function hasCredits() {
    if (!isConfigured()) return false;
    return Date.now() > creditProblemUntil;
}

async function validateOne(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return { email: em, sendable: false, status: 'invalid', cached: false };
    const cached = await store.getCached(em);
    if (cached) return { email: em, sendable: cached.sendable, status: cached.status, cached: true };
    if (!isConfigured()) return { email: em, sendable: true, status: 'unchecked', cached: false };
    const path = `/v1.1/email/verify?email=${encodeURIComponent(em)}&timeout=10`;
    let resp;
    try { resp = await httpGet(path); } catch (_) { return { email: em, sendable: true, status: 'error', cached: false }; }
    if (resp.status === 401 || resp.status === 402 || resp.status === 429) {
        creditProblemUntil = Date.now() + 5 * 60 * 1000;
        return { email: em, sendable: true, status: 'error', error: 'no_credits_or_rate', cached: false };
    }
    const j = resp.json || {};
    const status = normalizeStatus(j.status);
    if (!status) return { email: em, sendable: true, status: 'unknown', cached: false };
    const sub = j.reason || (j.domain && j.domain.acceptAll ? 'catch-all' : null);
    const sendable = await store.cacheResult(em, status, sub, NAME);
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

async function validateBatch(emails) {
    const todo = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (todo.length === 0 || !isConfigured()) return { checked: 0, sendable: 0, notSendable: 0 };
    if (!(await hasCredits())) return { checked: 0, sendable: 0, notSendable: 0, skipped: 'no_credits' };

    let checked = 0, ok = 0, bad = 0, creditProblem = false;
    await mapLimit(todo, concurrency(), async (em) => {
        if (creditProblem) return;
        const r = await validateOne(em);
        if (r.error === 'no_credits_or_rate') { creditProblem = true; return; }
        if (r.cached) return;
        if (r.status === 'error' || r.status === 'unchecked') return;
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
