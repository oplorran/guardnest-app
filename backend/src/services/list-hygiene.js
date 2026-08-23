'use strict';

/**
 * Higiene de lista em background.
 *
 * Roda de tempos em tempos, pega e-mails da base que AINDA não foram validados
 * (não estão em `email_validation`), valida em lote no ZeroBounce e grava o
 * resultado no cache. Os disparos frios então já excluem automaticamente os
 * inválidos via blastGuard.hygieneClause().
 *
 * Prioriza leads recentes (são os primeiros a serem disparados). Respeita um
 * teto diário de validações (ZEROBOUNCE_DAILY_MAX) pra controlar custo.
 *
 * Sem ZEROBOUNCE_API_KEY, é no-op (não valida nada, não gasta).
 *
 * Config:
 *   ZEROBOUNCE_BATCH      quantos e-mails validar por tick (default 500).
 *   ZEROBOUNCE_GAP_MIN    intervalo entre ticks em minutos (default 10).
 *   ZEROBOUNCE_DAILY_MAX  teto de validações por dia (default 20000).
 */

const pool = require('../database');
const verifier = require('./email-verifier');

function batchSize() {
    const n = parseInt(process.env.ZEROBOUNCE_BATCH || '500', 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 2000) : 500;
}

function gapMin() {
    const n = parseInt(process.env.ZEROBOUNCE_GAP_MIN || '10', 10);
    return Number.isFinite(n) && n >= 1 ? n : 10;
}

// Validações já feitas hoje (pra respeitar o teto diário).
async function validatedToday() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n FROM email_validation WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date`,
    ).catch(() => ({ rows: [{ n: 0 }] }));
    return r.rows[0]?.n || 0;
}

// Pega e-mails ainda não validados da base fria. Une leads + insta_stalker_leads
// (as duas maiores fontes de disparo frio), prioriza os mais recentes e ignora
// quem já comprou (não faz sentido gastar validação com comprador).
async function pickUnvalidated(limit) {
    const sql = `
        WITH cand AS (
            SELECT LOWER(email) AS email, MAX(created_at) AS seen
            FROM leads
            WHERE email IS NOT NULL AND email <> '' AND position('@' in email) > 1
            GROUP BY 1
            UNION
            SELECT LOWER(email) AS email, MAX(created_at) AS seen
            FROM insta_stalker_leads
            WHERE email IS NOT NULL AND email <> '' AND position('@' in email) > 1
            GROUP BY 1
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        )
        SELECT c.email
        FROM cand c
        LEFT JOIN buyers b ON b.email = c.email
        LEFT JOIN email_validation ev ON ev.email = c.email
        WHERE b.email IS NULL AND ev.email IS NULL
        ORDER BY c.seen DESC NULLS LAST
        LIMIT ${parseInt(limit, 10)}`;
    const r = await pool.query(sql).catch((e) => {
        console.error('[hygiene] pickUnvalidated erro:', e.message);
        return { rows: [] };
    });
    return r.rows.map((x) => x.email);
}

async function runHygieneBatch() {
    if (!verifier.isConfigured()) return { skipped: 'no_api_key' };
    await verifier.ensureTable();
    const done = await validatedToday();
    const left = verifier.dailyMax() - done;
    if (left <= 0) return { skipped: 'daily_cap', done };
    const take = Math.min(batchSize(), left);
    const emails = await pickUnvalidated(take);
    if (emails.length === 0) return { checked: 0, note: 'nada novo pra validar' };
    const res = await verifier.validateBatch(emails);
    return res;
}

let running = false;
async function autoDriveHygiene() {
    if (running) return;
    running = true;
    try {
        const res = await runHygieneBatch();
        if (res && res.checked) {
            const by = res.byProvider ? ` [${Object.entries(res.byProvider).map(([k, v]) => `${k}:${v}`).join(', ')}]` : '';
            console.log(`[hygiene] validados ${res.checked} (ok=${res.sendable}, ruins=${res.notSendable})${by}`);
        } else if (res && res.skipped && res.skipped !== 'no_api_key') {
            console.log(`[hygiene] pausado: ${res.skipped}`);
        }
    } catch (e) {
        console.error('[hygiene] autoDrive erro:', e.message);
    } finally {
        running = false;
    }
}

function startAutoDrive() {
    if (!verifier.isConfigured()) {
        console.log('[hygiene] nenhum provedor de validação configurado — higiene de lista inativa');
        return;
    }
    const providers = verifier.activeProviders().map((p) => p.name).join(', ');
    const ms = gapMin() * 60 * 1000;
    console.log(`[hygiene] validação de lista ativa (${providers}): lote ${batchSize()} a cada ${gapMin()}min (teto ${verifier.dailyMax()}/dia)`);
    setInterval(autoDriveHygiene, ms);
    setTimeout(autoDriveHygiene, 15000);
}

module.exports = { runHygieneBatch, autoDriveHygiene, startAutoDrive };
