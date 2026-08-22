'use strict';

/**
 * Webhook do Resend (eventos de entrega). Para de "adivinhar" pelo painel:
 * aqui a gente recebe delivered / opened / clicked / bounced / complained de
 * verdade, grava em `resend_events` e, em bounce/reclamação, joga o e-mail em
 * `resend_suppressions` pra nunca mais mandar (protege a reputação).
 *
 * Montado ANTES do express.json() global (server.js) com express.raw, porque a
 * verificação de assinatura (Svix) precisa do corpo cru, byte a byte.
 *
 * Config:
 *   RESEND_WEBHOOK_SECRET   segredo "whsec_..." do endpoint (Resend > Webhooks).
 *                           Se ausente, aceita sem verificar (ok pra começar).
 */

const crypto = require('crypto');
const pool = require('../database');

let tableReady = false;
async function ensureTables() {
    if (tableReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_events (
        id BIGSERIAL PRIMARY KEY,
        event_type TEXT,
        email_id TEXT,
        email_to TEXT,
        subject TEXT,
        created_at TIMESTAMPTZ DEFAULT now(),
        raw JSONB
    )`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_resend_events_type_time ON resend_events (event_type, created_at DESC)`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_resend_events_to ON resend_events (lower(email_to))`).catch(() => {});
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_suppressions (
        email TEXT PRIMARY KEY,
        reason TEXT,
        created_at TIMESTAMPTZ DEFAULT now()
    )`).catch(() => {});
    tableReady = true;
}

// Verificação estilo Svix (o Resend usa Svix por baixo): HMAC-SHA256 de
// `${id}.${timestamp}.${body}` com a chave (parte base64 após "whsec_").
function verifySignature(secret, headers, rawBody) {
    try {
        const id = headers['svix-id'];
        const ts = headers['svix-timestamp'];
        const sigHeader = headers['svix-signature'];
        if (!id || !ts || !sigHeader) return false;
        const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
        const signed = `${id}.${ts}.${rawBody}`;
        const expected = crypto.createHmac('sha256', key).update(signed).digest('base64');
        return String(sigHeader).split(' ').some((part) => {
            const sig = part.includes(',') ? part.split(',')[1] : part;
            try {
                const a = Buffer.from(sig);
                const b = Buffer.from(expected);
                return a.length === b.length && crypto.timingSafeEqual(a, b);
            } catch (_) { return false; }
        });
    } catch (_) { return false; }
}

async function handler(req, res) {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8')
        : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
    const secret = process.env.RESEND_WEBHOOK_SECRET;
    if (secret && !verifySignature(secret, req.headers, raw)) {
        return res.status(401).json({ error: 'invalid_signature' });
    }
    let evt;
    try { evt = JSON.parse(raw); } catch (_) { return res.status(400).json({ error: 'bad_json' }); }

    // Responde rápido (o Resend espera 2xx em poucos segundos); grava em seguida.
    res.json({ ok: true });
    try {
        await ensureTables();
        const type = evt.type || '';
        const data = evt.data || {};
        const to = Array.isArray(data.to) ? data.to[0] : data.to;
        await pool.query(
            `INSERT INTO resend_events (event_type, email_id, email_to, subject, raw) VALUES ($1,$2,$3,$4,$5)`,
            [type, data.email_id || null, to || null, data.subject || null, evt],
        ).catch(() => {});
        // Bounce definitivo ou reclamação (spam) => suprimir pra sempre.
        if ((type === 'email.bounced' || type === 'email.complained') && to) {
            await pool.query(
                `INSERT INTO resend_suppressions (email, reason) VALUES (lower($1),$2)
                 ON CONFLICT (email) DO NOTHING`,
                [to, type],
            ).catch(() => {});
        }
    } catch (e) {
        console.error('resend webhook store error:', e.message);
    }
}

module.exports = { handler, ensureTables };
