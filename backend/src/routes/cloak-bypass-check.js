/**
 * O console pergunta aqui se o ?cb= ainda é o token vigente.
 * Não devolve o token. 204 se confere, 404 se não.
 */
const express = require('express');
const crypto = require('crypto');
const { current } = require('../services/cloak-bypass-token');

const router = express.Router();

router.post('/check', (req, res) => {
    const presented = String(req.get('x-cloak-bypass') || '');
    const token = String(current() || '');
    res.set('Cache-Control', 'no-store');
    if (!token || presented.length !== token.length || presented.length < 16) {
        return res.status(404).end();
    }
    const a = Buffer.from(presented);
    const b = Buffer.from(token);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(404).end();
    }
    return res.status(204).end();
});

module.exports = router;
