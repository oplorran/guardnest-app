'use strict';

/**
 * Recarga de créditos do console NÃO é venda de funil.
 * Não deve disparar Pixel/CAPI/Google Purchase nem ir para o pixel Gram.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * POR QUE ESTE MÓDULO ANCORA EM CÓDIGO, NÃO EM NOME
 *
 * Em 29/ago a PerfectPay trocou o formato do postback. No formato antigo os
 * campos vinham em português na raiz (`Produto`, `Plano`, `CódigoTransação`) e
 * `body.product` não existia — então o handler lia `productCode = null` e
 * `productName = 'Unknown Product'`, este detector não tinha o que casar, e a
 * venda de crédito seguia pelo caminho de funil e era GRAVADA por acidente.
 * Quando o formato moderno entrou (com `product.code`), o detector passou a
 * funcionar como desenhado — e o desenho encerrava antes do INSERT. Resultado:
 * 498 vendas aprovadas e US$ 22 mil sumiram do painel em 6 dias sem um único
 * erro em log, porque nada tinha "quebrado" (ver 20440136).
 *
 * A lição não é sobre aquele formato específico: é que a decisão dependia de
 * texto que muda por fora do nosso controle. Renomear um produto na PerfectPay
 * mudava o comportamento do backend em silêncio. Hoje 100% dos postbacks ao
 * vivo trazem `product.code` e `plan.code` (medido: 4.517 de 4.517), então o
 * código é sinal confiável e é ele que decide.
 *
 * O nome CONTINUA valendo, mas só como rede para produto novo que ainda não
 * está aqui — e quando ele é o único sinal, `classifica()` devolve
 * `porNome: true` para o chamador registrar em log. Assim um produto novo ou
 * renomeado aparece, em vez de mudar o comportamento sem ninguém ver.
 *
 * COMO CADASTRAR PRODUTO DE CRÉDITO NOVO: rode
 *   node _scripts/_credito-codigos.js
 * que lê os postbacks reais e aponta o que está entrando só pelo nome.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ── Códigos de PRODUTO (PPP…) ────────────────────────────────────────────────
// O que a PerfectPay manda em `product.code`. Um produto agrupa vários planos.
// PPPBF78R (PT "Créditos Gram Espião") faltava aqui e era pego só pelo nome —
// o `credit-funnel-report.js` mantinha uma lista paralela por causa disso.
const CREDIT_PRODUCT_CODES = String(process.env.CONSOLE_CREDIT_PRODUCT_CODES
    || 'PPPBF78L,PPPBF78P,PPPBF78R')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

// Escada 1-clique pós-recarga (cu1–cu7), família "Console Boost".
const CREDIT_UPSELL_PRODUCT_CODES = [
    'PPPBFB5D', 'PPPBFB5E', 'PPPBFB5F', 'PPPBFB5G',
    'PPPBFB5H', 'PPPBFB5I', 'PPPBFB5J',
];

// ── Códigos de PLANO (PPL…) ──────────────────────────────────────────────────
// `plan.code`. É o nível mais granular (pacote de crédito / passo do upsell).
const CREDIT_PLAN_CODES = [
    // Recarga internacional ("Gram Detect credits" / "Spy App Credits")
    'PPLQQQ46H', 'PPLQQQ46I', 'PPLQQQ46J', 'PPLQQQ46K', 'PPLQQQ4GE',
    // Recarga PT ("Créditos Gram Espião")
    'PPLQQQ4FM', 'PPLQQQ4FO', 'PPLQQQ5CK', 'PPLQQQ5CL',
    // Escada Console Boost cu1→cu7
    'PPLQQQARP', 'PPLQQQARQ', 'PPLQQQARR', 'PPLQQQARS',
    'PPLQQQART', 'PPLQQQARU', 'PPLQQQARV',
];

// Só a escada, para separar upsell de recarga sem depender do nome.
const CREDIT_UPSELL_PLAN_CODES = [
    'PPLQQQARP', 'PPLQQQARQ', 'PPLQQQARR', 'PPLQQQARS',
    'PPLQQQART', 'PPLQQQARU', 'PPLQQQARV',
];

// ── Códigos de CHECKOUT (PPU…) ───────────────────────────────────────────────
// Aparecem no LINK, não no postback. Mantidos porque o link de recarga do
// console e os botões do upsell usam esses códigos.
const CREDIT_CHECKOUT_CODES = [
    'PPU38CQEQIH', 'PPU38CQERE1', 'PPU38CQERE2', 'PPU38CQERE3', 'PPU38CQERE4',
    'PPU38CQEQHP', 'PPU38CQEQHR', 'PPU38CQEQHQ', 'PPU38CQEQHS', 'PPU38CQERFK',
    'PPU38CQEQI0', 'PPU38CQEQI1', 'PPU38CQERFG', 'PPU38CQERFH', 'PPU38CQERFI',
    'PPU38CQEQI3', 'PPU38CQEQI4', 'PPU38CQEREP', 'PPU38CQEREQ', 'PPU38CQERER',
    'PPU38CQEQI9', 'PPU38CQEQIA', 'PPU38CQEQI7', 'PPU38CQEQI8', 'PPU38CQEREH',
    'PPU38CQEQIC', 'PPU38CQEQIE', 'PPU38CQEQID', 'PPU38CQEQIF', 'PPU38CQERED',
    // PT/BR recarga (pagamento único, 08/2026)
    'PPU38CQF020', 'PPU38CQF021', 'PPU38CQF023', 'PPU38CQF024', 'PPU38CQF025',
];

const CREDIT_UPSELL_CHECKOUT_CODES = [
    'PPU38CQFJNL', 'PPU38CQFJNN', 'PPU38CQFJNP', 'PPU38CQFJNR',
    'PPU38CQFJNT', 'PPU38CQFJO0', 'PPU38CQFJO2',
];

// ── Conjuntos de consulta ────────────────────────────────────────────────────
const TODOS_CREDITO = new Set([
    ...CREDIT_PRODUCT_CODES,
    ...CREDIT_UPSELL_PRODUCT_CODES,
    ...CREDIT_PLAN_CODES,
    ...CREDIT_CHECKOUT_CODES,
    ...CREDIT_UPSELL_CHECKOUT_CODES,
]);

const TODOS_UPSELL = new Set([
    ...CREDIT_UPSELL_PRODUCT_CODES,
    ...CREDIT_UPSELL_PLAN_CODES,
    ...CREDIT_UPSELL_CHECKOUT_CODES,
]);

// ── Rede de segurança por NOME ───────────────────────────────────────────────
// Vale para produto que ainda não foi cadastrado acima. Quem chama recebe
// `porNome: true` e deve logar — é o aviso de "cadastra o código".
const NOME_CREDITO = /cr[eé]dit|cr[eé]dito|crediti|console boost/i;
const NOME_UPSELL = /console boost/i;

// External reference do 1-clique do console: `app:<uid>:<pacote>`.
const REF_RECARGA = /^app:[^:]+:[A-Za-z0-9_]+$/i;

const up = (v) => String(v || '').toUpperCase().trim();

/**
 * Decide se a venda é de crédito e POR QUE.
 * @returns {{credito:boolean, upsell:boolean, porCodigo:boolean, porNome:boolean, motivo:string}}
 */
function classifica({ productName, productCode, planCode, planName, productExternalRef } = {}) {
    const pc = up(productCode);
    const plc = up(planCode);
    const nome = `${productName || ''} ${planName || ''}`;

    if (REF_RECARGA.test(String(productExternalRef || '').trim())) {
        return { credito: true, upsell: false, porCodigo: true, porNome: false, motivo: 'external_ref' };
    }

    const codigoCredito = (pc && TODOS_CREDITO.has(pc)) || (plc && TODOS_CREDITO.has(plc));
    if (codigoCredito) {
        const upsell = (pc && TODOS_UPSELL.has(pc)) || (plc && TODOS_UPSELL.has(plc));
        return {
            credito: true,
            upsell: !!upsell,
            porCodigo: true,
            porNome: false,
            motivo: `codigo:${pc || plc}`,
        };
    }

    if (NOME_CREDITO.test(nome)) {
        return {
            credito: true,
            upsell: NOME_UPSELL.test(nome),
            porCodigo: false,
            porNome: true,
            motivo: `nome:${String(productName || planName || '').slice(0, 60)}`,
        };
    }

    return { credito: false, upsell: false, porCodigo: false, porNome: false, motivo: 'nao_credito' };
}

// ── API antiga, preservada ───────────────────────────────────────────────────
// postbacks.js chama isCreditUpsell(productName, productCode) e depois
// isCreditUpsell(planName, planCode) — por isso o código é conferido contra a
// união dos conjuntos, não contra um nível específico.
function isCreditUpsell(nome, codigo) {
    const c = up(codigo);
    if (c && TODOS_UPSELL.has(c)) return true;
    return NOME_UPSELL.test(String(nome || ''));
}

function isCreditProduct(productName, productCode) {
    return classifica({ productName, productCode }).credito;
}

function isCreditRecharge(args = {}) {
    return classifica(args).credito;
}

module.exports = {
    // Nome antigo mantido: google-ads-conversion, facebook-capi e
    // credit-funnel-report importam por ele.
    CONSOLE_CREDIT_PRODUCT_CODES: CREDIT_PRODUCT_CODES,
    CREDIT_RECHARGE_CODES: new Set([...CREDIT_CHECKOUT_CODES, ...CREDIT_PLAN_CODES]),
    CREDIT_UPSELL_CODES: TODOS_UPSELL,
    CREDIT_PRODUCT_CODES,
    CREDIT_PLAN_CODES,
    CREDIT_CHECKOUT_CODES,
    isCreditUpsell,
    isCreditProduct,
    isCreditRecharge,
    classifica,
};
