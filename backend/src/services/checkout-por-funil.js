'use strict';

/**
 * checkout-por-funil
 * ==================
 *
 * Resolve o código de afiliado para o checkout de um funil/idioma.
 *
 * O checkout em si NÃO é mais escolhido no painel: cada funil tem o link no
 * próprio código (HTML/rota/constante) e nada aqui troca esse link. O que sobra
 * é a atribuição, que tem duas regras:
 *
 *   1. o código é de uma plataforma e de mais nenhuma (`PPA...` só existe na
 *      PerfectPay, código Paggins só na Paggins) — o checkout da outra não o
 *      credita;
 *   2. o parâmetro que carrega o código é decidido pelo HOST do link do funil:
 *      Paggins lê `aff`, PerfectPay lê `ref`/`src` (ver
 *      `plataforma-do-checkout`).
 *
 * Então:
 *   - o funil tem a plataforma do código → manda o código CRU (o afiliado é
 *     creditado no checkout dele);
 *   - o funil só tem a outra → manda o código TRADUZIDO (é a única forma de
 *     atribuir; sem isso a venda entra como tráfego do produtor);
 *   - sem código → nada.
 *
 * Funil/idioma e `resolver` continuam existindo porque os fronts ainda pedem a
 * situação do checkout ao servidor (idioma, produto, e qual link usar).
 */

const links = require('./links-do-funil');

const GATEWAYS = ['perfectpay', 'paggins'];
const IDIOMAS = ['en', 'es', 'pt', 'fr', 'it', 'de'];

// Funis e seus produtos, para o backend montar a resposta de cada página.
const FUNIS = [
    { id: 'whatsapp', nome: 'WhatsApp Detective' },
    {
        id: 'instagram',
        nome: 'Instagram Stalker',
        slots: [
            { id: 'basic', nome: 'Plano básico' },
            { id: 'complete', nome: 'Plano completo' },
        ],
    },
    {
        id: 'tinder',
        nome: 'Tinder Spy',
        slots: [
            { id: 'basic', nome: 'Plano básico' },
            { id: 'complete', nome: 'Plano completo' },
        ],
    },
    {
        id: 'snapchat',
        nome: 'Snapchat Stalker',
        slots: [
            { id: 'basic', nome: 'Plano básico' },
            { id: 'complete', nome: 'Plano completo' },
        ],
    },
    { id: 'cashclub', nome: 'Cash Club' },
    {
        id: 'vireon',
        nome: 'Vireon Protocol',
        slots: [
            { id: 'complete', nome: 'Complete' },
            { id: 'essential', nome: 'Essential' },
            { id: 'discount', nome: 'Oferta de saída' },
            { id: 'up1', nome: 'Upsell 1' },
            { id: 'up2', nome: 'Upsell 2' },
            { id: 'up3', nome: 'Upsell 3' },
            { id: 'up4', nome: 'Upsell 4' },
            { id: 'up5', nome: 'Upsell 5' },
            { id: 'up6', nome: 'Upsell 6' },
            { id: 'up7', nome: 'Upsell 7' },
        ],
    },
];
const IDS = FUNIS.map((f) => f.id);

function normFunil(f) {
    const v = String(f || '').trim().toLowerCase();
    return IDS.includes(v) ? v : '';
}

function normGateway(g) {
    const v = String(g || '').trim().toLowerCase();
    if (v === 'pp' || v === 'perfect' || v === 'centerpag') return 'perfectpay';
    if (v === 'pag') return 'paggins';
    return GATEWAYS.includes(v) ? v : '';
}

/** Plataforma dona do formato do código, ou '' quando não identifica. */
function donoDoCodigo(codigo) {
    const c = String(codigo || '').trim().toUpperCase();
    if (/^PPA[0-9A-Z]{3,}$/.test(c)) return 'perfectpay';
    if (/^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/.test(c)) return 'paggins';
    return '';
}

/**
 * Situação para o código do afiliado: `{ gateway, aff }`.
 *
 * `gateway` é a plataforma do checkout que deve ser usado — o idioma tem a
 * plataforma do código, então é ela; senão é a que o idioma tem e o código vai
 * traduzido. `aff` é o código pronto para ir no link (cru ou traduzido).
 */
async function resolver(funil, idioma, codigoBruto) {
    const codigo = String(codigoBruto || '').trim();
    const padrao = links.padraoDoIdioma(funil, idioma);
    const tem = links.plataformas(funil, idioma);
    if (!codigo) return { gateway: padrao, aff: '', forcado: false };

    const dono = donoDoCodigo(codigo);
    if (!dono) return { gateway: padrao, aff: codigo, forcado: false };
    // O idioma tem a plataforma do código: manda cru, no checkout dele.
    if (tem[dono]) return { gateway: dono, aff: codigo, forcado: false };

    // Só tem a outra: o código precisa ser traduzido para ela.
    try {
        const tradutor = require('./codigo-do-gateway');
        return { gateway: padrao, aff: await tradutor.traduzir(codigo, padrao, { funil, idioma }), forcado: true };
    } catch (_e) {
        return { gateway: padrao, aff: codigo, forcado: true };
    }
}

/** Versão síncrona de `resolver` sem tradução (quem já sabe a plataforma). */
function gatewayPara(funil, idioma, codigo) {
    const padrao = links.padraoDoIdioma(funil, idioma);
    const tem = links.plataformas(funil, idioma);
    const dono = donoDoCodigo(codigo);
    if (dono && tem[dono]) return { gateway: dono, forcado: false, dono };
    return { gateway: padrao, forcado: false, dono };
}

/** Plataforma do link padrão do funil/idioma ('' = funil desconhecido). */
function gatewayDe(funil, idioma) {
    return links.padraoDoIdioma(funil, idioma);
}

/**
 * URL do checkout no painel. O painel não guarda mais URL, então é sempre '' —
 * as páginas caem no link que já têm no código. Mantido porque as rotas dos
 * funis ainda perguntam (`urlDe(...) || link do código`).
 */
function urlDe() {
    return '';
}

/** Mantido para compatibilidade: o painel não guarda mais nada, nada a listar. */
function listar() {
    return FUNIS.map(({ id }) => ({ funil: id, coringa: null, idiomas: {} }));
}

/** Catálogo de funis/produtos (o painel usa para montar respostas). */
function opcoes() {
    return { gateways: GATEWAYS, idiomas: IDIOMAS, funis: FUNIS };
}

/** No-op: o painel não grava mais nada. Mantido para o POST do admin não quebrar. */
async function salvar() {
    return listar();
}

module.exports = {
    GATEWAYS, IDIOMAS, FUNIS, FUNIS_IDS: IDS,
    gatewayDe, gatewayPara, resolver, urlDe, listar, opcoes, salvar, normFunil, normGateway, donoDoCodigo,
};
