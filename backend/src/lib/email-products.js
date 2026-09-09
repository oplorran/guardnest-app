'use strict';

/**
 * Fonte ÚNICA dos produtos "sem afiliado" criados só pra disparo de e-mail.
 *
 * POR QUE EXISTE
 * O cookie de afiliação roubava a venda que vinha dos nossos e-mails. Estes
 * produtos têm afiliação DESLIGADA e são vendidos EXCLUSIVAMENTE por e-mail —
 * então "venda destes produtos" == "comprador de e-mail". É esse fato que o
 * /api/upsell-mode usa pra forçar a página black (esconde preço, recusa vira
 * compra): exige uma venda real de um destes produtos, coisa que revisor do
 * Facebook não consegue produzir.
 *
 * ESCADA PADRÃO (decisão 09/set): mesma pra TODO funil e idioma.
 *   email1 = $47 (cheio) · email2 = $37 (oferta) · email3 = $27 (última) · email4 = $17 (piso)
 *
 * Códigos podem ser sobrescritos por env (ver checkoutLink) — os defaults aqui
 * são o que o produto tem hoje no PerfectPay, pra funcionar sem depender de env.
 */

const BASE = 'https://go.centerpag.com/';

// product.code do PerfectPay (raw_data->'product'->>'code'). 10 produtos.
const PRODUCT_CODES = {
    wpp:   { en: 'PPPBFDCG', es: 'PPPBFDCH', fr: 'PPPBFDCI', it: 'PPPBFDCJ', de: 'PPPBFDCK' },
    insta: { en: 'PPPBFDCL', es: 'PPPBFDCM', fr: 'PPPBFDCN', it: 'PPPBFDCO', de: 'PPPBFDCQ' },
};

// plan.code por funil/idioma/toque (1..4). Preço = PRICES[toque].
const PLANS = {
    wpp: {
        en: { 1: 'PPU38CQG10O', 2: 'PPU38CQG10R', 3: 'PPU38CQG10S', 4: 'PPU38CQG10T' },
        es: { 1: 'PPU38CQG114', 2: 'PPU38CQG117', 3: 'PPU38CQG118', 4: 'PPU38CQG11A' },
        fr: { 1: 'PPU38CQG11E', 2: 'PPU38CQG11G', 3: 'PPU38CQG11F', 4: 'PPU38CQG13Q' },
        it: { 1: 'PPU38CQG11I', 2: 'PPU38CQG11J', 3: 'PPU38CQG13O', 4: 'PPU38CQG13P' },
        de: { 1: 'PPU38CQG11L', 2: 'PPU38CQG11M', 3: 'PPU38CQG13M', 4: 'PPU38CQG13N' },
    },
    insta: {
        en: { 1: 'PPU38CQG11O', 2: 'PPU38CQG11Q', 3: 'PPU38CQG11P', 4: 'PPU38CQG11R' },
        es: { 1: 'PPU38CQG11T', 2: 'PPU38CQG11U', 3: 'PPU38CQG13E', 4: 'PPU38CQG13F' },
        fr: { 1: 'PPU38CQG121', 2: 'PPU38CQG122', 3: 'PPU38CQG13C', 4: 'PPU38CQG13D' },
        it: { 1: 'PPU38CQG126', 2: 'PPU38CQG127', 3: 'PPU38CQG124', 4: 'PPU38CQG125' },
        de: { 1: 'PPU38CQG12A', 2: 'PPU38CQG12C', 3: 'PPU38CQG12B', 4: 'PPU38CQG12D' },
    },
};

const PRICES = { 1: 47, 2: 37, 3: 27, 4: 17 };

// Conjunto dos 10 product.code (upper) — usado pelo upsell-mode.
const ALL_PRODUCT_CODES = new Set(
    [...Object.values(PRODUCT_CODES.wpp), ...Object.values(PRODUCT_CODES.insta)]
        .map((c) => c.toUpperCase())
);
// Permite ADICIONAR códigos por env sem editar código (CSV).
for (const c of String(process.env.EMAIL_PRODUCT_CODES || '').split(',')) {
    const t = c.trim().toUpperCase();
    if (t) ALL_PRODUCT_CODES.add(t);
}

function isEmailProductCode(code) {
    return ALL_PRODUCT_CODES.has(String(code || '').trim().toUpperCase());
}

/**
 * Link de checkout do toque, com override por env.
 * Env por funil/idioma/toque: EMAIL_CK_<FUNIL>_<LANG>_<N> (ex: EMAIL_CK_WPP_EN_1).
 * Se a env trouxer só o código (PPU...) monta a URL; se trouxer URL completa, usa.
 * Sempre garante ?upsell=true (1-clique do upsell reaproveita o cartão).
 */
function checkoutLink(funil, lang, toque) {
    const f = String(funil || '').toLowerCase();
    const l = String(lang || '').toLowerCase();
    const n = Number(toque);
    const envKey = `EMAIL_CK_${f.toUpperCase()}_${l.toUpperCase()}_${n}`;
    const override = (process.env[envKey] || '').trim();
    let code = (PLANS[f] && PLANS[f][l] && PLANS[f][l][n]) || null;

    let url;
    if (override) {
        url = /^https?:\/\//i.test(override) ? override : BASE + override;
    } else if (code) {
        url = BASE + code;
    } else {
        return null;
    }
    // garante upsell=true
    if (!/[?&]upsell=true\b/.test(url)) {
        url += (url.indexOf('?') === -1 ? '?' : '&') + 'upsell=true';
    }
    return url;
}

module.exports = {
    PRODUCT_CODES,
    PLANS,
    PRICES,
    isEmailProductCode,
    checkoutLink,
    allProductCodes: () => [...ALL_PRODUCT_CODES],
};
