'use strict';

/**
 * Painel admin — entrega do acesso por WhatsApp (Z-API).
 * Status da instância + contadores (enviado/entregue/lido/falhou) + últimos envios.
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const zapi = require('../services/zapi-sender');
const log = require('../services/zapi-log');

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
        const [status, stats, recent] = await Promise.all([
            zapi.checkStatus().catch(() => ({ ok: false })),
            log.getStats(days).catch(() => ({})),
            log.getRecent(30).catch(() => []),
        ]);
        res.json({
            enabled: zapi.isEnabled(),
            configured: zapi.isConfigured(),
            instance: {
                ok: !!status.ok,
                connected: !!status.connected,
                smartphoneConnected: !!status.smartphoneConnected,
                reason: status.reason || null,
            },
            days,
            stats,
            recent,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
