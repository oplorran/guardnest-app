const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { decidePaidAccess } = require('../src/lib/paid-api-guard');
const { consumeRapid, _resetForTests } = require('../src/lib/rapid-budget');
const { parseAvatar } = require('../src/services/whatsapp-api33');
const { parsePicture, parseName } = require('../src/services/whatsapp-data10');
const { parseProfilePhoto } = require('../src/services/whatsapp-profile-data');

const allow = (host) => host === 'go.zappdetect.com' || host === 'perfect.zappdetect.com';

describe('decidePaidAccess', () => {
    it('bloqueia script sem cabeçalho', () => {
        const d = decidePaidAccess({ requestHost: 'go.zappdetect.com', isAllowedHost: allow });
        assert.equal(d.ok, false);
        assert.equal(d.via, 'no-headers');
    });

    it('bloqueia abrir a URL direto no navegador', () => {
        const d = decidePaidAccess({
            secFetchSite: 'none',
            requestHost: 'go.zappdetect.com',
            isAllowedHost: allow
        });
        assert.equal(d.ok, false);
    });

    it('bloqueia site copiado', () => {
        const d = decidePaidAccess({
            origin: 'https://funil-copiado.com',
            secFetchSite: 'cross-site',
            requestHost: 'go.zappdetect.com',
            isAllowedHost: allow
        });
        assert.equal(d.ok, false);
        assert.equal(d.via, 'cross-site');
    });

    it('libera o funil no domínio permitido', () => {
        const d = decidePaidAccess({
            origin: 'https://perfect.zappdetect.com',
            secFetchSite: 'cross-site',
            requestHost: 'go.zappdetect.com',
            isAllowedHost: allow
        });
        assert.equal(d.ok, true);
    });

    it('libera o Instagram servido no próprio host', () => {
        const d = decidePaidAccess({
            origin: 'https://zapstalker.com',
            secFetchSite: 'same-origin',
            requestHost: 'zapstalker.com',
            isAllowedHost: allow
        });
        assert.equal(d.ok, true);
    });

    it('libera same-origin mesmo sem Origin, que é o fetch do próprio funil', () => {
        const d = decidePaidAccess({
            secFetchSite: 'same-origin',
            requestHost: 'tryfidelo.com',
            isAllowedHost: () => false
        });
        assert.equal(d.ok, true);
    });

    it('libera quem abriu o funil e ganhou o cookie', () => {
        const d = decidePaidAccess({
            ewCookie: 'ew_secret',
            workerSecret: 'ew_secret',
            requestHost: 'tryfidelo.com',
            isAllowedHost: () => false
        });
        assert.equal(d.ok, true);
        assert.equal(d.via, 'ew-cookie');
    });
    it('libera a isca só com o segredo do Worker', () => {
        const ok = decidePaidAccess({
            origin: 'https://honesthearth.com',
            secFetchSite: 'same-origin',
            requestHost: 'zapstalker.com',
            proxyHeader: 'ew_secret',
            workerSecret: 'ew_secret',
            isAllowedHost: allow
        });
        assert.equal(ok.ok, true);
        assert.equal(ok.via, 'worker');

        const bad = decidePaidAccess({
            origin: 'https://honesthearth.com',
            secFetchSite: 'same-origin',
            requestHost: 'zapstalker.com',
            proxyHeader: 'errado',
            workerSecret: 'ew_secret',
            isAllowedHost: allow
        });
        assert.equal(bad.ok, false);
    });
});

describe('whatsapp-api33 parseAvatar', () => {
    it('lê a foto quando hasAvatar é true', () => {
        const r = parseAvatar({ code: 200, data: { hasAvatar: true, url: 'https://pps.whatsapp.net/v/x.jpg' } });
        assert.equal(r.pictureUrl, 'https://pps.whatsapp.net/v/x.jpg');
    });

    it('trata 503 dentro do HTTP 200 como falha', () => {
        const r = parseAvatar({ code: 200, data: { hasAvatar: null, url: null, errCode: '503' } });
        assert.equal(r.pictureUrl, null);
        assert.equal(r.error, 'err_503');
    });
});

describe('whatsapp-data10', () => {
    it('lê a URL da foto', () => {
        const url = parsePicture({ success: true, pictureUrl: 'https://pps.whatsapp.net/v/a.jpg' });
        assert.equal(url, 'https://pps.whatsapp.net/v/a.jpg');
    });
    it('ignora nome vazio', () => {
        assert.equal(parseName({ name: '   ' }), null);
        assert.equal(parseName({ name: 'Ana' }), 'Ana');
    });
});

describe('whatsapp-profile-data', () => {
    it('lê a URL quando status é success', () => {
        assert.equal(parseProfilePhoto({ status: 'success', url: 'https://pps.whatsapp.net/v/a.jpg' }), 'https://pps.whatsapp.net/v/a.jpg');
    });
    it('ignora resposta sem foto', () => {
        assert.equal(parseProfilePhoto({ status: 'success' }), null);
        assert.equal(parseProfilePhoto({ status: 'error', url: 'https://pps.whatsapp.net/v/a.jpg' }), null);
    });
});

describe('rapid-budget', () => {
    beforeEach(() => {
        _resetForTests();
        process.env.PAID_WA_DAILY_MAX = '2';
        process.env.PAID_WA_MONTHLY_MAX = '10';
    });

    it('corta a chamada seguinte quando o teto do dia enche', () => {
        assert.equal(consumeRapid('wa'), true);
        assert.equal(consumeRapid('wa'), true);
        assert.equal(consumeRapid('wa'), false);
    });
});
