'use strict';

/**
 * plataforma-do-produto: a plataforma do checkout tem de sair do FUNIL do
 * produto, porque é ela que decide o parâmetro e o código do link.
 */

const test = require('node:test');
const assert = require('node:assert');
const alvo = require('../src/services/plataforma-do-produto');

const url = (caminho) => 'https://guardnest.com.br' + caminho;

test('produto: EN de Instagram e WhatsApp é PerfectPay', () => {
    assert.equal(alvo.plataforma({ funil: url('/aff/insta-stalker/en') }), 'perfectpay');
    assert.equal(alvo.plataforma({ funil: url('/aff/whatsapp/en') }), 'perfectpay');
});

test('produto: outros idiomas de Instagram e WhatsApp são PerfectPay', () => {
    assert.equal(alvo.plataforma({ funil: url('/aff/insta-stalker/pt') }), 'perfectpay');
    assert.equal(alvo.plataforma({ funil: url('/aff/whatsapp/es-iso') }), 'perfectpay');
});

test('produto: Tinder e Snapchat são PerfectPay', () => {
    assert.equal(alvo.plataforma({ funil: url('/aff/tinder-spy/en') }), 'perfectpay');
    assert.equal(alvo.plataforma({ funil: url('/aff/snap-stalker/fr') }), 'perfectpay');
});

test('produto: Vireon é PerfectPay', () => {
    assert.equal(alvo.plataforma({ funil: 'https://vireon.app/dfc' }), 'perfectpay');
    assert.deepEqual(alvo.parametros({ funil: 'https://vireon.app/dfc' }), ['ref', 'src']);
});

test('produto: Cash Club é PerfectPay', () => {
    assert.equal(alvo.plataforma({ funil: 'https://cashclub.app/csc' }), 'perfectpay');
});

test('produto: checkout_uuid em formato UUID é Paggins, mesmo sem funil', () => {
    assert.equal(alvo.plataforma({ funil: '', checkout_uuid: '9b224c54-d64f-411a-930a-c607628d5de1' }), 'paggins');
});

test('produto: funil fora do padrão não identifica checkout', () => {
    assert.equal(alvo.plataforma({ funil: 'https://tryfidelo.pro/qualquer-coisa' }), '');
    assert.equal(alvo.plataforma({}), '');
});

test('produto: parâmetros seguem a plataforma, nunca um fixo', () => {
    assert.deepEqual(alvo.parametros({ funil: url('/aff/insta-stalker/en') }), ['ref', 'src']);
    assert.deepEqual(alvo.parametros({ funil: url('/aff/insta-stalker/pt') }), ['ref', 'src']);
    assert.deepEqual(alvo.parametros({ funil: 'https://x.com/fora' }), []);
});

test('produto: URL com query não confunde a leitura do canal', () => {
    assert.equal(alvo.plataforma({ funil: url('/aff/tinder-spy/en?upsell=true') }), 'perfectpay');
});

test('produto: canal e idioma saem da URL para achar o código do produto', () => {
    assert.deepEqual(alvo.canalDaUrl(url('/aff/insta-stalker/pt')), { canal: 'instagram', idioma: 'pt' });
    assert.deepEqual(alvo.canalDaUrl('https://vireon.app/dfc'), { canal: 'vireon', idioma: 'en' });
    assert.equal(alvo.canalDaUrl('https://tryfidelo.pro/sem-padrao'), null);
});

test('produto: LoveTrack gram/zap EN são PerfectPay com ref+src', () => {
    assert.deepEqual(alvo.canalDaUrl(url('/aff/lovetrack-gram/en/')), { canal: 'instagram', idioma: 'en' });
    assert.deepEqual(alvo.canalDaUrl(url('/aff/lovetrack-zap/en/')), { canal: 'whatsapp', idioma: 'en' });
    assert.deepEqual(alvo.canalDaUrl(url('/aff/lovetrack/en/')), { canal: 'lovetrack', idioma: 'en' });
    assert.equal(alvo.plataforma({ funil: url('/aff/lovetrack-gram/en/') }), 'perfectpay');
    assert.equal(alvo.plataforma({ funil: url('/aff/lovetrack-zap/en/') }), 'perfectpay');
    assert.equal(alvo.plataforma({ funil: url('/aff/lovetrack/en/') }), 'perfectpay');
    assert.deepEqual(alvo.parametros({ funil: url('/aff/lovetrack-gram/en/') }), ['ref', 'src']);
    assert.deepEqual(alvo.parametros({ funil: url('/aff/lovetrack-zap/en/') }), ['ref', 'src']);
    assert.deepEqual(alvo.parametros({ funil: url('/aff/lovetrack/en/') }), ['ref', 'src']);
});

test('produto: PerfectPay recebe ref+src', () => {
    // PerfectPay tem um código POR produto, então precisa de ref+src. Trocar
    // isso descredita a venda.
    assert.equal(alvo.parametros({ funil: url('/aff/insta-stalker/en') }).length, 2);
    assert.equal(alvo.parametros({ funil: url('/aff/insta-stalker/pt') }).length, 2);
});
