/**
 * Admin routes for Google Ads cloaking system
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');

let googleCloakingMiddleware = null;

function setGoogleCloakingMiddleware(mw) {
    googleCloakingMiddleware = mw;
}

// GET /api/admin/cloaking-google — view status & stats
router.get('/', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }
    res.json(googleCloakingMiddleware.getStats());
});

// POST /api/admin/cloaking-google/toggle — enable/disable
router.post('/toggle', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    const { enabled } = req.body;
    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'Body must include { enabled: true|false }' });
    }

    googleCloakingMiddleware.toggle(enabled);
    console.log(`🎯 Google Cloaking ${enabled ? 'ENABLED' : 'DISABLED'} by admin`);
    res.json({ success: true, enabled });
});

// POST /api/admin/cloaking-google/passthrough — set passthrough rate
router.post('/passthrough', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    const { rate } = req.body;
    if (typeof rate !== 'number' || rate < 0 || rate > 1) {
        return res.status(400).json({ error: 'rate must be a number between 0 and 1' });
    }

    googleCloakingMiddleware.setPassthroughRate(rate);
    console.log(`🎯 Google Cloaking passthrough rate set to ${(rate * 100).toFixed(0)}%`);
    res.json({ success: true, rate });
});

// POST /api/admin/cloaking-google/delay — set redirect delay
router.post('/delay', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    const { delay } = req.body;
    if (typeof delay !== 'number' || delay < 0 || delay > 30000) {
        return res.status(400).json({ error: 'delay must be a number between 0 and 30000 (ms)' });
    }

    googleCloakingMiddleware.setRedirectDelay(delay);
    console.log(`🎯 Google Cloaking redirect delay set to ${delay}ms`);
    res.json({ success: true, delay });
});

// POST /api/admin/cloaking-google/bridge — toggle bridge page
router.post('/bridge', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    const { useBridge } = req.body;
    if (typeof useBridge !== 'boolean') {
        return res.status(400).json({ error: 'Body must include { useBridge: true|false }' });
    }

    googleCloakingMiddleware.setUseBridgePage(useBridge);
    console.log(`🎯 Google Cloaking bridge page ${useBridge ? 'ENABLED' : 'DISABLED'}`);
    res.json({ success: true, useBridge });
});

// POST /api/admin/cloaking-google/bridge-config — update bridge page config
router.post('/bridge-config', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    const { title, description, buttonText, delay } = req.body;
    const config = {};
    if (title) config.title = String(title).substring(0, 100);
    if (description) config.description = String(description).substring(0, 300);
    if (buttonText) config.buttonText = String(buttonText).substring(0, 50);
    if (typeof delay === 'number') config.delay = Math.max(0, Math.min(30, delay));

    googleCloakingMiddleware.setBridgeConfig(config);
    console.log(`🎯 Google Cloaking bridge config updated`);
    res.json({ success: true, bridgeConfig: googleCloakingMiddleware.getBridgeConfig() });
});

// POST /api/admin/cloaking-google/reset — reset stats
router.post('/reset', authenticateToken, requireAdmin, (req, res) => {
    if (!googleCloakingMiddleware) {
        return res.json({ error: 'Google cloaking middleware not initialized' });
    }

    googleCloakingMiddleware.resetStats();
    console.log('🎯 Google Cloaking stats reset by admin');
    res.json({ success: true, message: 'Stats reset' });
});

module.exports = { router, setGoogleCloakingMiddleware };
