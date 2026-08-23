'use strict';

/**
 * Store compartilhado de validação de e-mail.
 *
 * Um único cache (`email_validation`) e uma única regra de "sendável" servem
 * para TODOS os provedores (ZeroBounce, MillionVerifier, Bouncer, ...). Cada
 * e-mail é validado UMA vez e o resultado fica gravado — nunca gasta crédito
 * duas vezes com o mesmo endereço, não importa qual provedor validou.
 *
 * Os disparos frios excluem os inválidos via blastGuard.hygieneClause(), que lê
 * `sendable = false` desta tabela.
 *
 * Config (aceita nomes genéricos e mantém compat com os antigos do ZeroBounce):
 *   EMAIL_VERIFY_SENDABLE / ZEROBOUNCE_SENDABLE   status aceitos (default valid,catch-all,unknown)
 *   EMAIL_VERIFY_DAILY_MAX / ZEROBOUNCE_DAILY_MAX teto de validações/dia (default 20000)
 */

const pool = require('../database');

const DEFAULT_SENDABLE = 'valid,catch-all,unknown';

function sendableStatuses() {
    const raw = (process.env.EMAIL_VERIFY_SENDABLE || process.env.ZEROBOUNCE_SENDABLE || DEFAULT_SENDABLE).toLowerCase();
    return new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
}

function isSendableStatus(status) {
    return sendableStatuses().has(String(status || '').toLowerCase());
}

function dailyMax() {
    const raw = process.env.EMAIL_VERIFY_DAILY_MAX || process.env.ZEROBOUNCE_DAILY_MAX || '20000';
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 20000;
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
    await pool.query(`ALTER TABLE email_validation ADD COLUMN IF NOT EXISTS provider TEXT`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_email_validation_sendable
        ON email_validation (sendable) WHERE sendable = false`).catch(() => {});
    tableReady = true;
}

// Grava um resultado no cache. `status` já normalizado (valid/invalid/catch-all/
// unknown/do_not_mail/...). Retorna o boolean sendable calculado.
async function cacheResult(email, status, subStatus, provider) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return false;
    const sendable = isSendableStatus(status);
    await ensureTable();
    await pool.query(
        `INSERT INTO email_validation (email, status, sub_status, sendable, provider, checked_at)
         VALUES ($1,$2,$3,$4,$5, now())
         ON CONFLICT (email) DO UPDATE
           SET status=$2, sub_status=$3, sendable=$4, provider=$5, checked_at=now()`,
        [em, status || null, subStatus || null, sendable, provider || null],
    ).catch(() => {});
    return sendable;
}

async function getCached(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return null;
    await ensureTable();
    const c = await pool.query(
        'SELECT status, sub_status, sendable, provider FROM email_validation WHERE email=$1', [em],
    ).catch(() => null);
    return c && c.rows[0] ? c.rows[0] : null;
}

// Recebe uma lista de e-mails (já normalizados) e devolve o Set dos que já estão
// no cache — pra pular quem já foi validado por qualquer provedor.
async function cachedSet(emails) {
    const uniq = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (uniq.length === 0) return new Set();
    await ensureTable();
    const r = await pool.query(
        `SELECT email FROM email_validation WHERE email = ANY($1::text[])`, [uniq],
    ).catch(() => ({ rows: [] }));
    return new Set(r.rows.map((x) => x.email));
}

async function validatedToday() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n FROM email_validation WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date`,
    ).catch(() => ({ rows: [{ n: 0 }] }));
    return r.rows[0]?.n || 0;
}

module.exports = {
    sendableStatuses,
    isSendableStatus,
    dailyMax,
    ensureTable,
    cacheResult,
    getCached,
    cachedSet,
    validatedToday,
};
