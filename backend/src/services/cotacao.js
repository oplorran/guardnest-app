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
// Em ordem: a primeira que responder vale. A AwesomeAPI é a comercial ao vivo,
// mas falhou vinda do servidor da Render; as outras duas são reserva (a última
// é a referência diária do BCE).
const FONTES = [
    ['https://economia.awesomeapi.com.br/json/last/USD-BRL', (j) => j && j.USDBRL && j.USDBRL.bid],
    ['https://open.er-api.com/v6/latest/USD', (j) => j && j.rates && j.rates.BRL],
    ['https://api.frankfurter.app/latest?from=USD&to=BRL', (j) => j && j.rates && j.rates.BRL],
];
const VALIDADE_MS = 60 * 60 * 1000;

let _valor = null;
let _em = 0;
let _voando = null;
let _falhouEm = 0;
let _erro = null;

async function umaFonte(url, le) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
        const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (painel-afiliados)' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const v = Number(le(await r.json()));
        // Faixa larga só pra barrar resposta quebrada (0, NaN, centavos).
        if (!(v > 2 && v < 20)) throw new Error('fora da faixa: ' + v);
        return v;
    } finally {
        clearTimeout(t);
    }
}

async function busca() {
    const erros = [];
    for (const [url, le] of FONTES) {
        try {
            const v = await umaFonte(url, le);
            _valor = { brl: Math.round(v * 10000) / 10000, em: new Date().toISOString() };
            _em = Date.now();
            return _valor;
        } catch (e) {
            erros.push(new URL(url).host + ': ' + e.message);
        }
    }
    throw new Error(erros.join(' | '));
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
                _erro = e.message;
                const fixa = Number(process.env.COTACAO_USD_BRL);
                if (!_valor && fixa > 2 && fixa < 20) _valor = { brl: fixa, em: null, fixa: true };
                return _valor;
            })
            .finally(() => { _voando = null; });
    }
    return _voando;
}

module.exports = { usdBrl, ultimoErro: () => _erro };
