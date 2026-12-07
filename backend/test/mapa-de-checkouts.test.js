'use strict';

/**
 * O mapa do painel promete mostrar o checkout real de cada funil/upsell. Se um
 * link mudar no código e o mapa ficar para trás, o painel passa a mentir para
 * quem opera. Este teste lê os arquivos de verdade e compara.
 */

const test = require('node:test');
const assert = require('node:assert');
const mapa = require('../src/services/mapa-de-checkouts');
const plataforma = require('../src/services/plataforma-do-checkout');

/** Extrai a constante do arquivo do jeito que o código a declara. */
function constante(arquivo, procura) {
    const fs = require('fs');
    const path = require('path');
    const raiz = path.join(__dirname, '..', '..');
    const txt = fs.readFileSync(path.join(raiz, arquivo), 'utf8');
    const i = txt.indexOf(procura);
    assert.ok(i >= 0, `${arquivo}: não achei "${procura}"`);
    const m = txt.slice(i + procura.length).match(/^\s*["']([^"']+)["']/);
    assert.ok(m, `${arquivo}: valor ilegível em "${procura}"`);
    return m[1];
}

test('mapa: Cash Club bate com csc/lib/funnel.ts', () => {
    const linhas = mapa.listar().filter((l) => l.funil === 'cashclub');
    assert.ok(linhas.length >= 5, 'esperava front, vip e 3 upsells');
    const pares = [
        ['front', 'export const FRONT_CHECKOUT = '],
        ['vip', 'export const VIP_CHECKOUT = '],
        ['up1', 'export const UP1_ACCEPT = '],
        ['up2', 'export const UP2_ACCEPT = '],
        ['up3', 'export const UP3_ACCEPT = '],
    ];
    for (const [produto, procura] of pares) {
        const linha = linhas.find((l) => l.produto === produto);
        assert.ok(linha, `faltou o produto ${produto}`);
        assert.strictEqual(linha.link, constante('csc/lib/funnel.ts', procura),
            `cashclub/${produto} divergiu do código`);
    }
});

test('mapa: Vireon bate com dfc/lib/config.ts', () => {
    const linhas = mapa.listar().filter((l) => l.funil === 'vireon');
    const pares = [
        ['complete', 'complete: process.env.NEXT_PUBLIC_CHECKOUT_COMPLETE ?? '],
        ['essential', 'essential: process.env.NEXT_PUBLIC_CHECKOUT_ESSENTIAL ?? '],
        ['discount', 'discount: process.env.NEXT_PUBLIC_CHECKOUT_DISCOUNT ?? '],
        ['up1', 'up1: process.env.NEXT_PUBLIC_CHECKOUT_UP1 ?? '],
        ['up2', 'up2: process.env.NEXT_PUBLIC_CHECKOUT_UP2 ?? '],
        ['up3', 'up3: process.env.NEXT_PUBLIC_CHECKOUT_UP3 ?? '],
    ];
    for (const [produto, procura] of pares) {
        const linha = linhas.find((l) => l.produto === produto);
        assert.ok(linha, `faltou o produto ${produto}`);
        assert.strictEqual(linha.link, constante('dfc/lib/config.ts', procura),
            `vireon/${produto} divergiu do código`);
    }
});

test('mapa: WhatsApp lê o código do produto de cada idioma', () => {
    const porIdioma = {
        en: 'perfectpay/ingles/cta-unified.html',
        es: 'perfectpay/espanhol/cta-unified.html',
        pt: 'perfectpay/portugues/cta-unified.html',
        fr: 'perfectpay/frances/cta-unified.html',
        it: 'perfectpay/italiano/cta-unified.html',
        de: 'perfectpay/alemao/cta-unified.html',
    };
    for (const [idioma, arquivo] of Object.entries(porIdioma)) {
        const linha = mapa.listar().find((l) => l.funil === 'whatsapp' && l.idioma === idioma && l.produto === 'front');
        assert.ok(linha, `faltou whatsapp/${idioma}`);
        const codigo = constante(arquivo, 'window.checkoutCode = ');
        if (codigo.toUpperCase() === 'PAGGINS') {
            assert.strictEqual(linha.plataforma, 'paggins', `${idioma}: sentinela PAGGINS devia dar paggins`);
            assert.strictEqual(linha.parametro, 'aff');
        } else {
            assert.ok(linha.link.endsWith(codigo), `${idioma}: link devia terminar no código do produto`);
            assert.strictEqual(linha.plataforma, 'perfectpay');
            assert.strictEqual(linha.parametro, 'ref+src');
        }
    }
});

test('mapa: insta/tinder/vireon não têm link fora das processadoras', () => {
    const ruins = mapa.listar()
        .filter((l) => ['instagram', 'tinder', 'vireon'].includes(l.funil))
        .filter((l) => !l.link || l.plataforma === 'outro');
    assert.deepStrictEqual(ruins.map((l) => `${l.funil}/${l.idioma}/${l.produto}`), []);
});

test('mapa: Paggins só nos funis migrados', () => {
    const paggins = mapa.listar().filter((l) => l.plataforma === 'paggins');
    assert.ok(paggins.length > 0);
    const vireonPaggins = new Set(['front', 'complete', 'up1', 'up2', 'up3']);
    for (const l of paggins) {
        // Cash Club é Paggins de ponta a ponta. WhatsApp e Instagram só no EN.
        // No Vireon, a oferta principal e os 3 upsells foram para a Paggins;
        // essential e discount continuam na CenterPag.
        const ok = l.funil === 'cashclub'
            || (l.funil === 'instagram' && l.idioma === 'en')
            || (l.funil === 'whatsapp' && l.idioma === 'en')
            || (l.funil === 'vireon' && vireonPaggins.has(l.produto));
        assert.ok(ok, `${l.funil}/${l.idioma}/${l.produto} não devia ser paggins`);
    }
    for (const l of mapa.listar().filter((l) => ['tinder', 'snapchat'].includes(l.funil) && l.link)) {
        assert.strictEqual(l.plataforma, 'perfectpay', `${l.funil}/${l.produto} devia ser perfectpay`);
    }
    for (const produto of ['essential', 'discount']) {
        const l = mapa.listar().find((x) => x.funil === 'vireon' && x.produto === produto);
        assert.ok(l, `faltou vireon/${produto}`);
        assert.strictEqual(l.plataforma, 'perfectpay', `vireon/${produto} devia ser perfectpay`);
    }
});

test('plataforma: deriva do host do link', () => {
    assert.strictEqual(plataforma.plataforma('https://paggins.com/checkout/x'), 'paggins');
    assert.strictEqual(plataforma.plataforma('https://api.paggins.com/offers/x/accept'), 'paggins');
    assert.strictEqual(plataforma.plataforma('https://go.centerpag.com/PPU1'), 'perfectpay');
    assert.strictEqual(plataforma.plataforma('https://go.perfectpay.com.br/PPU1'), 'perfectpay');
    assert.strictEqual(plataforma.plataforma('https://exemplo.com/x'), '');
    assert.strictEqual(plataforma.plataforma(''), '');
});
