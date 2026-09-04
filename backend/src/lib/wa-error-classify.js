/**
 * Classificação de erros Rapid/scraper para TTL de negative cache e métricas.
 */

const NEGATIVE_CACHE_TTL_MS = 4 * 60 * 60 * 1000;

/**
 * TTL quando não há foto: 404 “definitivo” pode cachear mais; timeouts menos.
 * @param {string|null|undefined} rapidErr
 * @param {string|null|undefined} scraperErr
 * @param {boolean} rapidHadServerError — regex antigo (503/timeout/circuit)
 * @param {boolean} scraperHadError
 */
function negativeCacheTtlMs(rapidErr, scraperErr, rapidHadServerError, scraperHadError) {
    const r = `${rapidErr || ''} ${scraperErr || ''}`;

    const definitiveNotFound =
        /(^|\+|_)http_404($|\+)/.test(r) ||
        /retry_http_404/.test(r) ||
        (/\bhttp_404\b/.test(r) && !/\b503\b|timeout|circuit/.test(r));

    if (definitiveNotFound && !rapidHadServerError && !scraperHadError) {
        // 24h — observação Mai/2026: 1/3 dos lookups confirmam http_404 (número não tem WA).
        // Subir de 12h→24h reduz quase pela metade as requests "wasted" com mesmos números fake.
        return 24 * 60 * 60 * 1000;
    }

    if (/http_400|invalid_phone/.test(r)) {
        // 24h — número malformado/sanitizer reject não muda em horas. Mesma lógica do 404.
        return 24 * 60 * 60 * 1000;
    }

    // "Não conseguimos perguntar" é diferente de "não existe foto". `rate_limited`
    // significa que a cota da RapidAPI estourou e a pergunta nem chegou ao provedor.
    // Antes esse caso caía no TTL cheio de 4h, então gravávamos "esse alvo não tem
    // foto" sem nunca ter perguntado — e o alvo ficava sem foto por 4h para um
    // cliente que não tinha culpa nenhuma.
    //
    // Foi assim que um enxame de bot em datacenter (4/set: 30 IPs, 79% da cota do
    // dia, zero leads) envenenou o cache dos clientes reais. Este é o mecanismo
    // por trás do "a foto aparece às vezes": não era privacidade do alvo, era cache
    // negativo gravado em cima de uma pergunta que falhou.
    //
    // `circuit_breaker_open` já caía em 10min via rapidHadServerError (casa com
    // /circuit/), mas fica explícito aqui para os dois andarem juntos.
    const naoConseguimosPerguntar = /rate_limited|http_429|circuit/.test(r);
    if (naoConseguimosPerguntar) {
        return 10 * 60 * 1000;
    }

    if (rapidHadServerError && scraperHadError) {
        return 5 * 60 * 1000;
    }
    if (rapidHadServerError || scraperHadError) {
        return 10 * 60 * 1000;
    }

    return NEGATIVE_CACHE_TTL_MS;
}

/** Categoria agregada para dashboards (prefixo do rapid_error). */
function rapidErrorCategory(rapidError) {
    if (!rapidError || typeof rapidError !== 'string') return 'none';
    const s = rapidError;
    if (s.includes('circuit_breaker')) return 'circuit_breaker';
    if (s.includes('timeout')) return 'timeout';
    if (s.includes('http_429') || s.includes('429')) return 'http_429';
    if (s.includes('http_503') || s.includes('503')) return 'http_503';
    if (s.includes('http_404') || s.includes('404')) return 'http_404';
    if (s.includes('http_400') || s.includes('400')) return 'http_400';
    if (s.includes('invalid_phone')) return 'invalid_phone';
    if (s.includes('no_rapidapi')) return 'no_key';
    return 'other';
}

module.exports = {
    negativeCacheTtlMs,
    rapidErrorCategory,
    NEGATIVE_CACHE_TTL_MS
};
