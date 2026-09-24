'use strict';

/**
 * Cotação do dólar em reais, pros painéis de afiliado mostrarem tudo em R$.
 *
 * A PerfectPay vende e paga comissão em USD e o webhook não traz câmbio nenhum
 * (só currency_enum_key = USD), então a conversão é pela cotação comercial do
 * momento, igual pra todos os números da tela. Não é o câmbio do saque: esse é
 * a PerfectPay que aplica no dia em que paga.
 *
 * Uma consulta por hora, e o último valor bom fica valendo se a fonte cair.
 * Sem valor nenhum (servidor acabou de subir e a fonte está fora), devolve null
 * e os painéis continuam em dólar em vez de inventar um câmbio.
 */
const FONTE = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
const VALIDADE_MS = 60 * 60 * 1000;

let _valor = null;
let _em = 0;
let _voando = null;
let _falhouEm = 0;

async function busca() {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
        const r = await fetch(FONTE, { signal: ctl.signal });
        const j = await r.json();
        const bid = Number(j && j.USDBRL && j.USDBRL.bid);
        // Faixa larga só pra barrar resposta quebrada (0, NaN, centavos).
        if (!(bid > 2 && bid < 20)) throw new Error('cotação fora da faixa: ' + (j && j.USDBRL && j.USDBRL.bid));
        _valor = { brl: Math.round(bid * 10000) / 10000, em: new Date().toISOString() };
        _em = Date.now();
    } finally {
        clearTimeout(t);
    }
    return _valor;
}

async function usdBrl() {
    if (_valor && Date.now() - _em < VALIDADE_MS) return _valor;
    // Falhou há pouco: não segura cada requisição 4 s esperando a fonte de novo.
    if (Date.now() - _falhouEm < 5 * 60 * 1000) return _valor;
    if (!_voando) {
        _voando = busca()
            .catch((e) => {
                console.error('[cotacao] falhou:', e.message);
                _falhouEm = Date.now();
                const fixa = Number(process.env.COTACAO_USD_BRL);
                if (!_valor && fixa > 2 && fixa < 20) _valor = { brl: fixa, em: null, fixa: true };
                return _valor;
            })
            .finally(() => { _voando = null; });
    }
    return _voando;
}

module.exports = { usdBrl };
