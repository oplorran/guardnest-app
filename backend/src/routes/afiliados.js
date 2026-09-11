'use strict';

/**
 * Resolução de código do painel /afiliados.
 *
 * Fica montado DENTRO de /afiliados, depois do afiliadosGate, então herda o
 * mesmo portão da página — sem cookie válido não responde. Isso importa porque
 * antes os 1.319 códigos vinham dentro do HTML: quem passasse do portão uma vez
 * levava a lista inteira embora. Aqui só sai o afiliado do código perguntado.
 */

const express = require('express');
const router = express.Router();
const mapa = require('../services/afiliados-mapa');

router.get('/api/links', async (req, res) => {
    // Dado de afiliado não vai pra cache de CDN nem de browser.
    res.set('Cache-Control', 'no-store');
    try {
        const out = await mapa.resolve(req.query.code);
        res.json(out);
    } catch (e) {
        console.error('[afiliados] /api/links falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

module.exports = router;
