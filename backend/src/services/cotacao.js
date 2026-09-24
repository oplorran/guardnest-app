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
// Data de hoje em Brasília no formato da PTAX (MM-DD-AAAA).
function hojePtax() {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date()).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
    return `${p.month}-${p.day}-${p.year}`;
}

// Em ordem: a primeira que responder vale. As três primeiras são do dia (ao
// vivo, ou o boletim PTAX do Banco Central); as duas últimas atualizam uma vez
// por dia e só entram se todas as outras falharem. A AwesomeAPI não respondia
// vinda da Render, e a tela ficava 1,4% abaixo do dólar do momento.
const FONTES = [
    ['awesomeapi', () => 'https://economia.awesomeapi.com.br/json/last/USD-BRL',
        (j) => j && j.USDBRL && j.USDBRL.bid],
    ['yahoo', () => 'https://query1.finance.yahoo.com/v8/finance/chart/BRL=X?range=1d&interval=1m',
        (j) => j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta.regularMarketPrice],
    ['ptax', () => 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaDia(moeda=@moeda,dataCotacao=@dataCotacao)'
        + `?@moeda='USD'&@dataCotacao='${hojePtax()}'&$format=json`,
        (j) => j && j.value && j.value.length && j.value[j.value.length - 1].cotacaoVenda],
    ['er-api', () => 'https://open.er-api.com/v6/latest/USD', (j) => j && j.rates && j.rates.BRL],
    ['frankfurter', () => 'https://api.frankfurter.app/latest?from=USD&to=BRL', (j) => j && j.rates && j.rates.BRL],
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
    for (const [nome, url, le] of FONTES) {
        try {
            const v = await umaFonte(url(), le);
            _valor = { brl: Math.round(v * 10000) / 10000, em: new Date().toISOString(), fonte: nome };
            _em = Date.now();
            // Guarda também quando deu certo: diz qual fonte na frente falhou.
            _erro = erros.length ? erros.join(' | ') : null;
            return _valor;
        } catch (e) {
            erros.push(nome + ': ' + e.message);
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
