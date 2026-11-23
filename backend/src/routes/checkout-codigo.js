'use strict';

/**
 * GET /api/checkout/codigo?funil=&idioma=&aff=&destino=
 *
 * Recebe o código do afiliado que chegou na jornada e devolve:
 *
 *   { ok, plataforma, para, codigo, traduzido }
 *
 * `plataforma` é a do formato do código (`PPA...` = perfectpay, letras+dígito =
 * paggins, '' = não identifica). `para` é a plataforma de DESTINO — quem chama
 * manda a que o link do checkout dela pertence, ou o servidor usa a do código.
 *
 * `codigo` volta pronto para o parâmetro certo do destino: cru quando já é da
 * plataforma dele, traduzido quando o afiliado só tem conta na outra, e vazio
 * quando não há tradução possível (aí o afiliado cai no código original, que
 * pelo menos é o que ele divulgou).
 *
 * O front não precisa saber formato de código nem nome de parâmetro: só pede
 * aqui e põe o resultado no link que vai montar.
 */

const express = require('express');
const router = express.Router();
const tradutor = require('../services/codigo-do-gateway');

router.get('/api/checkout/codigo', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const bruto = String(req.query.aff || '').trim();
    const funil = String(req.query.funil || '').trim();
    const idioma = String(req.query.idioma || '').trim();
    const pedido = String(req.query.destino || '').trim().toLowerCase();

    if (!bruto) return res.json({ ok: true, plataforma: '', para: '', codigo: '', traduzido: false });

    const plataforma = tradutor.plataformaDoCodigo(bruto);
    const para = pedido === 'paggins' || pedido === 'perfectpay' ? pedido : plataforma;
    try {
        const codigo = para ? await tradutor.traduzir(bruto, para, { funil, idioma }) : bruto;
        res.json({
            ok: true,
            plataforma,
            para,
            codigo,
            // `traduzido` avisa que o código devolvido não é o que o afiliado
            // divulgou — o painel usa isso para explicar atribuição em funil
            // que não oferece a plataforma dele.
            traduzido: Boolean(codigo) && codigo.toUpperCase() !== bruto.toUpperCase(),
        });
    } catch (e) {
        res.json({ ok: true, plataforma, para, codigo: bruto, traduzido: false });
    }
});

module.exports = router;
