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
    // Flags de fricção pré-computadas no ingest → consulta vira instantânea
    // (antes o painel varria events::text de TODAS as sessões = 15-20s).
    await pool.query(`ALTER TABLE session_recordings ADD COLUMN IF NOT EXISTS has_rage BOOLEAN;`);
    await pool.query(`ALTER TABLE session_recordings ADD COLUMN IF NOT EXISTS has_error BOOLEAN;`);
    // has_app_error = erro de JS ACIONÁVEL (nosso), excluindo ruído de WebView/terceiros.
    await pool.query(`ALTER TABLE session_recordings ADD COLUMN IF NOT EXISTS has_app_error BOOLEAN;`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_rec_error ON session_recordings(created_at DESC) WHERE has_error;`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_rec_rage ON session_recordings(created_at DESC) WHERE has_rage;`);
    _ready = true;
    // (sem backfill: reescrever todas as linhas com o JSON gigante travava o banco.
    //  As flags são preenchidas no ingest; sessões antigas ficam como false.)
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

        const hasRage = payload.indexOf('rage_click') >= 0;
        const hasError = payload.indexOf('js_error') >= 0;
        // erro ACIONÁVEL (nosso): js_error cujo texto NÃO é ruído de WebView/terceiro.
        let hasAppError = false;
        if (hasError) {
            const NOISE = /(Java object is gone|Script error|postMessage|ResizeObserver loop)/i;
            for (let k = 0; k < events.length; k++) {
                const ev = events[k];
                if (ev && ev.type === 5 && ev.data && ev.data.tag === 'js_error') {
                    const mm = (ev.data.payload && ev.data.payload.msg) || '';
                    if (mm && !NOISE.test(mm)) { hasAppError = true; break; }
                }
            }
        }
        await pool.query(
            `INSERT INTO session_recordings (session_id, visitor_id, funnel, lang, host, page_url, seq, events, has_rage, has_error, has_app_error)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)`,
            [
                String(sid).slice(0, 80),
                String(b.visitor_id || '').slice(0, 80),
                String(b.funnel || '').slice(0, 40),
                String(b.lang || '').slice(0, 5),
                host,
                String(b.page_url || '').slice(0, 500),
                parseInt(b.seq, 10) || 0,
                payload,
                hasRage,
                hasError,
                hasAppError,
            ]
        );
        maybePrune();
        res.json({ ok: true });
    } catch (e) {
        console.error('rec/chunk error:', e.message);
        res.status(500).json({ ok: false });
    }
});

// ── PERFORMANCE (LCP/FCP/load) — tabela leve, agregação barata ──
let _perfReady = false;
async function ensurePerfTable() {
    if (_perfReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS session_perf (
            id BIGSERIAL PRIMARY KEY,
            visitor_id TEXT, funnel TEXT, lang TEXT, host TEXT, page TEXT, device TEXT,
            lcp INT, fcp INT, dcl INT, load INT, ttfb INT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_perf_created ON session_perf(created_at DESC);`);
    _perfReady = true;
}
router.post('/perf', async (req, res) => {
    try {
        await ensurePerfTable();
        const b = req.body || {};
        const host = hostOf(b.page_url);
        if (!/(^|\.)zapstalker\.com$/i.test(host)) return res.json({ ok: true, skipped: 'host' });
        const ua = String(req.headers['user-agent'] || '');
        const device = /iphone|ipad/i.test(ua) ? 'iPhone/iOS' : (/android/i.test(ua) ? 'Android' : (/windows|macintosh|mac os|linux/i.test(ua) ? 'Desktop' : 'Outro'));
        const page = String(b.page_url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0].slice(0, 120);
        const n = (x) => { const v = parseInt(x, 10); return (isFinite(v) && v >= 0 && v < 600000) ? v : null; };
        await pool.query(
            `INSERT INTO session_perf (visitor_id, funnel, lang, host, page, device, lcp, fcp, dcl, load, ttfb)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [String(b.visitor_id || '').slice(0, 80), String(b.funnel || '').slice(0, 40), String(b.lang || '').slice(0, 5), host, page, device,
             n(b.lcp), n(b.fcp), n(b.dcl), n(b.load), n(b.ttfb)]
        );
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false }); }
});

module.exports = router;
