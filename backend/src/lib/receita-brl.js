/**
 * Expressão SQL que converte o valor de uma venda para BRL.
 *
 * Existe porque a versão anterior, repetida em seis lugares, era:
 *
 *     CASE WHEN funnel_source = 'perfectpay' THEN value * cambio ELSE value END
 *
 * `funnel_source` nunca foi indicador de moeda — no resto do código ela é
 * PLATAFORMA ('main', 'affiliate', 'perfectpay'). Enquanto os códigos de
 * campanha (PPA25xxx) vazavam nessa coluna, e enquanto tráfego de Facebook
 * gravava 'FB' e blast de e-mail gravava 'email_blast_v4_en', nenhuma dessas
 * vendas casava com 'perfectpay' — e todas são em dólar. Resultado: o painel
 * exibia dólar com etiqueta de real em ~88% das linhas, dividindo a receita por
 * ~5,5 sem avisar.
 *
 * Pior que o erro de nível foi o degrau: em 28/08 a origem passou a ser gravada
 * como 'perfectpay', e da noite pro dia a fatia convertida saltou de ~0% pra
 * ~60% das vendas. No painel isso virou um pulo de R$ 21 mil (27/08) pra R$ 81
 * mil (29/08) sem nada ter acontecido no negócio. Qualquer comparação com o
 * passado atravessando essa data era inválida.
 *
 * A moeda de verdade vem do postback em `currency_enum_key`, presente desde
 * 28/08. Para as linhas anteriores sobra o palpite por idioma/país — conferido
 * contra as 1.938 vendas que trazem as duas informações: acerta 100%.
 */

/** Câmbio USD→BRL. Uma casa só de configuração, como já era. */
function cambio() {
    const frac = parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18');
    const taxa = Number.isFinite(frac) && frac > 0 ? 1 / frac : 1 / 0.18;
    return taxa.toFixed(2);
}

/**
 * Moeda da venda: a registrada pelo processador, ou o palpite por idioma/país.
 * @param {string} p prefixo da tabela, ex. 't.' quando a query usa alias
 */
function moedaSql(p = '') {
    return `COALESCE(
        NULLIF(UPPER(${p}raw_data->>'currency_enum_key'), ''),
        CASE WHEN ${p}funnel_language = 'pt' OR ${p}raw_data->>'País' = 'Brasil'
             THEN 'BRL' ELSE 'USD' END)`;
}

/**
 * Valor da venda em BRL. EUR entra como USD: são poucas vendas e o erro de
 * ~8% no câmbio é menor que o de 456% que a versão anterior cometia.
 * @param {string} p prefixo da tabela, ex. 't.' quando a query usa alias
 * @param {{ guardaNumerica?: boolean }} [opts] `guardaNumerica` devolve 0 quando
 *   `value` não é numérico, em vez de estourar o CAST. A coluna é varchar e
 *   guarda texto em alguns registros antigos.
 */
function receitaBrlSql(p = '', opts = {}) {
    const conv = `CASE WHEN ${moedaSql(p)} = 'BRL'
                 THEN CAST(${p}value AS DECIMAL)
                 ELSE CAST(${p}value AS DECIMAL) * ${cambio()} END`;
    if (!opts.guardaNumerica) return conv;
    return `CASE WHEN ${p}value ~ '^[0-9.]+$' THEN (${conv}) ELSE 0 END`;
}

module.exports = { receitaBrlSql, moedaSql, cambio };
