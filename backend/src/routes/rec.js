'use strict';

/**
 * rec.js — GRAVAÇÃO DE SESSÃO (self-hosted, estilo Clarity/FullStory)
 * ==================================================================
 * Recebe os chunks de eventos do rrweb gravados no cliente e guarda em
 * session_recordings. Público (chamado do funil). Blindado:
 *  - só aceita host do produtor (zapstalker.com) — igual ao painel de funil;
 *  - limita tamanho do chunk; mascaramento de inputs é feito no cliente;
 *  - retenção automática (apaga gravações antigas) pra não estourar o banco.
 * O player/admin fica em admin-campaign-intel (reusa a auth de slug/admin).
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');

let _ready = false;
async function ensureTable() {
    if (_ready) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS session_recordings (
            id BIGSERIAL PRIMARY KEY,
            session_id TEXT NOT NULL,
            visitor_id TEXT,
            funnel TEXT,
            lang TEXT,
            host TEXT,
            page_url TEXT,
            seq INT DEFAULT 0,
            events JSONB,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_rec_session ON session_recordings(session_id);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_rec_created ON session_recordings(created_at DESC);`);
    _ready = true;
}

const REC_RETENTION_DAYS = parseInt(process.env.REC_RETENTION_DAYS || '10', 10);
let _lastPrune = 0;
async function maybePrune() {
    const now = Date.now();
    if (now - _lastPrune < 6 * 60 * 60 * 1000) return; // no máx. 1x a cada 6h
    _lastPrune = now;
    try { await pool.query(`DELETE FROM session_recordings WHERE created_at < NOW() - ($1||' days')::interval`, [String(REC_RETENTION_DAYS)]); } catch (e) {}
}

function hostOf(u) { try { return new URL(u).host.toLowerCase(); } catch (e) { return ''; } }

// ── INGEST (público; chamado pelo zspy-rec.js no funil) ──
router.post('/chunk', async (req, res) => {
    try {
        await ensureTable();
        const b = req.body || {};
        const sid = b.session_id, events = b.events;
        if (!sid || !Array.isArray(events) || !events.length) return res.status(400).json({ ok: false });

        const host = hostOf(b.page_url);
        if (!/(^|\.)zapstalker\.com$/i.test(host)) return res.json({ ok: true, skipped: 'host' });

        const payload = JSON.stringify(events);
        if (payload.length > 11000000) return res.json({ ok: true, skipped: 'size' }); // ~11MB (cabe o FullSnapshot)

        await pool.query(
            `INSERT INTO session_recordings (session_id, visitor_id, funnel, lang, host, page_url, seq, events)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
            [
                String(sid).slice(0, 80),
                String(b.visitor_id || '').slice(0, 80),
                String(b.funnel || '').slice(0, 40),
                String(b.lang || '').slice(0, 5),
                host,
                String(b.page_url || '').slice(0, 500),
                parseInt(b.seq, 10) || 0,
                payload,
            ]
        );
        maybePrune();
        res.json({ ok: true });
    } catch (e) {
        console.error('rec/chunk error:', e.message);
        res.status(500).json({ ok: false });
    }
});

module.exports = router;
