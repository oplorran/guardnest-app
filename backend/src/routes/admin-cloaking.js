/**
 * Admin routes for cloaking system monitoring and control
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');

let cloakingMiddleware = null;

function setCloakingMiddleware(mw) {
    cloakingMiddleware = mw;
}

// GET /api/admin/cloaking — view status & stats
router.get('/', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }
    res.json(cloakingMiddleware.getStats());
});

// POST /api/admin/cloaking/toggle — enable/disable
router.post('/toggle', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }

    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'Body must include { enabled: true|false }' });
    }

    cloakingMiddleware.toggle(enabled);
    console.log(`🛡️ Cloaking ${enabled ? 'ENABLED' : 'DISABLED'} by admin`);
    res.json({ success: true, enabled });
});

// POST /api/admin/cloaking/reset — reset stats
router.post('/reset', authenticateToken, requireAdmin, (req, res) => {
    if (!cloakingMiddleware) {
        return res.json({ error: 'Cloaking middleware not initialized' });
    }

    cloakingMiddleware.resetStats();
    console.log('🛡️ Cloaking stats reset by admin');
    res.json({ success: true, message: 'Stats reset' });
});

// GET /api/admin/cloaking/history?days=30 — historic daily counters
router.get('/history', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    try {
        // Force a flush so today's bucket is up-to-date
        if (cloakingMiddleware && typeof cloakingMiddleware.flushNow === 'function') {
            try { await cloakingMiddleware.flushNow(); } catch {}
        }
        const r = await pool.query(`
            SELECT
                date::text AS date,
                allowed::int AS allowed,
                blocked::int AS blocked,
                bot_count::int AS bot_count,
                desktop_count::int AS desktop_count,
                country_count::int AS country_count
            FROM cloaking_daily_stats
            WHERE date >= CURRENT_DATE - ($1::int - 1)
            ORDER BY date ASC
        `, [days]);

        // Fill missing days with zeros so chart is contiguous
        const map = new Map(r.rows.map(row => [row.date, row]));
        const out = [];
        const today = new Date();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(today);
            d.setDate(today.getDate() - i);
            const iso = d.toISOString().slice(0, 10);
            out.push(map.get(iso) || {
                date: iso,
                allowed: 0,
                blocked: 0,
                bot_count: 0,
                desktop_count: 0,
                country_count: 0
            });
        }

        const totals = out.reduce((acc, row) => {
            acc.allowed += row.allowed;
            acc.blocked += row.blocked;
            acc.bot += row.bot_count;
            acc.desktop += row.desktop_count;
            acc.country += row.country_count;
            return acc;
        }, { allowed: 0, blocked: 0, bot: 0, desktop: 0, country: 0 });

        res.json({ days, history: out, totals });
    } catch (err) {
        console.error('cloaking/history error:', err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = { router, setCloakingMiddleware };
