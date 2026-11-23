'use strict';

/**
 * GET /api/admin/checkout-mapa
 *
 * Lista, SÓ DE LEITURA, qual checkout cada funil/idioma/produto usa hoje — front
 * e upsells, incluindo Cash Club e Vireon. Nada aqui cadastra: o link continua
 * vindo do código, e o parâmetro de afiliado é derivado do próprio link
 * (`paggins.com` → `aff`; `centerpag`/`perfectpay` → `ref+src`).
 *
 * Serve para conferir duas coisas: se o link é o que devia ser, e se o
 * parâmetro que vai receber o código do afiliado é o certo para aquele link.
 */

const express = require('express');
const router = express.Router();
const mapa = require('../services/mapa-de-checkouts');

router.get('/api/admin/checkout-mapa', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const linhas = mapa.listar();
        const resumo = {};
        for (const l of linhas) resumo[l.plataforma] = (resumo[l.plataforma] || 0) + 1;
        res.json({
            ok: true,
            total: linhas.length,
            resumo,
            // `outro` = link vazio ou host fora das processadoras.
            semLink: linhas.filter((l) => !l.link).length,
            linhas,
        });
    } catch (e) {
        res.status(500).json({ ok: false, erro: String((e && e.message) || e) });
    }
});

module.exports = router;
