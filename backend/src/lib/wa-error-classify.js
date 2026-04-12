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
        return 12 * 60 * 60 * 1000; // 12h — número muito provavelmente sem WA no provedor
    }

    if (/http_400|invalid_phone/.test(r)) {
        return 8 * 60 * 60 * 1000; // 8h — formato inválido não muda em minutos
    }

    if (rapidHadServerError && scraperHadError) {
        return 15 * 60 * 1000;
    }
    if (rapidHadServerError || scraperHadError) {
        return 30 * 60 * 1000;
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
