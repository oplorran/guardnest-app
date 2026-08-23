'use strict';

/**
 * Provedor de validação: ZeroBounce.
 *
 * Usa o cache/regra compartilhados de email-validation-store.js. Sem
 * ZEROBOUNCE_API_KEY, isConfigured()=false (no-op, não gasta nada).
 *
 * Interface de provedor (usada pelo orquestrador email-verifier.js):
 *   name, isConfigured(), hasCredits(), validateOne(email), validateBatch(emails)
 *
 * Config:
 *   ZEROBOUNCE_API_KEY   chave da conta.
 */

const https = require('https');
const store = require('./email-validation-store');

const API_HOST = 'api.zerobounce.net';
const BULK_HOST = 'bulkapi.zerobounce.net';

const NAME = 'zerobounce';

function apiKey() {
    return (process.env.ZEROBOUNCE_API_KEY || '').trim();
}

function isConfigured() {
    return apiKey().length > 0;
}

function httpJson({ host, path, method = 'GET', body = null }) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const req = https.request({
            host, path, method,
            headers: {
                'Content-Type': 'application/json',
                ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
            },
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
        req.on('timeout', () => { req.destroy(new Error('zerobounce timeout')); });
        if (data) req.write(data);
        req.end();
    });
}

// Checa saldo de créditos (cacheado por alguns minutos). ZeroBounce devolve -1
// quando a conta não tem créditos liberados. Evita disparar bulk à toa.
let creditsCache = { at: 0, credits: null };
async function hasCredits() {
    if (!isConfigured()) return false;
    const now = Date.now();
    if (now - creditsCache.at < 5 * 60 * 1000 && creditsCache.credits !== null) {
        return creditsCache.credits > 0;
    }
    try {
        const { json } = await httpJson({ host: API_HOST, path: `/v2/getcredits?api_key=${encodeURIComponent(apiKey())}` });
        const c = parseInt(json.Credits ?? json.credits ?? '-1', 10);
        creditsCache = { at: now, credits: Number.isFinite(c) ? c : -1 };
        return creditsCache.credits > 0;
    } catch (_) {
        creditsCache = { at: now, credits: -1 };
        return false;
    }
}

async function validateOne(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return { email: em, sendable: false, status: 'invalid', cached: false };
    const cached = await store.getCached(em);
    if (cached) return { email: em, sendable: cached.sendable, status: cached.status, cached: true };
    if (!isConfigured()) return { email: em, sendable: true, status: 'unchecked', cached: false };
    const path = `/v2/validate?api_key=${encodeURIComponent(apiKey())}&email=${encodeURIComponent(em)}&ip_address=`;
    const { json } = await httpJson({ host: API_HOST, path });
    const status = json.status || 'unknown';
    const sendable = await store.cacheResult(em, status, json.sub_status, NAME);
    return { email: em, sendable, status, cached: false };
}

// Valida um lote (bulk API, até 100 por chamada). O orquestrador já mandou só os
// que não estão em cache. Se estiver sem crédito, retorna checked:0 (nada é
// gravado) pra que outro provedor assuma.
async function validateBatch(emails) {
    const todo = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (todo.length === 0 || !isConfigured()) return { checked: 0, sendable: 0, notSendable: 0 };
    if (!(await hasCredits())) return { checked: 0, sendable: 0, notSendable: 0, skipped: 'no_credits' };

    let checked = 0, ok = 0, bad = 0;
    for (let i = 0; i < todo.length; i += 100) {
        const slice = todo.slice(i, i + 100);
        const body = { api_key: apiKey(), email_batch: slice.map((e) => ({ email_address: e, ip_address: '' })) };
        let resp;
        try { resp = await httpJson({ host: BULK_HOST, path: '/v2/validatebatch', method: 'POST', body }); }
        catch (_) { continue; }
        const rows = (resp.json && resp.json.email_batch) || [];
        for (const r of rows) {
            const em = String(r.address || r.email_address || '').trim().toLowerCase();
            if (!em) continue;
            const sendable = await store.cacheResult(em, r.status, r.sub_status, NAME);
            checked += 1;
            if (sendable) ok += 1; else bad += 1;
        }
    }
    return { checked, sendable: ok, notSendable: bad };
}

module.exports = {
    name: NAME,
    isConfigured,
    hasCredits,
    validateOne,
    validateBatch,
    // compat com imports antigos:
    ensureTable: store.ensureTable,
    isSendableStatus: store.isSendableStatus,
    dailyMax: store.dailyMax,
};
