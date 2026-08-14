const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { negativeCacheTtlMs, rapidErrorCategory } = require('../src/lib/wa-error-classify');
const { isRapidRetryable, pickRapidProfileImage, parseBulkCheckBody, facebookPhotoUrlFromRapid } = require('../src/services/whatsapp-data-rapid');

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

describe('pickRapidProfileImage + fbProfilePic', () => {
    it('usa URL do WhatsApp quando profilePic é string', () => {
        const url = pickRapidProfileImage({ profilePic: 'https://pps.whatsapp.net/v/t.jpg' });
        assert.equal(url, 'https://pps.whatsapp.net/v/t.jpg');
    });

    it('pede binário quando profilePic.success === true', () => {
        const r = pickRapidProfileImage({ profilePic: { success: true, image_status: 'ok' } });
        assert.deepEqual(r, { needsBinary: true });
    });

    it('cai na foto do Facebook quando WhatsApp não tem foto', () => {
        const r = pickRapidProfileImage({
            profilePic: { success: false, image_status: 'item-not-found' },
            fbLeak: { facebookPhotoUrl: 'https://cdn.example/fb.jpg' }
        });
        assert.equal(r, 'https://cdn.example/fb.jpg');
        assert.equal(
            facebookPhotoUrlFromRapid({ fbLeak: { facebookPhotoUrl: 'https://cdn.example/fb.jpg' } }),
            'https://cdn.example/fb.jpg'
        );
    });
});

describe('parseBulkCheckBody', () => {
    it('lê POST /bulk_check (WhatsAppEntry no topo)', () => {
        const parsed = parseBulkCheckBody({
            success: true,
            results: [{ number: '5511999999999', isWAContact: true, pushname: 'Ana', profilePic: 'https://pps.whatsapp.net/x.jpg' }]
        });
        assert.equal(parsed.exists, true);
        assert.equal(parsed.data.pushname, 'Ana');
        assert.equal(parsed.data.profilePic, 'https://pps.whatsapp.net/x.jpg');
    });

    it('lê formato legado data.results[].data', () => {
        const parsed = parseBulkCheckBody({
            success: true,
            data: {
                results: [{
                    exists: true,
                    isValid: true,
                    data: { number: '5511999999999', pushname: 'João', profilePic: 'https://pps.whatsapp.net/y.jpg' }
                }]
            }
        });
        assert.equal(parsed.exists, true);
        assert.equal(parsed.data.pushname, 'João');
    });
});
