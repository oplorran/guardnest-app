'use strict';

/**
 * GET /api/checkout/gateway?funil=&idioma=&slot=&aff=
 *
 * `slot` é o produto do funil (ex.: `up1`, `complete`). Também servido em
 * `/csc/api/...` e `/dfc/api/...`, porque os funis Next exportados rodam sob o
 * próprio prefixo e o domínio próprio do afiliado continua acertando.
 *
 * `url` volta só quando há escolha de gateway: é a URL daquele slot, ou a URL
 * única do gateway quando o slot não tem uma. Sem escolha, `gateway` é vazio e
 * a página mantém o link que já tinha.
 *
 * Código de afiliado é de uma plataforma e de mais nenhuma (`PPA...` só existe
 * na PerfectPay, o código Paggins só na Paggins), e o checkout da outra não
 * credita. Por isso o gateway segue a plataforma do código em `aff` — o painel
 * não pode forçar o afiliado Paggins para a CenterPag. Quando o funil só tem o
 * outro gateway, o código volta traduzido. `gateway_forcado` avisa que o código
 * venceu o painel, e o painel usa isso para sugerir trocar o gateway do funil.
 */

const svc = require('../services/checkout-por-funil');

async function handler(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
        const funil = String(req.query.funil || '').trim();
        const idioma = String(req.query.idioma || '').trim();
        const slot = String(req.query.slot || '').trim();
        const aff = String(req.query.aff || '').trim();
        const { gateway, aff: codigo, forcado } = await svc.resolver(funil, idioma, aff);
        res.json({
            ok: true,
            gateway,
            url: gateway ? svc.urlDe(funil, idioma, gateway, slot) : '',
            aff: codigo,
            gateway_forcado: forcado,
        });
    } catch (e) {
        res.status(500).json({ ok: false, erro: String(e && e.message || e) });
    }
}

module.exports = { handler };
