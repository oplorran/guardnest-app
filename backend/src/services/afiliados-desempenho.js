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
const { afiliacaoRemovida } = require('./afiliados-mapa');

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
               -- Quantos afiliados diferentes rodam este front. Sem isto o
               -- volume total mente: francês fez 41 vendas contra 832 do inglês,
               -- mas tem UM afiliado contra 18, e por afiliado é 41 contra 46.
               COUNT(DISTINCT m.grupo)::int AS afiliados,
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
                afiliados: r.afiliados,
                // Vendas por afiliado: é o número que diz se o front funciona,
                // separado de quantas pessoas estão empurrando ele.
                porAfiliado: r.afiliados
                    ? Math.round((r.vendas / r.afiliados) * 10) / 10 : null,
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

/* ------------------------------------------------------------------ placar */

/**
 * Placar por afiliado: quanto ELE vendeu e recebeu.
 *
 * Uma consulta só serve os 40, agrupando por grupo do mapa, e fica em cache de
 * 15 min. O caminho óbvio seria consultar por afiliado quando ele pede, mas cada
 * consulta abre o jsonb de 30 dias de vendas (~1,2s), e 40 afiliados chegando
 * junto abririam 40 varreduras iguais. Como o agregado por grupo custa o mesmo
 * que o de um, o placar de todos sai de uma vez — e a posição no ranking sai de
 * graça, que consultando um por vez seria impossível.
 */
const PLACAR_MS = 15 * 60 * 1000;
let _placar = null;
let _placarEm = 0;
let _placarVoando = null;

async function consultaPlacar() {
    const { rows } = await pool.queryRetry(`
        WITH v AS (
            SELECT m.grupo, m.funil, m.idioma, m.front,
                   t.created_at,
                   t.value::numeric AS venda,
                   (x->>'commission_amount')::numeric AS comissao
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
             WHERE t.status = 'approved'
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND (x->>'affiliation_type_enum') = '5'
               AND t.value ~ '^[0-9.]+$')
        SELECT grupo, funil, idioma, front,
               COUNT(*)::int AS v30,
               ROUND(SUM(comissao), 2)::float8 AS c30,
               COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS v7,
               COALESCE(ROUND(SUM(comissao) FILTER (
                   WHERE created_at > NOW() - INTERVAL '7 days'), 2), 0)::float8 AS c7
          FROM v
         GROUP BY 1, 2, 3, 4`);

    const porGrupo = new Map();
    for (const r of rows) {
        let g = porGrupo.get(r.grupo);
        if (!g) {
            g = { v30: 0, c30: 0, v7: 0, c7: 0, fronts: [], upsell: { vendas: 0, comissao: 0 } };
            porGrupo.set(r.grupo, g);
        }
        g.v30 += r.v30; g.c30 += r.c30 || 0;
        g.v7 += r.v7; g.c7 += r.c7 || 0;
        if (r.front && r.funil && r.idioma) {
            g.fronts.push({ f: r.funil, l: r.idioma, vendas: r.v30, comissao: r.c30 || 0 });
        } else {
            g.upsell.vendas += r.v30;
            g.upsell.comissao += r.c30 || 0;
        }
    }

    // Posição no ranking dos últimos 30 dias. Calculada aqui porque só faz
    // sentido com todos na mão.
    const ordem = [...porGrupo.entries()].sort((a, b) => b[1].c30 - a[1].c30);
    ordem.forEach(([grupo, g], i) => {
        g.posicao = i + 1;
        g.deQuantos = ordem.length;
        g.fronts.sort((x, y) => y.vendas - x.vendas);
        g.c30 = Math.round(g.c30 * 100) / 100;
        g.c7 = Math.round(g.c7 * 100) / 100;
        g.upsell.comissao = Math.round(g.upsell.comissao * 100) / 100;
        porGrupo.set(grupo, g);
    });
    return porGrupo;
}

async function placarTodos() {
    if (_placar && Date.now() - _placarEm < PLACAR_MS) return _placar;
    if (_placarVoando) return _placarVoando;
    _placarVoando = consultaPlacar()
        .then((p) => { _placar = p; _placarEm = Date.now(); return p; })
        .catch((e) => {
            console.error('[afiliados] placar falhou:', e.message);
            return _placar || null;
        })
        .finally(() => { _placarVoando = null; });
    return _placarVoando;
}

/**
 * Confere o par código + e-mail e devolve o placar do afiliado.
 *
 * A conferência do par é o que separa o placar dos links. Link pode sair só com
 * o código porque o código já circula: ele vai dentro de todo anúncio do
 * afiliado, no ?ref= da URL. Faturamento não pode sair com o mesmo critério, ou
 * qualquer um que visse um anúncio leria quanto aquele afiliado ganha. O e-mail
 * não circula, então exigir os dois juntos custa nada pro dono e barra quem só
 * pegou o código na rua.
 *
 * Não é prova criptográfica de identidade, e não finjo que seja: quem souber o
 * e-mail E o código de alguém entra. É bem mais forte que a senha única do
 * portão, que hoje protege tudo, e não depende de e-mail chegar na caixa — o
 * que importa num projeto que já tem problema de entregabilidade.
 */
async function placar({ codigo, email }) {
    const cod = String(codigo || '').trim().toUpperCase();
    const mail = String(email || '').trim().toLowerCase();
    if (!/^PPA[0-9A-Z]{3,}$/.test(cod)) return { ok: false, motivo: 'formato' };
    if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(mail)) return { ok: false, motivo: 'email_invalido' };
    if (afiliacaoRemovida(mail)) return { ok: false, motivo: 'removido' };

    const { rows } = await pool.queryRetry(
        `SELECT grupo, nome FROM afiliado_codigos
          WHERE codigo = $1 AND LOWER(email) = $2 LIMIT 1`, [cod, mail]);
    if (!rows.length) return { ok: false, motivo: 'nao_confere' };

    const todos = await placarTodos();
    if (!todos) return { ok: false, motivo: 'indisponivel' };
    const meu = todos.get(rows[0].grupo);
    // Sem venda em 30 dias o grupo nem aparece no agregado. Devolve zerado em vez
    // de "não confere": ele conferiu, só não vendeu, e são 22 dos 40 nesse caso.
    return {
        ok: true,
        nome: rows[0].nome || null,
        dias: 30,
        ...(meu || { v30: 0, c30: 0, v7: 0, c7: 0, fronts: [], upsell: null,
            posicao: null, deQuantos: todos.size }),
    };
}

module.exports = { desempenho, placar };
