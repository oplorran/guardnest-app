const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { negativeCacheTtlMs, rapidErrorCategory } = require('../src/lib/wa-error-classify');
const { isRapidRetryable } = require('../src/services/whatsapp-data-rapid');

describe('wa-error-classify', () => {
    it('negativeCacheTtlMs: 404 sem servidor → TTL longo', () => {
        const ms = negativeCacheTtlMs('http_404', null, false, false);
        assert.ok(ms >= 12 * 60 * 60 * 1000);
    });

    it('negativeCacheTtlMs: timeout + ambos servidores → 15min', () => {
        const ms = negativeCacheTtlMs('timeout+r1_timeout', 'timeout', true, true);
        assert.equal(ms, 15 * 60 * 1000);
    });

    it('rapidErrorCategory agrupa circuit_breaker', () => {
        assert.equal(rapidErrorCategory('circuit_breaker_open'), 'circuit_breaker');
        assert.equal(rapidErrorCategory('timeout+r1_http_503'), 'timeout');
    });
});

describe('whatsapp-data-rapid isRapidRetryable', () => {
    it('retry em 503 e 429', () => {
        assert.equal(isRapidRetryable({ ok: false, status: 503, error: 'http_503' }), true);
        assert.equal(isRapidRetryable({ ok: false, status: 429, error: 'http_429' }), true);
    });

    it('não retry em 404', () => {
        assert.equal(isRapidRetryable({ ok: false, status: 404, error: 'http_404' }), false);
    });
});
