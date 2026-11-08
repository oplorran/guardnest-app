'use strict';

/**
 * Painel AO VIVO — quem está no funil agora (todos os domínios/funis).
 *
 *  GET /ao-vivo, /tracking            página (public/painel-aovivo.html)
 *  GET /api/admin/live/snapshot       foto do momento (JWT de gestor ou admin)
 *
 * Os dados vêm de src/lib/live-presence.js (memória). Mesma senha de gestor
 * dos outros painéis (/api/slug-auth → role slug_manager).
 */

const express = require('express');
const path = require('path');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const presence = require('../lib/live-presence');

function requireSlugOrAdmin(req, res, next) {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'slug_manager')) return next();
    return res.status(403).json({ error: 'Acesso negado' });
}

function servePanel(_req, res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, '..', '..', 'public', 'painel-aovivo.html'));
}
router.get('/ao-vivo', servePanel);
router.get('/tracking', servePanel);

// Painel 3D (globo + inteligência). Mesma senha/snapshot; convive com o 2D.
function servePanel3D(_req, res) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, '..', '..', 'public', 'painel-aovivo-3d.html'));
}
router.get('/ao-vivo-3d', servePanel3D);
router.get('/tracking-3d', servePanel3D);

router.get('/api/admin/live/snapshot', authenticateToken, requireSlugOrAdmin, (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(presence.snapshot());
});

module.exports = router;
