/**
 * Admin routes for cloaking system monitoring and control
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');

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

module.exports = { router, setCloakingMiddleware };
