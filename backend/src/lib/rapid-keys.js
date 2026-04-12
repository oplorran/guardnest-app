/**
 * Chaves RapidAPI por produto (quotas separadas no painel Rapid).
 * Fallback: RAPIDAPI_KEY para compatibilidade.
 */

function getRapidApiKeyData1() {
    return (process.env.RAPIDAPI_KEY_WHATSAPP_DATA || process.env.RAPIDAPI_KEY || '').trim();
}

function getRapidApiKeyScraper() {
    return (process.env.RAPIDAPI_KEY_SCRAPER || process.env.RAPIDAPI_KEY || '').trim();
}

/** Z-API check path: precisa de pelo menos uma chave para Rapid (data1 ou scraper). */
function hasRapidKeyForWhatsAppCheck() {
    return Boolean(getRapidApiKeyData1() || getRapidApiKeyScraper());
}

module.exports = {
    getRapidApiKeyData1,
    getRapidApiKeyScraper,
    hasRapidKeyForWhatsAppCheck
};
