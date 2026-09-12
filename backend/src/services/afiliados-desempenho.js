'use strict';

/**
 * Números reais por front, pro painel do afiliado parar de tratar os 11 links
 * como se valessem o mesmo.
 *
 * O painel listava os links em ordem de idioma. Um afiliado novo abria, pegava o
 * primeiro e podia ir promover alemão, que fez 3 vendas em 30 dias, enquanto
 * inglês fez 1.448 das 1.523 vendas de front (95%). Aqui sai a ordem medida.
 *
 * A comissão vem do commission_amount do webhook, filtrando
 * affiliation_type_enum = 5 (afiliado; 1 é produtor e 0 é a PerfectPay). Medido
 * em 30 dias: 70,7% do bruto vai pro afiliado, e cada front fica entre 69,9% e
 * 70,5% — uniforme o suficiente pra mostrar "você recebe 70%" sem ressalva.
 *
 * A ligação é pelo affiliation_code da própria comissão, NÃO por
 * transactions.funnel_source. Os dois caminhos parecem equivalentes e não são:
 * funnel_source é o src do funil, então a venda de upsell herda o código do
 * front e infla o front. Foi o que me fez medir "WhatsApp = 90% do dinheiro"
 * contra os 6.744 do funnel_source, quando pela comissão o WhatsApp inglês faz
 * 830 e o Instagram inglês 618 — parelhos. O affiliation_code é o código que
 * REALMENTE recebeu aquela comissão.
 *
 * Cache em memória de 6h porque a consulta abre o jsonb de 30 dias de vendas e o
 * número muda devagar. Se a consulta falhar, devolve null e o painel esconde a
 * seção: link errado é pior que link sem estatística.
 */

const pool = require('../database');

const VALIDADE_MS = 6 * 60 * 60 * 1000;
let _cache = null;
let _em = 0;
let _voando = null;

async function consulta() {
    // Uma passada só: separa front de upsell no mesmo agregado, porque as duas
    // linhas do painel saem daqui (a ordem dos links e o "ganha nos upsells").
    const { rows } = await pool.queryRetry(`
        WITH v AS (
            SELECT t.value::numeric AS venda,
                   (x->>'commission_amount')::numeric AS comissao,
                   x->>'affiliation_code' AS cod
              FROM transactions t,
                   jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
             WHERE t.status = 'approved'
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND (x->>'affiliation_type_enum') = '5'
               AND (x->>'affiliation_code') IS NOT NULL
               AND t.value ~ '^[0-9.]+$')
        SELECT m.funil, m.idioma, m.front,
               COUNT(*)::int AS vendas,
               ROUND(AVG(v.comissao), 2)::float8 AS comissao_media,
               ROUND(SUM(v.comissao), 2)::float8 AS comissao_total,
               ROUND(SUM(v.venda), 2)::float8 AS bruto
          FROM v
          JOIN afiliado_codigos m ON m.codigo = v.cod
         GROUP BY 1, 2, 3`);

    const fronts = [];
    let upVendas = 0, upComissao = 0, totalComissao = 0, totalBruto = 0;
    for (const r of rows) {
        totalComissao += r.comissao_total || 0;
        totalBruto += r.bruto || 0;
        if (r.front && r.funil && r.idioma) {
            fronts.push({
                f: r.funil, l: r.idioma,
                vendas: r.vendas,
                comissao: r.comissao_media,
            });
        } else {
            upVendas += r.vendas;
            upComissao += r.comissao_total || 0;
        }
    }
    fronts.sort((a, b) => b.vendas - a.vendas);

    const vendasFront = fronts.reduce((s, x) => s + x.vendas, 0);
    return {
        dias: 30,
        // Arredonda pra inteiro: 70,7% na tela viraria pergunta ("por que não
        // 70?"), e a variação entre fronts (69,9 a 70,5) não justifica decimal.
        pct: totalBruto ? Math.round((100 * totalComissao) / totalBruto) : null,
        fronts,
        vendasFront,
        upsell: upVendas
            ? { vendas: upVendas, comissao: Math.round((upComissao / upVendas) * 100) / 100 }
            : null,
    };
}

/**
 * Devolve o desempenho, do cache quando fresco.
 *
 * Enquanto uma consulta está voando, as outras esperam a MESMA promessa em vez
 * de abrirem a sua: são 11 links por afiliado e a página pede uma vez, mas 40
 * afiliados chegando junto abririam 40 varreduras de jsonb ao mesmo tempo.
 */
async function desempenho() {
    if (_cache && Date.now() - _em < VALIDADE_MS) return _cache;
    if (_voando) return _voando;
    _voando = consulta()
        .then((d) => { _cache = d; _em = Date.now(); return d; })
        .catch((e) => {
            console.error('[afiliados] desempenho falhou:', e.message);
            // Devolve o cache velho se houver: número de ontem é melhor que
            // nenhum. Sem cache, null, e o painel esconde a seção.
            return _cache || null;
        })
        .finally(() => { _voando = null; });
    return _voando;
}

module.exports = { desempenho };
