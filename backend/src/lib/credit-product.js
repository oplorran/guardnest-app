'use strict';

/**
 * Recarga de créditos do console NÃO é venda de funil.
 * Não deve disparar Pixel/CAPI/Google Purchase nem ir para o pixel Gram.
 */

const CONSOLE_CREDIT_PRODUCT_CODES = String(process.env.CONSOLE_CREDIT_PRODUCT_CODES || 'PPPBF78L,PPPBF78P')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

const CREDIT_RECHARGE_CODES = new Set([
    'PPU38CQEQIH', 'PPU38CQERE1', 'PPU38CQERE2', 'PPU38CQERE3', 'PPU38CQERE4',
    'PPU38CQEQHP', 'PPU38CQEQHR', 'PPU38CQEQHQ', 'PPU38CQEQHS', 'PPU38CQERFK',
    'PPU38CQEQI0', 'PPU38CQEQI1', 'PPU38CQERFG', 'PPU38CQERFH', 'PPU38CQERFI',
    'PPU38CQEQI3', 'PPU38CQEQI4', 'PPU38CQEREP', 'PPU38CQEREQ', 'PPU38CQERER',
    'PPU38CQEQI9', 'PPU38CQEQIA', 'PPU38CQEQI7', 'PPU38CQEQI8', 'PPU38CQEREH',
    'PPU38CQEQIC', 'PPU38CQEQIE', 'PPU38CQEQID', 'PPU38CQEQIF', 'PPU38CQERED',
]);

function isCreditProduct(productName, productCode) {
    const name = (productName || '').toLowerCase();
    const code = String(productCode || '').toUpperCase();
    return /cr[eé]dit/.test(name)
        || CONSOLE_CREDIT_PRODUCT_CODES.includes(code)
        || CREDIT_RECHARGE_CODES.has(code);
}

function isCreditRecharge({ productName, productCode, planCode, productExternalRef } = {}) {
    const isRechargeRef = /^app:[^:]+:[A-Za-z0-9_]+$/i.test(String(productExternalRef || '').trim());
    const code = String(productCode || '').toUpperCase();
    const plan = String(planCode || '').toUpperCase();
    const isRechargeCode = CREDIT_RECHARGE_CODES.has(code) || CREDIT_RECHARGE_CODES.has(plan)
        || CONSOLE_CREDIT_PRODUCT_CODES.includes(code)
        || CONSOLE_CREDIT_PRODUCT_CODES.includes(plan);
    const isRechargeName = /cr[eé]dito/i.test(productName || '');
    return isRechargeRef || isRechargeCode || isRechargeName
        || isCreditProduct(productName, productCode);
}

module.exports = {
    CONSOLE_CREDIT_PRODUCT_CODES,
    CREDIT_RECHARGE_CODES,
    isCreditProduct,
    isCreditRecharge,
};
