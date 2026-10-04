'use strict';

/**
 * Registro dos envios de acesso por WhatsApp (Z-API) + status por mensagem.
 *
 * Cada envio vira uma linha em zapi_sends (status inicial SENT). O webhook de
 * status do Z-API atualiza pra RECEIVED/READ/FAILED pelo message_id. É o que
 * alimenta o painel admin ("📲 WhatsApp Acesso") pra você ver se está chegando.
 */
const pool = require('../database');

let _ready = false;
async function ensureTable() {
    if (_ready) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS zapi_sends (
            message_id text PRIMARY KEY,
            phone      text,
            email      text,
            kind       text NOT NULL DEFAULT 'access',
            status     text NOT NULL DEFAULT 'SENT',
            sent_at    timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    `).catch((e) => console.error('[zapi-log] tabela:', e.message));
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_zapi_sends_sent_at ON zapi_sends (sent_at DESC)`).catch(() => {});
    _ready = true;
}

async function recordSend({ messageId, phone, email, kind }) {
    if (!messageId) return;
    try {
        await ensureTable();
        await pool.query(`
            INSERT INTO zapi_sends (message_id, phone, email, kind, status, sent_at, updated_at)
            VALUES ($1, $2, $3, $4, 'SENT', now(), now())
            ON CONFLICT (message_id) DO NOTHING
        `, [String(messageId), phone || null, email || null, kind || 'access']);
    } catch (e) { /* log não derruba envio */ }
}

// Ordem de progressão — não deixa um status "mais fraco" sobrescrever um mais forte.
const RANK = { SENT: 1, RECEIVED: 2, DELIVERED: 2, READ: 3, PLAYED: 3, FAILED: 9 };
async function updateStatus(messageId, status) {
    if (!messageId || !status) return;
    const s = String(status).toUpperCase();
    try {
        await ensureTable();
        // FAILED sempre grava; demais só avançam.
        if (s === 'FAILED') {
            await pool.query(`UPDATE zapi_sends SET status='FAILED', updated_at=now() WHERE message_id=$1`, [String(messageId)]);
        } else {
            await pool.query(`
                UPDATE zapi_sends SET status=$2, updated_at=now()
                 WHERE message_id=$1
                   AND COALESCE(($3::int), 0) > COALESCE((CASE status WHEN 'READ' THEN 3 WHEN 'PLAYED' THEN 3 WHEN 'RECEIVED' THEN 2 WHEN 'DELIVERED' THEN 2 WHEN 'SENT' THEN 1 ELSE 0 END), 0)
            `, [String(messageId), s, RANK[s] || 0]);
        }
    } catch (e) { /* idem */ }
}

async function getStats(days) {
    const n = Math.min(90, Math.max(1, Number(days) || 7));
    await ensureTable();
    const r = await pool.query(`
        SELECT
          count(*)::int total,
          count(*) FILTER (WHERE status IN ('RECEIVED','DELIVERED','READ','PLAYED'))::int entregues,
          count(*) FILTER (WHERE status IN ('READ','PLAYED'))::int lidos,
          count(*) FILTER (WHERE status='FAILED')::int falhas,
          count(*) FILTER (WHERE status='SENT')::int so_enviados
        FROM zapi_sends
        WHERE sent_at > now() - ($1 || ' days')::interval
    `, [String(n)]).catch(() => ({ rows: [{}] }));
    return r.rows[0] || {};
}

async function getRecent(limit) {
    const n = Math.min(100, Math.max(1, Number(limit) || 30));
    await ensureTable();
    const r = await pool.query(`
        SELECT message_id, phone, email, kind, status, sent_at, updated_at
        FROM zapi_sends ORDER BY sent_at DESC LIMIT $1
    `, [n]).catch(() => ({ rows: [] }));
    return r.rows;
}

module.exports = { ensureTable, recordSend, updateStatus, getStats, getRecent };
