const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// O pool é trocado por um dublê antes do require do serviço, para o teste não
// depender de Postgres. `queryRetry` é o método usado pelo tradutor.
const pool = require('../src/database');

function respondeCom(rows) {
    pool.queryRetry = async () => ({ rows });
}

const { traduzir, plataformaDoCodigo, limpaCache } = require('../src/services/codigo-do-gateway');

beforeEach(() => {
    limpaCache();
    respondeCom([]);
});

describe('plataformaDoCodigo', () => {
    it('reconhece o formato da PerfectPay', () => {
        assert.equal(plataformaDoCodigo('PPAB7FVD'), 'perfectpay');
        assert.equal(plataformaDoCodigo('ppa25ktv'), 'perfectpay');
    });

    it('reconhece o formato da Paggins', () => {
        assert.equal(plataformaDoCodigo('VINICI8087'), 'paggins');
        assert.equal(plataformaDoCodigo('GUSTAV6BA2'), 'paggins');
    });

    it('não opina sobre formato desconhecido', () => {
        // Slug de campanha e hash não são código de afiliado das duas.
        assert.equal(plataformaDoCodigo('black-friday'), '');
        assert.equal(plataformaDoCodigo('a1b2c3d4e5f6a7b8'), '');
        assert.equal(plataformaDoCodigo(''), '');
    });
});

describe('traduzir', () => {
    it('código já do destino volta igual e não consulta o banco', async () => {
        let consultou = false;
        pool.queryRetry = async () => { consultou = true; return { rows: [] }; };
        assert.equal(await traduzir('PPAB7FVD', 'perfectpay'), 'PPAB7FVD');
        assert.equal(consultou, false);
    });

    it('troca pelo código irmão da plataforma do destino', async () => {
        // Afiliado Paggins entrando num funil que está na PerfectPay.
        respondeCom([{ codigo: 'PPAB7FVD' }]);
        assert.equal(await traduzir('VINICI8087', 'perfectpay'), 'PPAB7FVD');
    });

    it('caminho inverso: código PerfectPay em funil Paggins', async () => {
        respondeCom([{ codigo: 'VINICI8087' }]);
        assert.equal(await traduzir('PPAB7FVD', 'paggins'), 'VINICI8087');
    });

    it('sem irmão cadastrado devolve o original, sem perder a atribuição', async () => {
        respondeCom([]);
        assert.equal(await traduzir('VINICI8087', 'perfectpay'), 'VINICI8087');
    });

    it('normaliza caixa e espaço', async () => {
        respondeCom([{ codigo: 'PPAB7FVD' }]);
        assert.equal(await traduzir('  vinici8087 ', 'perfectpay'), 'PPAB7FVD');
    });

    it('formato desconhecido passa intacto', async () => {
        assert.equal(await traduzir('black-friday', 'perfectpay'), 'BLACK-FRIDAY');
    });

    it('sem destino conhecido não mexe', async () => {
        assert.equal(await traduzir('VINICI8087', ''), 'VINICI8087');
    });

    it('manda funil e idioma como desempate para o banco', async () => {
        // Um afiliado tem um código por funil/idioma; sem desempate o tradutor
        // podia devolver o código de upsell ou de outro idioma.
        let params;
        pool.queryRetry = async (_sql, p) => { params = p; return { rows: [] }; };
        await traduzir('VINICI8087', 'perfectpay', { funil: 'instagram', idioma: 'pt' });
        assert.equal(params[2], 'i');
        assert.equal(params[3], 'pt');
    });

    it('funil sem letra conhecida não inventa desempate', async () => {
        // Texto vazio, não null: `funil = NULL` não casa nem com linha sem funil.
        let params;
        pool.queryRetry = async (_sql, p) => { params = p; return { rows: [] }; };
        await traduzir('VINICI8087', 'perfectpay', { funil: 'cashclub', idioma: 'en' });
        assert.equal(params[2], '');
    });

    it('guarda o resultado em cache', async () => {
        respondeCom([{ codigo: 'PPAB7FVD' }]);
        await traduzir('VINICI8087', 'perfectpay');
        let consultas = 0;
        pool.queryRetry = async () => { consultas++; return { rows: [] }; };
        assert.equal(await traduzir('VINICI8087', 'perfectpay'), 'PPAB7FVD');
        assert.equal(consultas, 0);
    });

    it('cache é por contexto: outro idioma consulta de novo', async () => {
        respondeCom([{ codigo: 'PPAB7FVD' }]);
        await traduzir('VINICI8087', 'perfectpay', { funil: 'instagram', idioma: 'pt' });
        let consultas = 0;
        pool.queryRetry = async () => { consultas++; return { rows: [{ codigo: 'PPAOUTRO' }] }; };
        assert.equal(await traduzir('VINICI8087', 'perfectpay', { funil: 'instagram', idioma: 'en' }), 'PPAOUTRO');
        assert.equal(consultas, 1);
    });

    it('banco fora do ar não derruba o checkout', async () => {
        pool.queryRetry = async () => { throw new Error('ECONNREFUSED'); };
        assert.equal(await traduzir('VINICI8087', 'perfectpay'), 'VINICI8087');
    });
});
