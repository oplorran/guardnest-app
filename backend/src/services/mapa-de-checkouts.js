'use strict';

/**
 * mapa-de-checkouts
 * =================
 *
 * Inventário, SÓ DE LEITURA, de qual checkout cada funil/idioma/produto usa
 * hoje. Nada aqui cadastra nem muda comportamento: serve para ver, no painel,
 * onde cada link aponta e qual parâmetro de afiliado aquele link aceita.
 *
 * A verdade vem do CÓDIGO, como sempre foi (constante no HTML/rota), e não de
 * tabela. Mexeu no link? Mexe aqui. Um teste
 * (`backend/test/mapa-de-checkouts.test.js`) falha se este mapa divergir dos
 * arquivos reais, para não virar documentação podre.
 *
 * `plataforma` é derivada do link por `plataforma-do-checkout`, nunca escrita à
 * mão — é a mesma conta que o checkout usa na hora de pôr o código.
 */

const fs = require('fs');
const path = require('path');
const plataformaDoCheckout = require('./plataforma-do-checkout');

/**
 * Ordem: funil → idioma → produto → link.
 * Produto `front` é a página de venda; os demais são o que ela vende.
 */
const MAPA = {
    whatsapp: {
        // Um arquivo por idioma. pt-iso/es-iso são variantes do mesmo produto.
        // EN: o front tem dois produtos (ver `front_produtor` abaixo).
        en: {
            front: { arquivo: 'perfectpay/ingles/cta-unified.html', procura: "window.checkoutCode = " },
            front_produtor: { padrao: 'https://paggins.com/checkout/d62ab072-3216-411d-b067-3cd3dd301078' },
        },
        es: { front: { arquivo: 'perfectpay/espanhol/cta-unified.html', procura: "window.checkoutCode = " } },
        'es-iso': { front: { arquivo: 'perfectpay/espanhol-iso/cta-unified.html', procura: "window.checkoutCode = " } },
        pt: { front: { arquivo: 'perfectpay/portugues/cta-unified.html', procura: "window.checkoutCode = " } },
        'pt-iso': { front: { arquivo: 'perfectpay/portugues-iso/cta-unified.html', procura: "window.checkoutCode = " } },
        fr: { front: { arquivo: 'perfectpay/frances/cta-unified.html', procura: "window.checkoutCode = " } },
        it: { front: { arquivo: 'perfectpay/italiano/cta-unified.html', procura: "window.checkoutCode = " } },
        de: { front: { arquivo: 'perfectpay/alemao/cta-unified.html', procura: "window.checkoutCode = " } },
    },

    instagram: {
        en: {
            // O front tem DOIS produtos: /aff usa o novo (6249a504…) e o funil
            // do produtor segue no antigo (9b224c54…). Ver `front_produtor`.
            front: { env: 'INSTA_CHECKOUT_URL_EN_COMPLETE', padrao: 'https://paggins.com/checkout/6249a504-b77c-4884-8b55-bb4a31a77c16' },
            basic: { env: 'INSTA_CHECKOUT_URL_EN_BASIC', padrao: 'https://paggins.com/checkout/6249a504-b77c-4884-8b55-bb4a31a77c16' },
            complete: { env: 'INSTA_CHECKOUT_URL_EN_COMPLETE', padrao: 'https://paggins.com/checkout/6249a504-b77c-4884-8b55-bb4a31a77c16' },
            front_produtor: { padrao: 'https://paggins.com/checkout/9b224c54-d64f-411a-930a-c607628d5de1' },
        },
        es: {
            front: { env: 'INSTA_CHECKOUT_URL_ES_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEEPO?upsell=true' },
            basic: { env: 'INSTA_CHECKOUT_URL_ES_BASIC', padrao: 'https://go.centerpag.com/PPU38CQEEPN?upsell=true' },
            complete: { env: 'INSTA_CHECKOUT_URL_ES_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEEPO?upsell=true' },
        },
        pt: {
            front: { env: 'INSTA_CHECKOUT_URL_PT_COMPLETE', padrao: 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true' },
            basic: { env: 'INSTA_CHECKOUT_URL_PT_BASIC', padrao: 'https://go.perfectpay.com.br/PPU38CQEIUL?upsell=true' },
            complete: { env: 'INSTA_CHECKOUT_URL_PT_COMPLETE', padrao: 'https://go.perfectpay.com.br/PPU38CQF1EA?upsell=true' },
        },
        fr: {
            front: { env: 'INSTA_CHECKOUT_URL_FR_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEF7K?upsell=true' },
            basic: { env: 'INSTA_CHECKOUT_URL_FR_BASIC', padrao: 'https://go.centerpag.com/PPU38CQEF7J?upsell=true' },
            complete: { env: 'INSTA_CHECKOUT_URL_FR_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEF7K?upsell=true' },
        },
        it: {
            front: { env: 'INSTA_CHECKOUT_URL_IT_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEINR?upsell=true' },
            basic: { env: 'INSTA_CHECKOUT_URL_IT_BASIC', padrao: 'https://go.centerpag.com/PPU38CQEINQ?upsell=true' },
            complete: { env: 'INSTA_CHECKOUT_URL_IT_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEINR?upsell=true' },
        },
        de: {
            front: { env: 'INSTA_CHECKOUT_URL_DE_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEIOF?upsell=true' },
            basic: { env: 'INSTA_CHECKOUT_URL_DE_BASIC', padrao: 'https://go.centerpag.com/PPU38CQEIOE?upsell=true' },
            complete: { env: 'INSTA_CHECKOUT_URL_DE_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQEIOF?upsell=true' },
        },
    },

    tinder: {
        en: {
            front: { env: 'TINDER_CHECKOUT_URL_EN_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQGCFB?upsell=true' },
            basic: { env: 'TINDER_CHECKOUT_URL_EN_BASIC', padrao: 'https://go.centerpag.com/PPU38CQGCF8?upsell=true' },
            complete: { env: 'TINDER_CHECKOUT_URL_EN_COMPLETE', padrao: 'https://go.centerpag.com/PPU38CQGCFB?upsell=true' },
            up1: { env: 'TINDER_UPSELL_URL_1', padrao: 'https://go.centerpag.com/PPU38CQGCFJ?upsell=true' },
            up2: { env: 'TINDER_UPSELL_URL_2', padrao: 'https://go.centerpag.com/PPU38CQGCFL?upsell=true' },
            up3: { env: 'TINDER_UPSELL_URL_3', padrao: 'https://go.centerpag.com/PPU38CQGCFN?upsell=true' },
            up4: { env: 'TINDER_UPSELL_URL_4', padrao: 'https://go.centerpag.com/PPU38CQGCFP?upsell=true' },
            up5: { env: 'TINDER_UPSELL_URL_5', padrao: 'https://go.centerpag.com/PPU38CQGFT?upsell=true' },
            up6: { env: 'TINDER_UPSELL_URL_6', padrao: 'https://go.centerpag.com/PPU38CQGCG0?upsell=true' },
            up7: { env: 'TINDER_UPSELL_URL_7', padrao: 'https://go.centerpag.com/PPU38CQGCG2?upsell=true' },
        },
    },

    snapchat: {
        en: {
            // Sem padrão no código: envio depende de SNAP_CHECKOUT_URL_EN_*.
            front: { env: 'SNAP_CHECKOUT_URL_EN_COMPLETE', padrao: '' },
            basic: { env: 'SNAP_CHECKOUT_URL_EN_BASIC', padrao: '' },
            complete: { env: 'SNAP_CHECKOUT_URL_EN_COMPLETE', padrao: '' },
            up1: { env: 'SNAP_UPSELL_URL_1', padrao: '' },
            up2: { env: 'SNAP_UPSELL_URL_2', padrao: '' },
            up3: { env: 'SNAP_UPSELL_URL_3', padrao: '' },
            up4: { env: 'SNAP_UPSELL_URL_4', padrao: '' },
            up5: { env: 'SNAP_UPSELL_URL_5', padrao: '' },
            up6: { env: 'SNAP_UPSELL_URL_6', padrao: '' },
            up7: { env: 'SNAP_UPSELL_URL_7', padrao: '' },
        },
    },

    cashclub: {
        en: {
            front: { arquivo: 'csc/lib/funnel.ts', procura: 'export const FRONT_CHECKOUT = ', literal: true },
            vip: { arquivo: 'csc/lib/funnel.ts', procura: 'export const VIP_CHECKOUT = ', literal: true },
            up1: { arquivo: 'csc/lib/funnel.ts', procura: 'export const UP1_ACCEPT = ', literal: true },
            up2: { arquivo: 'csc/lib/funnel.ts', procura: 'export const UP2_ACCEPT = ', literal: true },
            up3: { arquivo: 'csc/lib/funnel.ts', procura: 'export const UP3_ACCEPT = ', literal: true },
        },
    },

    vireon: {
        en: {
            front: { env: 'NEXT_PUBLIC_CHECKOUT_COMPLETE', padrao: 'https://paggins.com/checkout/de87df53-221e-4c0c-a8f7-e20e1340e57d' },
            complete: { env: 'NEXT_PUBLIC_CHECKOUT_COMPLETE', padrao: 'https://paggins.com/checkout/de87df53-221e-4c0c-a8f7-e20e1340e57d' },
            essential: { env: 'NEXT_PUBLIC_CHECKOUT_ESSENTIAL', padrao: 'https://go.centerpag.com/PPU38CQHQEG?upsell=true' },
            discount: { env: 'NEXT_PUBLIC_CHECKOUT_DISCOUNT', padrao: 'https://go.centerpag.com/PPU38CQHH9E' },
            up1: { env: 'NEXT_PUBLIC_CHECKOUT_UP1', padrao: 'https://api.paggins.com/offers/a69ba791-92a4-4b27-8eaa-2b1230ff2006/accept?offerProductId=07654fce-1beb-443e-a680-2e2af41e953f' },
            up2: { env: 'NEXT_PUBLIC_CHECKOUT_UP2', padrao: 'https://api.paggins.com/offers/7b0f4386-2644-485e-920b-0d21f9d595b4/accept?offerProductId=937e1228-41e1-4f2f-b475-9a51c154836c' },
            up3: { env: 'NEXT_PUBLIC_CHECKOUT_UP3', padrao: 'https://api.paggins.com/offers/af7ba53a-62ca-42bf-b08e-22e56e8405e6/accept?offerProductId=2f698fd3-121d-4ee5-bf22-ff30256e9e63' },
        },
    },
};

const RAIZ = path.join(__dirname, '..', '..', '..');

/** Valor de uma constante de arquivo (`= 'https://...'`); '' se não achar. */
function valorEmArquivo(rel, procura) {
    try {
        const txt = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
        const i = txt.indexOf(procura);
        if (i < 0) return '';
        const m = txt.slice(i + procura.length).match(/^\s*["']([^"']+)["']/);
        return m ? m[1] : '';
    } catch (_e) {
        return '';
    }
}

/**
 * Os HTMLs do WhatsApp não guardam a URL: guardam o CÓDIGO do produto
 * (`PPU38CQ7KHI`) ou a sentinela `PAGGINS`, que o próprio HTML resolve para o
 * link Paggins padrão. Aqui a mesma resolução é refeita para o mapa mostrar o
 * checkout que a página abre de fato.
 */
const SENTINELA_PAGGINS = 'PAGGINS';
const PAGGINS_PADRAO = 'https://paggins.com/checkout/96b2acbc-083a-4871-9595-d5cb59303ae0';
const HOST_PP = 'https://go.centerpag.com/';

function normalizarWhatsApp(valor) {
    const v = String(valor || '').trim();
    if (!v) return '';
    if (v.toUpperCase() === SENTINELA_PAGGINS) return PAGGINS_PADRAO;
    if (/^https?:\/\//i.test(v)) return v;
    return HOST_PP + v;
}

/** Uma linha do mapa, com origem do valor e plataforma derivada do link. */
function resolver(idFunil, idioma, produto, def) {
    let link = '';
    let origem = 'padrao-do-codigo';
    if (def.arquivo) {
        link = normalizarWhatsApp(valorEmArquivo(def.arquivo, def.procura));
        origem = def.arquivo;
    } else {
        const env = process.env[def.env];
        if (env) { link = String(env); origem = 'env ' + def.env; }
        else if (def.padrao) { link = def.padrao; }
        else { link = ''; origem = 'nao configurado (env ' + def.env + ')'; }
    }
    const plat = plataformaDoCheckout.plataforma(link);
    return {
        funil: idFunil,
        idioma,
        produto,
        link,
        origem,
        plataforma: plat || 'outro',
        parametro: plataformaDoCheckout.parametrosDe(link).join('+') || '-',
    };
}

/** Lista achatada de todas as linhas do mapa. */
function listar() {
    const out = [];
    for (const [idFunil, idiomas] of Object.entries(MAPA)) {
        for (const [idioma, produtos] of Object.entries(idiomas)) {
            for (const [produto, def] of Object.entries(produtos)) {
                out.push(resolver(idFunil, idioma, produto, def));
            }
        }
    }
    return out;
}

module.exports = { MAPA, listar };
