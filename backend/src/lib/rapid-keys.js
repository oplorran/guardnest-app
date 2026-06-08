/**
 * Chaves RapidAPI por produto (quotas separadas no painel Rapid).
 * Fallback: RAPIDAPI_KEY para compatibilidade.
 */

const RAPID_WHATSAPP_DATA_HOST = 'whatsapp-data1.p.rapidapi.com';

function getRapidApiKeyData1() {
    return (process.env.RAPIDAPI_KEY_WHATSAPP_DATA || process.env.RAPIDAPI_KEY || '').trim();
}

function getRapidApiKeyScraper() {
    return (process.env.RAPIDAPI_KEY_SCRAPER || process.env.RAPIDAPI_KEY || '').trim();
}

/** Chave do proxy DIRETO do provedor (checkleaked) — bypassa o marketplace RapidAPI. */
function getWhatsappDataDirectKey() {
    return (process.env.WHATSAPP_DATA_DIRECT_KEY || '').trim();
}

/**
 * Resolve qual canal usar para a API whatsapp-data1 (nome + foto + osint).
 *
 * Quando `WHATSAPP_DATA_DIRECT_BASE_URL` + `WHATSAPP_DATA_DIRECT_KEY` estão
 * setados, usamos o PROXY DIRETO do provedor (ex.: whatsapp-proxy.checkleaked.cc):
 * mesmos endpoints/JSON, ~20% mais barato e SEM a camada de marketplace da
 * RapidAPI — que é a origem provável da enxurrada de http_503. Nesse modo o
 * header `x-rapidapi-host` NÃO é enviado.
 *
 * Sem essas envs, mantém 100% o comportamento atual via RapidAPI (fallback),
 * então nada muda até que as duas variáveis sejam configuradas.
 *
 * @returns {{ baseUrl: string, host: string|null, key: string, mode: 'direct'|'rapidapi' }}
 */
function getWhatsappDataConfig() {
    const directBase = (process.env.WHATSAPP_DATA_DIRECT_BASE_URL || '')
        .trim()
        .replace(/\/+$/, '');
    const directKey = getWhatsappDataDirectKey();
    if (directBase && directKey) {
        return { baseUrl: directBase, host: null, key: directKey, mode: 'direct' };
    }
    return {
        baseUrl: `https://${RAPID_WHATSAPP_DATA_HOST}`,
        host: RAPID_WHATSAPP_DATA_HOST,
        key: getRapidApiKeyData1(),
        mode: 'rapidapi'
    };
}

/** Z-API check path: precisa de pelo menos uma chave para Rapid (data1, scraper ou proxy direto). */
function hasRapidKeyForWhatsAppCheck() {
    return Boolean(getRapidApiKeyData1() || getRapidApiKeyScraper() || getWhatsappDataDirectKey());
}

module.exports = {
    getRapidApiKeyData1,
    getRapidApiKeyScraper,
    getWhatsappDataDirectKey,
    getWhatsappDataConfig,
    hasRapidKeyForWhatsAppCheck,
    RAPID_WHATSAPP_DATA_HOST
};
