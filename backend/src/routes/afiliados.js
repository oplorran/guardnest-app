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
const { desempenho, placar } = require('../services/afiliados-desempenho');

router.get('/api/links', async (req, res) => {
    // Dado de afiliado não vai pra cache de CDN nem de browser.
    res.set('Cache-Control', 'no-store');
    try {
        const out = await mapa.resolve(req.query.code, req.query.email);
        res.json(out);
    } catch (e) {
        console.error('[afiliados] /api/links falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

/**
 * GET /api/desempenho
 *
 * Quanto cada front vende e quanto paga de comissão, medido. É o que permite
 * ordenar os links pelo que dá dinheiro em vez de por idioma, e é agregado —
 * nenhum número aqui é de um afiliado específico, então serve a todos e pode
 * ficar em cache. Não é bloqueante pro painel: se falhar, os links continuam
 * saindo, só sem estatística.
 */
router.get('/api/desempenho', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const d = await desempenho();
        res.json(d ? { ok: true, ...d } : { ok: false, motivo: 'indisponivel' });
    } catch (e) {
        console.error('[afiliados] /api/desempenho falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

/**
 * GET /api/placar?code=…&email=…
 *
 * Números do próprio afiliado. Exige o par código + e-mail porque aqui, ao
 * contrário dos links, o que sai é faturamento: o código viaja dentro de todo
 * anúncio dele (?ref=), então liberar receita só com o código seria publicar
 * quanto cada afiliado ganha pra quem visse um anúncio. Herda o limitador de
 * /afiliados/api, que barra varredura.
 */
router.get('/api/placar', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const out = await placar({ codigo: req.query.code, email: req.query.email });
        res.json(out);
    } catch (e) {
        console.error('[afiliados] /api/placar falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

module.exports = router;
