const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

describe('régua de acesso', () => {
    const prev = {};
    const keys = ['ACCESS_ACTIVATION_FAST', 'ACCESS_ACTIVATION_GRACE_HOURS', 'ACCESS_ACTIVATION_GAPS_HOURS', 'ACCESS_ACTIVATION_GAPS', 'ACCESS_ACTIVATION_DAILY'];
    beforeEach(() => {
        for (const k of keys) prev[k] = process.env[k];
    });
    afterEach(() => {
        for (const k of keys) {
            if (prev[k] === undefined) delete process.env[k];
            else process.env[k] = prev[k];
        }
    });

    it('modo rápido: carência no máximo 3h, gaps em horas, teto de 350', () => {
        delete process.env.ACCESS_ACTIVATION_FAST;
        process.env.ACCESS_ACTIVATION_GRACE_HOURS = '8';
        process.env.ACCESS_ACTIVATION_GAPS_HOURS = '4,10,24,48,72,120';
        delete process.env.ACCESS_ACTIVATION_DAILY;
        const { graceHoras, gapsMsList, tetoDia } = require('../src/services/access-activation-copy');
        assert.equal(graceHoras(), 3);
        assert.deepEqual(gapsMsList(), [4, 10, 24, 48, 72, 120].map((h) => h * 3600000));
        assert.equal(tetoDia(), 350);
    });

    it('FAST=0 respeita a carência e os gaps em dias', () => {
        process.env.ACCESS_ACTIVATION_FAST = '0';
        process.env.ACCESS_ACTIVATION_GRACE_HOURS = '8';
        process.env.ACCESS_ACTIVATION_GAPS = '1,1,2,3,4';
        process.env.ACCESS_ACTIVATION_DAILY = '300';
        const { graceHoras, gapsMsList, tetoDia } = require('../src/services/access-activation-copy');
        assert.equal(graceHoras(), 8);
        assert.deepEqual(gapsMsList(), [1, 1, 2, 3, 4].map((d) => d * 86400000));
        assert.equal(tetoDia(), 300);
    });

    it('naHora espera o intervalo do toque', () => {
        const { naHora } = require('../src/services/access-activation-copy');
        const gaps = [4 * 3600000, 10 * 3600000];
        assert.equal(naHora({ touches: 0, last_at: null }, gaps), true);
        assert.equal(naHora({ touches: 1, last_at: new Date() }, gaps), false);
        assert.equal(naHora({ touches: 1, last_at: new Date(Date.now() - 5 * 3600000) }, gaps), true);
        assert.equal(naHora({ touches: 2, last_at: new Date(Date.now() - 5 * 3600000) }, gaps), false);
    });

    it('cada toque tem assunto diferente e o link no corpo', () => {
        const { renderFollowup, COPY } = require('../src/services/access-activation-copy');
        for (const lang of Object.keys(COPY)) {
            const subjects = new Set();
            for (let i = 0; i < COPY[lang].length; i++) {
                const m = renderFollowup(lang, i, 'https://exemplo.test/acesso');
                subjects.add(m.subject);
                assert.match(m.html, /https:\/\/exemplo\.test\/acesso/);
                assert.match(m.text, /https:\/\/exemplo\.test\/acesso/);
            }
            assert.equal(subjects.size, COPY[lang].length);
        }
    });
});
