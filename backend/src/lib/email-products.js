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

// Papel da página -> toque (define o preço/plano). Decisão 09/set (por preço):
// cada página mantém o preço que já exibe; recovery/offer = $37 (email2),
// lastchance/unlock = $27 (email3), expired = $17 (email4), full = $47 (email1).
const ROLE_TOUCH = { full: 1, recovery: 2, offer: 2, lastchance: 3, unlock: 3, coupon: 3, expired: 4 };

// Códigos ANTIGOS (produto COM afiliação) por funil/idioma/papel. Servem só pra
// traduzir old->new dentro do buildCheckoutUrl SEM tocar em cada handleCheckout().
// WhatsApp. EN/ES são os que disparam e-mail hoje; FR/IT/DE ficam prontos (o
// e-mail deles ainda não dispara) mapeando o basic $37 -> email2.
// SÓ EN/ES: são os que disparam e-mail e têm escada real de preço (offer/last/
// expired em códigos distintos). FR/IT/DE reusam UM código pra vários papéis e
// não disparam e-mail — mapeá-los aqui colidiria e poderia desviar tráfego de
// ANÚNCIO pro produto-de-email. Ficam prontos em PLANS/waConfig pra quando as
// esteiras FR/IT/DE existirem (aí o funil precisa virar escada de verdade).
const OLD_WPP = {
    en: { recovery: 'PPU38CQIJ6Q', offer: 'PPU38CQ848Q', lastchance: 'PPU38CQ848R', expired: 'PPU38CQ85IH', unlock: 'PPU38CQE3JJ' },
    es: { recovery: 'PPU38CQ82HJ', offer: 'PPU38CQ848T', lastchance: 'PPU38CQ848U', expired: 'PPU38CQ85II' },
};

// Instagram NÃO tem página de recovery/remarketing: os toques 1/2 do
// blast_insta_recovery mandam o lead de volta ao FUNIL (cta.html -> checkout.js),
// cujo produto tem afiliação. Pro tráfego de e-mail (utm_medium=email) o
// checkout.js troca o código do funil pelo produto sem-afiliado:
//   basic ($37)    -> email2 ($37) — bate com o preço exibido no funil
//   complete ($67) -> email1 ($47) — cobra menos que o exibido (sem chargeback)
// Anúncio (utm_medium=cpc/paid) NUNCA entra nessa troca. SÓ EN/ES disparam e-mail.
const OLD_INSTA = {
    en: { basic: 'PPU38CQIJ6L', complete: 'PPU38CQIKC2' },
    es: { basic: 'PPU38CQEEPN', complete: 'PPU38CQEEPO' },
    fr: { basic: 'PPU38CQEF7J', complete: 'PPU38CQEF7K' },
    it: { basic: 'PPU38CQEINQ', complete: 'PPU38CQEINR' },
    de: { basic: 'PPU38CQEIOE', complete: 'PPU38CQEIOF' },
};
const INSTA_ROLE_TOUCH = { basic: 2, complete: 1 };

// Código do plano novo (bare, sem URL) por funil/idioma/papel. Override por env:
// EMAIL_CODE_<FUNIL>_<LANG>_<N> (ex: EMAIL_CODE_WPP_EN_2). Retorna null se não houver.
function planCode(funil, lang, roleOrTouch) {
    const f = String(funil || '').toLowerCase();
    const l = String(lang || '').toLowerCase();
    const n = typeof roleOrTouch === 'number' ? roleOrTouch : ROLE_TOUCH[String(roleOrTouch || '').toLowerCase()];
    if (!n) return null;
    const ov = (process.env[`EMAIL_CODE_${f.toUpperCase()}_${l.toUpperCase()}_${n}`] || '').trim();
    if (ov) return ov;
    return (PLANS[f] && PLANS[f][l] && PLANS[f][l][n]) || null;
}

// Mapa { CODIGO_ANTIGO(upper): codigo_novo } do WhatsApp — consumido pelo
// buildCheckoutUrl das páginas de remarketing pra trocar sem editar cada chamada.
function waOldToNew() {
    const map = {};
    for (const l of Object.keys(OLD_WPP)) {
        for (const role of Object.keys(OLD_WPP[l])) {
            const oldc = OLD_WPP[l][role];
            const neu = planCode('wpp', l, role);
            if (oldc && neu) map[oldc.toUpperCase()] = neu;
        }
    }
    return map;
}

// Códigos novos por idioma/papel — pro endpoint /api/wa/checkout-config e pro
// override do TIER_CONFIG das páginas recovery.
function waConfig() {
    const out = {};
    for (const l of Object.keys(OLD_WPP)) {
        out[l] = {};
        for (const role of Object.keys(ROLE_TOUCH)) {
            const c = planCode('wpp', l, role);
            if (c) out[l][role] = c;
        }
    }
    return out;
}

// Mapa { CODIGO_FUNIL(upper): codigo_novo } do Instagram — consumido pelo
// checkout.js do funil pra trocar o produto SÓ no tráfego de e-mail.
function instaOldToNew() {
    const map = {};
    for (const l of Object.keys(OLD_INSTA)) {
        for (const role of Object.keys(OLD_INSTA[l])) {
            const oldc = OLD_INSTA[l][role];
            const neu = planCode('insta', l, INSTA_ROLE_TOUCH[role]);
            if (oldc && neu) map[oldc.toUpperCase()] = neu;
        }
    }
    return map;
}

// Códigos novos por idioma/papel (basic/complete) — pro /api/insta/checkout-config.
function instaConfig() {
    const out = {};
    for (const l of Object.keys(OLD_INSTA)) {
        out[l] = {};
        for (const role of Object.keys(INSTA_ROLE_TOUCH)) {
            const c = planCode('insta', l, INSTA_ROLE_TOUCH[role]);
            if (c) out[l][role] = c;
        }
    }
    return out;
}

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
    ROLE_TOUCH,
    isEmailProductCode,
    checkoutLink,
    planCode,
    waOldToNew,
    waConfig,
    instaOldToNew,
    instaConfig,
    allProductCodes: () => [...ALL_PRODUCT_CODES],
};
