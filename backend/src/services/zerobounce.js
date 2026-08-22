'use strict';

/**
 * Higiene de lista via ZeroBounce.
 *
 * Objetivo: validar e-mails ANTES de disparar (principalmente disparo frio) pra
 * evitar bounce. Num domínio novo em aquecimento (xaistalkers.com), um bounce
 * alto queima a reputação de vez — a validação evita o PRIMEIRO bounce, que é o
 * que mais protege o domínio.
 *
 * Como funciona:
 *   - Cada e-mail é validado UMA vez e o resultado fica em cache (`email_validation`),
 *     pra nunca gastar crédito duas vezes com o mesmo endereço.
 *   - Status "sendável" (valid/catch-all/unknown por padrão) => pode disparar.
 *     Status ruim (invalid/spamtrap/abuse/do_not_mail) => sendable=false, sai da
 *     audiência via blastGuard.hygieneClause().
 *
 * Config:
 *   ZEROBOUNCE_API_KEY        chave da conta (sem ela, tudo é no-op: nada muda).
 *   ZEROBOUNCE_SENDABLE       lista de status aceitos (default: valid,catch-all,unknown).
 *   ZEROBOUNCE_DAILY_MAX      teto de validações por dia (default: 20000).
 */

const https = require('https');
const pool = require('../database');

const API_HOST = 'api.zerobounce.net';
const BULK_HOST = 'bulkapi.zerobounce.net';

const DEFAULT_SENDABLE = 'valid,catch-all,unknown';

function apiKey() {
    return (process.env.ZEROBOUNCE_API_KEY || '').trim();
}

function isConfigured() {
    return apiKey().length > 0;
}

function sendableStatuses() {
    const raw = (process.env.ZEROBOUNCE_SENDABLE || DEFAULT_SENDABLE).toLowerCase();
    return new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
}

function dailyMax() {
    const n = parseInt(process.env.ZEROBOUNCE_DAILY_MAX || '20000', 10);
    return Number.isFinite(n) && n > 0 ? n : 20000;
}

function isSendableStatus(status) {
    return sendableStatuses().has(String(status || '').toLowerCase());
}

let tableReady = false;
async function ensureTable() {
    if (tableReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS email_validation (
        email TEXT PRIMARY KEY,
        status TEXT,
        sub_status TEXT,
        sendable BOOLEAN NOT NULL DEFAULT true,
        checked_at TIMESTAMPTZ DEFAULT now()
    )`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_email_validation_sendable
        ON email_validation (sendable) WHERE sendable = false`).catch(() => {});
    tableReady = true;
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

// Grava um resultado no cache. `status` cru do ZeroBounce.
async function cacheResult(email, status, subStatus) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return;
    const sendable = isSendableStatus(status);
    await ensureTable();
    await pool.query(
        `INSERT INTO email_validation (email, status, sub_status, sendable, checked_at)
         VALUES ($1,$2,$3,$4, now())
         ON CONFLICT (email) DO UPDATE
           SET status=$2, sub_status=$3, sendable=$4, checked_at=now()`,
        [em, status || null, subStatus || null, sendable],
    ).catch(() => {});
    return sendable;
}

// Valida 1 e-mail (usa cache; só chama a API se não estiver em cache).
async function validateOne(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return { email: em, sendable: false, status: 'invalid', cached: false };
    await ensureTable();
    const c = await pool.query('SELECT status, sub_status, sendable FROM email_validation WHERE email=$1', [em]).catch(() => null);
    if (c && c.rows[0]) {
        return { email: em, sendable: c.rows[0].sendable, status: c.rows[0].status, cached: true };
    }
    if (!isConfigured()) return { email: em, sendable: true, status: 'unchecked', cached: false };
    const path = `/v2/validate?api_key=${encodeURIComponent(apiKey())}&email=${encodeURIComponent(em)}&ip_address=`;
    const { json } = await httpJson({ host: API_HOST, path });
    const status = json.status || 'unknown';
    const sendable = await cacheResult(em, status, json.sub_status);
    return { email: em, sendable, status, cached: false };
}

// Valida um lote (bulk API, até 100 por chamada). `emails` = array de strings.
// Só chama a API pros que ainda não estão em cache. Retorna { checked, sendable, notSendable }.
async function validateBatch(emails) {
    await ensureTable();
    const uniq = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (uniq.length === 0) return { checked: 0, sendable: 0, notSendable: 0 };
    // Descarta os já cacheados.
    const cached = await pool.query(
        `SELECT email FROM email_validation WHERE email = ANY($1::text[])`, [uniq],
    ).catch(() => ({ rows: [] }));
    const known = new Set(cached.rows.map((r) => r.email));
    const todo = uniq.filter((e) => !known.has(e));
    if (todo.length === 0 || !isConfigured()) return { checked: 0, sendable: 0, notSendable: 0 };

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
            const sendable = await cacheResult(em, r.status, r.sub_status);
            checked += 1;
            if (sendable) ok += 1; else bad += 1;
        }
    }
    return { checked, sendable: ok, notSendable: bad };
}

module.exports = {
    isConfigured,
    ensureTable,
    validateOne,
    validateBatch,
    isSendableStatus,
    dailyMax,
};
