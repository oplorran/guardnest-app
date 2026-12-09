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
 * Cache em memória de 15 min porque a consulta abre o jsonb de 30 dias de vendas.
 * Se a consulta falhar, devolve null e o painel esconde a seção: link errado é
 * pior que link sem estatística.
 */

const pool = require('../database');
// Consultas de analytics são varreduras de 30-365 dias: vão no pool de leitura,
// que tem timeout de 90s e conexões próprias, para não disputar com os blasts.
const poolLeitura = pool.leitura || pool;
const { afiliacaoRemovida, REMOVIDOS, config, codigoValido } = require('./afiliados-mapa');
const { usdBrl } = require('./cotacao');

// Grupos de afiliação encerrada ficam fora dos agregados: as vendas deles são
// reais, mas contá-las diria a quem ficou que há concorrência onde não há mais,
// e o colocaria atrás de quem já saiu no ranking.
const FORA = `m.grupo NOT IN (SELECT grupo FROM afiliado_codigos
                               WHERE LOWER(email) = ANY($1::text[]))`;

// 15 min e não 6 h: a venda entra no banco na hora, pelo webhook, e com 6 h o
// painel ficava uma tarde inteira atrás do relatório da PerfectPay. A consulta
// leva ~7 s e roda uma vez por janela, não uma por afiliado.
const VALIDADE_MS = 15 * 60 * 1000;
let _cache = null;
let _em = 0;
let _voando = null;

/**
 * 30 dias de venda de afiliado, uma linha por front × afiliado.
 *
 * Por afiliado e não já somado por front, porque três perguntas só se respondem
 * com o afiliado na mão: quantos venderam NESTA semana (a concorrência real, não
 * a do mês), quanto do front depende de uma pessoa só, e quem é ela (só na
 * admin). Estorno entra junto: reembolso e chargeback reescrevem o status da
 * mesma transação, então sem eles o front com 11% de estorno parecia igual ao
 * de 5%.
 */
async function linhasFront() {
    const { rows } = await poolLeitura.queryRetry(`
        WITH v AS (
            SELECT t.status = 'approved' AS ap, t.created_at,
                   t.value::numeric AS venda,
                   -- Em dólar nas duas plataformas: a Paggins manda a comissão
                   -- na moeda do comprador, e somada crua dava 2.900% de
                   -- comissão sobre o bruto na tela de ofertas.
                   (${comissaoUsdInline()}) AS comissao,
                   x->>'affiliation_code' AS cod
              FROM transactions t,
                   jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
             WHERE t.status IN ('approved', 'refunded', 'chargeback')
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate')
               AND (x->>'affiliation_code') IS NOT NULL
               AND t.value ~ '^[0-9.]+$')
        SELECT m.funil, m.idioma, m.front, m.grupo,
               COUNT(*) FILTER (WHERE ap)::int AS vendas,
               COUNT(*) FILTER (WHERE ap AND v.created_at > NOW() - INTERVAL '7 days')::int AS v7,
               COUNT(*) FILTER (WHERE ap AND v.created_at <= NOW() - INTERVAL '7 days'
                                        AND v.created_at > NOW() - INTERVAL '14 days')::int AS v7ant,
               COUNT(*) FILTER (WHERE NOT ap)::int AS estornos,
               COALESCE(SUM(v.comissao) FILTER (WHERE ap), 0)::float8 AS comissao,
               COALESCE(SUM(v.venda) FILTER (WHERE ap), 0)::float8 AS bruto,
               COALESCE(SUM(v.comissao) FILTER (WHERE ap AND v.created_at > NOW() - INTERVAL '7 days'), 0)::float8 AS c7,
               COALESCE(SUM(v.venda) FILTER (WHERE ap AND v.created_at > NOW() - INTERVAL '7 days'), 0)::float8 AS b7
          FROM v
          JOIN afiliado_codigos m ON m.codigo = v.cod
         WHERE ${FORA}
         GROUP BY 1, 2, 3, 4`, [[...REMOVIDOS]]);
    return rows;
}

/**
 * Upsell de cada front, ligado pelo comprador.
 *
 * O upsell não tem funil nem idioma: é o mesmo cofre vendido depois de qualquer
 * front. Mas é o mesmo comprador (mesmo e-mail) do front que o afiliado trouxe,
 * então dá pra dizer quanto de upsell cada venda de front puxa. Medido: 98,5%
 * da comissão de upsell liga a um front do mesmo afiliado, e é o que mostra que
 * a venda de WhatsApp inglês vale ~US$ 94 pro afiliado, não os US$ 36 do front.
 */
async function upsellPorFront() {
    const { rows } = await poolLeitura.queryRetry(`
        WITH v AS (
            SELECT m.grupo, m.front, m.funil, m.idioma, LOWER(t.email) AS em, t.created_at,
                   (${comissaoUsdInline()}) AS comissao
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
             WHERE t.status = 'approved'
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate')
               AND t.value ~ '^[0-9.]+$'
               AND COALESCE(t.email, '') <> ''
               AND ${FORA}),
        fr AS (SELECT DISTINCT ON (grupo, em) grupo, em, funil, idioma FROM v
                WHERE front AND funil IS NOT NULL AND idioma IS NOT NULL
                ORDER BY grupo, em, created_at),
        up AS (SELECT grupo, em, SUM(comissao) AS c FROM v WHERE NOT front GROUP BY 1, 2)
        SELECT fr.funil, fr.idioma, COALESCE(SUM(up.c), 0)::float8 AS upsell
          FROM fr LEFT JOIN up USING (grupo, em)
         GROUP BY 1, 2`, [[...REMOVIDOS]]);
    return new Map(rows.map((r) => [`${r.funil}:${r.idioma}`, r.upsell]));
}

/**
 * Visitas e vendas por afiliado × front, nos últimos 7 dias.
 *
 * A visita é o page_view em funnel_events com ?ref=PPA… na URL. O WhatsApp
 * grava isso desde sempre; o Instagram só a partir do /api/insta/landing. Por
 * isso cada funil conta as vendas a partir da PRIMEIRA visita registrada nele:
 * dividir 7 dias de venda por 1 dia de visita daria conversão 7× maior. O
 * `desde` sai junto, e o painel só mostra com 2 dias ou mais de dado.
 *
 * No Instagram só vale o evento do /api/insta/landing. Antes dele já caía
 * page_url com ref de alguma página solta, e o MIN() do funil ia pra 7 dias
 * atrás: 7 dias de venda contra 1 de visita dava 9% de conversão, o filtro de
 * confiável descartava, e o Instagram nunca aparecia.
 */
async function visitas() {
    const { rows } = await poolLeitura.queryRetry(`
        WITH vis AS (
            -- ?ref= é o parâmetro dos links PerfectPay; ?aff= o dos links
            -- Paggins. Só com ref, todo afiliado Paggins aparecia sem visita
            -- nenhuma, e a conversão dele nunca saía.
            SELECT e.visitor_id, e.created_at, e.metadata->>'source' AS src,
                   UPPER(substring(e.page_url from '[?&](?:ref|aff)=([A-Za-z0-9]{4,})')) AS cod
              FROM funnel_events e
             WHERE e.created_at > NOW() - INTERVAL '7 days'
               AND e.page_url ~* '[?&](ref|aff)=[A-Z0-9]{4,}'),
        vm AS (
            SELECT m.grupo, m.funil, m.idioma, vis.visitor_id, vis.created_at
              FROM vis JOIN afiliado_codigos m ON m.codigo = vis.cod
             WHERE m.funil IS NOT NULL AND m.idioma IS NOT NULL AND ${FORA}
               AND (m.funil <> 'i' OR vis.src = 'insta-landing')),
        inicio AS (SELECT funil, MIN(created_at) AS ini FROM vm GROUP BY 1),
        v AS (
            SELECT grupo, funil, idioma, COUNT(DISTINCT visitor_id)::int AS visitantes
              FROM vm GROUP BY 1, 2, 3),
        s AS (
            SELECT m.grupo, m.funil, m.idioma, COUNT(*)::int AS vendas
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
              JOIN inicio i ON i.funil = m.funil
             WHERE t.status = 'approved' AND t.created_at >= i.ini
               AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.front AND ${FORA}
             GROUP BY 1, 2, 3)
        SELECT COALESCE(v.grupo, s.grupo) AS grupo, COALESCE(v.funil, s.funil) AS funil,
               COALESCE(v.idioma, s.idioma) AS idioma,
               COALESCE(v.visitantes, 0) AS visitantes, COALESCE(s.vendas, 0) AS vendas,
               i.ini AS desde
          FROM v FULL JOIN s ON s.grupo = v.grupo AND s.funil = v.funil AND s.idioma = v.idioma
          JOIN inicio i ON i.funil = COALESCE(v.funil, s.funil)`, [[...REMOVIDOS]]);
    return rows;
}

/** País de quem compra cada front, 30 dias. O webhook traz o ISO (US, AU, GB). */
async function paises() {
    const { rows } = await poolLeitura.queryRetry(`
        SELECT m.funil, m.idioma, UPPER(t.raw_data::jsonb -> 'customer' ->> 'country') AS pais,
               COUNT(*)::int AS n
          FROM transactions t
          CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
          JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
         WHERE t.status = 'approved' AND t.created_at > NOW() - INTERVAL '30 days'
           AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.front
           AND m.funil IS NOT NULL AND m.idioma IS NOT NULL
           AND COALESCE(t.raw_data::jsonb -> 'customer' ->> 'country', '') <> ''
           AND ${FORA}
         GROUP BY 1, 2, 3`, [[...REMOVIDOS]]);
    return rows;
}

/**
 * Dia da semana e hora das vendas de front de afiliado, 30 dias, em Brasília:
 * é o relógio do afiliado e o da conta de anúncio dele.
 */
async function horas() {
    const { rows } = await poolLeitura.queryRetry(`
        SELECT EXTRACT(ISODOW FROM t.created_at AT TIME ZONE '${TZ}')::int AS dow,
               EXTRACT(HOUR FROM t.created_at AT TIME ZONE '${TZ}')::int AS h,
               COUNT(*)::int AS n
          FROM transactions t
          CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
          JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
         WHERE t.status = 'approved' AND t.created_at > NOW() - INTERVAL '30 days'
           AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.front AND ${FORA}
         GROUP BY 1, 2`, [[...REMOVIDOS]]);
    const dia = [0, 0, 0, 0, 0, 0, 0];
    const hora = new Array(24).fill(0);
    for (const r of rows) { dia[r.dow - 1] += r.n; hora[r.h] += r.n; }
    return { dia, hora };
}

// Visitas por afiliado, guardadas da última consulta de desempenho: o placar
// usa, e não vale refazer a varredura de funnel_events a cada 15 minutos.
let _visitasGrupo = new Map();

const r1 = (n) => Math.round((n || 0) * 10) / 10;
const r2 = (n) => Math.round((n || 0) * 100) / 100;

/**
 * Soma as linhas por front. `nomes` (grupo -> nome) só vem da admin: o nome do
 * maior afiliado de cada front é dado de outra pessoa e não sai no painel.
 */
function agrega(rows, nomes, upsellDe) {
    const porFront = new Map();
    let upVendas = 0, upComissao = 0, totalComissao = 0, totalBruto = 0;
    let vendas = 0, estornos = 0;
    // Total do programa, pra o painel não parecer que só existem as médias:
    // quem olhava "US$ 5.712 por afiliado" achava que era o total da semana.
    const prog = { v7: 0, v30: 0, vf7: 0, vf30: 0, c7: 0, c30: 0, b7: 0, b30: 0 };
    for (const r of rows) {
        totalComissao += r.comissao; totalBruto += r.bruto;
        vendas += r.vendas; estornos += r.estornos;
        prog.v7 += r.v7; prog.v30 += r.vendas;
        prog.c7 += r.c7; prog.c30 += r.comissao;
        prog.b7 += r.b7; prog.b30 += r.bruto;
        if (r.front) { prog.vf7 += r.v7; prog.vf30 += r.vendas; }
        if (!(r.front && r.funil && r.idioma)) {
            upVendas += r.vendas; upComissao += r.comissao;
            continue;
        }
        const k = `${r.funil}:${r.idioma}`;
        const f = porFront.get(k) || {
            f: r.funil, l: r.idioma, vendas: 0, v7: 0, v7ant: 0, estornos: 0,
            comissaoTotal: 0, afiliados: 0, afiliados7: 0, topo: null,
        };
        f.vendas += r.vendas; f.v7 += r.v7; f.v7ant += r.v7ant;
        f.estornos += r.estornos; f.comissaoTotal += r.comissao;
        // Quantos afiliados diferentes rodam este front. Sem isto o volume total
        // mente: francês fez 41 vendas contra 832 do inglês, mas tem UM afiliado
        // contra 18, e por afiliado é 41 contra 46.
        if (r.vendas > 0) f.afiliados++;
        if (r.v7 > 0) f.afiliados7++;
        if (!f.topo || r.vendas > f.topo.vendas) f.topo = { grupo: r.grupo, vendas: r.vendas };
        porFront.set(k, f);
    }

    const fronts = [...porFront.values()].filter((f) => f.vendas > 0).map((f) => {
        // Front + o upsell que os compradores dele levaram. É o dinheiro que a
        // venda rende de verdade, e é por ele que o painel ordena.
        const upsell = (upsellDe && upsellDe.get(`${f.f}:${f.l}`)) || 0;
        const rende = f.comissaoTotal + upsell;
        const out = {
            f: f.f, l: f.l,
            vendas: f.vendas,
            v7: f.v7, v7ant: f.v7ant,
            afiliados: f.afiliados,
            afiliados7: f.afiliados7,
            // Vendas por afiliado: é o número que diz se o front funciona,
            // separado de quantas pessoas estão empurrando ele.
            porAfiliado: r1(f.vendas / f.afiliados),
            // O que ordena o painel, já com upsell. Vendas por afiliado sozinha
            // ignora que a comissão por venda varia entre fronts, e só o front
            // ignorava 60% do que o afiliado ganha.
            ganhoPorAfiliado: r2(rende / f.afiliados),
            comissao: r2(f.comissaoTotal / f.vendas),
            upsellPorVenda: r2(upsell / f.vendas),
            valorVenda: r2(rende / f.vendas),
            // Quanto dá pra pagar por venda no anúncio e empatar. Divide pelas
            // vendas estornadas também: o Meta cobra a compra que depois vira
            // chargeback, e ela não paga comissão.
            cpaMax: r2(rende / (f.vendas + f.estornos)),
            estornoPct: r1((100 * f.estornos) / (f.estornos + f.vendas)),
        };
        if (nomes) {
            out.comissaoTotal = r2(f.comissaoTotal);
            out.topo = {
                nome: nomes.get(f.topo.grupo) || null,
                pct: Math.round((100 * f.topo.vendas) / f.vendas),
            };
        }
        return out;
    });
    fronts.sort((a, b) => b.vendas - a.vendas);

    return {
        dias: 30,
        // Arredonda pra inteiro: 70,7% na tela viraria pergunta ("por que não
        // 70?"), e a variação entre fronts (69,9 a 70,5) não justifica decimal.
        pct: totalBruto ? Math.round((100 * totalComissao) / totalBruto) : null,
        fronts,
        vendasFront: fronts.reduce((s, x) => s + x.vendas, 0),
        upsell: upVendas ? {
            vendas: upVendas,
            comissao: r2(upComissao / upVendas),
            // Quanto de tudo que os afiliados ganharam veio de upsell. Medido:
            // 60%, e o afiliado nem sabe que ganha ali.
            parte: totalComissao ? Math.round((100 * upComissao) / totalComissao) : null,
        } : null,
        // Estorno do programa inteiro, pra o afiliado se comparar com a média.
        estornoPct: (vendas + estornos) ? r1((100 * estornos) / (vendas + estornos)) : null,
        programa: {
            v7: prog.v7, v30: prog.v30, vf7: prog.vf7, vf30: prog.vf30,
            c7: r2(prog.c7), c30: r2(prog.c30), b7: r2(prog.b7), b30: r2(prog.b30),
        },
    };
}

/**
 * Junta às ofertas o que vem de fora das vendas: conversão, país e horário.
 *
 * Conversão só com 2+ dias de visita registrada e 200+ visitantes, e só se der
 * até 5%: acima disso o dado de visita está furado (era o caso do Instagram,
 * com 545 visitantes pra ~200 vendas), e mostrar 37% de conversão seria pior
 * que não mostrar nada.
 */
const DOIS_DIAS = 2 * 864e5;
function convConfiavel(visitantes, vendas, desde, minimo = 200) {
    if (!desde || Date.now() - new Date(desde).getTime() < DOIS_DIAS) return false;
    return visitantes >= minimo && vendas / visitantes <= 0.05;
}

/** O tráfego de um afiliado por front, só onde a conversão é confiável. */
function trafegoDo(grupo) {
    return (_visitasGrupo.get(grupo) || [])
        .filter((v) => convConfiavel(v.visitantes, v.vendas, v.desde, 100))
        .map((v) => ({ ...v, conv: Math.round((10000 * v.vendas) / v.visitantes) / 100 }))
        .sort((a, b) => b.visitantes - a.visitantes);
}
function enriquece(d, vis, pais, hr) {
    const porFront = new Map();
    const porGrupo = new Map();
    for (const r of vis) {
        const k = `${r.funil}:${r.idioma}`;
        const f = porFront.get(k) || { visitantes: 0, vendas: 0, desde: r.desde };
        f.visitantes += r.visitantes; f.vendas += r.vendas;
        porFront.set(k, f);
        const g = porGrupo.get(r.grupo) || [];
        g.push({ f: r.funil, l: r.idioma, visitantes: r.visitantes, vendas: r.vendas, desde: r.desde });
        porGrupo.set(r.grupo, g);
    }
    _visitasGrupo = porGrupo;
    const paisDe = new Map();
    for (const r of pais) {
        const k = `${r.funil}:${r.idioma}`;
        const l = paisDe.get(k) || [];
        l.push({ pais: r.pais, n: r.n });
        paisDe.set(k, l);
    }
    for (const f of d.fronts) {
        const k = `${f.f}:${f.l}`;
        const v = porFront.get(k);
        if (v && convConfiavel(v.visitantes, v.vendas, v.desde)) {
            f.visitas = {
                visitantes: v.visitantes, vendas: v.vendas, desde: v.desde,
                conv: Math.round((10000 * v.vendas) / v.visitantes) / 100,
                // Quanto cada visitante rende, com upsell. É o teto do custo por
                // clique, do mesmo jeito que o cpaMax é o da venda.
                porVisitante: r2((v.vendas * f.valorVenda) / v.visitantes),
            };
        }
        // País só com 20+ vendas: com 11, "45% EUA" são 5 pessoas.
        const ps = (paisDe.get(k) || []).sort((a, b) => b.n - a.n);
        const tot = ps.reduce((s, x) => s + x.n, 0);
        if (tot >= 20) {
            f.paises = ps.slice(0, 4).map((x) => ({ pais: x.pais, pct: Math.round((100 * x.n) / tot) }))
                .filter((x) => x.pct >= 3);
        }
    }
    d.horas = hr;
    return d;
}

async function consulta() {
    const [rows, up, vis, pais, hr] = await Promise.all([
        linhasFront(), upsellPorFront(), visitas(), paises(), horas(),
    ]);
    return enriquece(agrega(rows, null, up), vis, pais, hr);
}

/**
 * Versão da admin: sempre fresca (é uma pessoa olhando, não 40) e com o nome
 * do maior afiliado de cada front.
 */
async function ofertasAdmin() {
    const [rows, { rows: n }, up, vis, pais, hr] = await Promise.all([
        linhasFront(),
        poolLeitura.queryRetry(`SELECT grupo, MAX(nome) nome FROM afiliado_codigos GROUP BY grupo`),
        upsellPorFront(), visitas(), paises(), horas(),
    ]);
    return enriquece(agrega(rows, new Map(n.map((x) => [x.grupo, x.nome])), up), vis, pais, hr);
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

const TZ = 'America/Sao_Paulo';

/** Os 30 dias do gráfico, de 29 dias atrás até hoje, no fuso de Brasília. */
function ultimosDias(n = 30) {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(fmt.format(new Date(Date.now() - i * 864e5)));
    return out;
}

/**
 * Nome da campanha a partir do utm_campaign. O Meta preenche "nome|id" pelo
 * parâmetro de URL {{campaign.name}}|{{campaign.id}}; o id não diz nada pro
 * afiliado. Quando o placeholder chega cru, o parâmetro foi colado no lugar
 * errado do anúncio e o Meta não substituiu — vale avisar, não esconder.
 */
function nomeCampanha(bruto) {
    const s = String(bruto || '').trim();
    if (!s) return { nome: null, cru: false };
    if (s.includes('{{')) return { nome: null, cru: true };
    return { nome: s.split('|')[0].trim().slice(0, 90) || s.slice(0, 90), cru: false };
}

// Preço em dólar e comissão em dólar de um pedido Paggins. affiliateCommission
// vem na moeda do comprador; dividir pelo totalAmount dá a taxa, e a taxa vezes
// o originalPrice é a parte do afiliado em dólar. commission_amount cru não
// serve: é a mesma comissão local e, somada, vira milhão.
const PRECO_PG = `CASE
            WHEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}')::numeric
            WHEN (t.raw_data::jsonb #>> '{originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{originalPrice}')::numeric
            ELSE NULL END`;
const LOCAL_PG = `CASE
            WHEN (t.raw_data::jsonb #>> '{_paggins,data,totalAmount}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{_paggins,data,totalAmount}')::numeric
            WHEN (t.raw_data::jsonb #>> '{totalAmount}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{totalAmount}')::numeric
            ELSE NULL END`;
// `x` é o alias do elemento de commission[] na consulta que usa isto. Quase
// toda consulta chama de `x`; a de origem chama de `af`, por isso o parâmetro.
function comLocal(x = 'x') {
    return `CASE
            WHEN (t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}')::numeric
            WHEN (t.raw_data::jsonb #>> '{affiliateCommission}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{affiliateCommission}')::numeric
            WHEN (${x}->>'commission_amount') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (${x}->>'commission_amount')::numeric
            ELSE NULL END`;
}
const COM_LOCAL = comLocal('x');
const COMISSAO_USD = `CASE
            WHEN pg AND preco IS NOT NULL AND local > 0 AND com_local IS NOT NULL
                THEN preco * LEAST(com_local / local, 1)
            WHEN NOT pg AND com_local IS NOT NULL THEN com_local
            ELSE 0 END`;
// A mesma conta, com o preço e a comissão escritos na hora, pra consulta que
// não passa pelo CTE (ritmo do dia, meta do mês e todas as rotas da admin).
// Sem String.replace: o cifrão do regex de número seria lido como pedaço da
// substituição. Exige `t` (transactions) e `x` (elemento de commission) no
// escopo da consulta.
function comissaoUsdInline(x = 'x') {
    const cl = comLocal(x);
    return `CASE
            WHEN t.transaction_id LIKE 'PP_PG_%' AND (${PRECO_PG}) IS NOT NULL
                 AND (${LOCAL_PG}) > 0 AND (${cl}) IS NOT NULL
                THEN (${PRECO_PG}) * LEAST((${cl}) / (${LOCAL_PG}), 1)
            WHEN t.transaction_id NOT LIKE 'PP_PG_%' AND (${cl}) IS NOT NULL
                THEN (${cl})
            ELSE 0 END`;
}
// O que fica com a casa, em dólar. Na PerfectPay o webhook traz a parte do
// produtor em commission[] (affiliation_type_enum = 1). Na Paggins não existe
// essa linha: o que sobra é o preço em dólar menos a comissão do afiliado.
// Sem isto a admin mostrava lucro zero em toda venda Paggins.
function casaUsdInline(x = 'x') {
    return `CASE
            WHEN t.transaction_id LIKE 'PP_PG_%'
                THEN GREATEST(COALESCE((${PRECO_PG}),
                                       CASE WHEN t.value ~ '^[0-9]+(\\.[0-9]+)?$' THEN t.value::numeric END, 0)
                              - (${comissaoUsdInline(x)}), 0)
            ELSE (SELECT COALESCE(SUM((y->>'commission_amount')::numeric), 0)
                    FROM jsonb_array_elements(COALESCE(t.raw_data::jsonb -> 'commission', '[]'::jsonb)) y
                   WHERE y->>'affiliation_type_enum' = '1') END`;
}
function faixaCorte(b) {
    const x = b || { n: 0, cheio: 0, c: 0, n7: 0, cheio7: 0, c7: 0 };
    return {
        vendas: x.n, cheio: r2(x.cheio), comissao: r2(x.c),
        vendas7: x.n7, cheio7: r2(x.cheio7), comissao7: r2(x.c7),
    };
}
function corteDe(g) {
    return { pontual: faixaCorte(g && g.pontual), recorrencia: faixaCorte(g && g.recorrencia) };
}
const CORTE_VAZIO = corteDe(null);

async function consultaPlacar() {
    // Uma varredura só pra tudo que o placar mostra: vendas e estornos, por dia
    // e por campanha. Estorno entra porque o reembolso e o chargeback reescrevem
    // o status da MESMA transação: a venda some do 'approved' e o número do
    // afiliado cai sem explicação. Medido em 30 dias: 871 chargebacks e 106
    // reembolsos contra 5.508 aprovadas, e 94% das estornadas mantêm o commission.
    //
    // Só entra pedido cujo commission traz o código dele. Renovação da Paggins
    // chega sem affiliateCode, então fica de fora: não dá pra saber de quem é
    // pelo pedido em si.
    const { rows } = await poolLeitura.queryRetry(`
        WITH lin AS (
            SELECT m.grupo, m.funil, m.idioma, m.front, t.status,
                   to_char(t.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS dia,
                   (t.created_at > NOW() - INTERVAL '7 days') AS ult7,
                   t.raw_data::jsonb -> 'metadata' ->> 'utm_campaign' AS campanha,
                   -- Nome do anúncio ({{ad.name}}|{{ad.id}}): 96% das vendas de
                   -- afiliado chegam com ele, e é o que diz qual criativo vende.
                   t.raw_data::jsonb -> 'metadata' ->> 'utm_content' AS anuncio,
                   (t.transaction_id LIKE 'PP_PG_%') AS pg,
                   lower(COALESCE(
                       t.raw_data::jsonb #>> '{_paggins,data,isSubscriptionRenewal}',
                       t.raw_data::jsonb #>> '{isSubscriptionRenewal}', '')) IN ('true','t','1') AS renov,
                   ${PRECO_PG} AS preco,
                   ${LOCAL_PG} AS local,
                   ${COM_LOCAL} AS com_local
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
             WHERE t.status IN ('approved', 'refunded', 'chargeback')
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate')
               AND t.value ~ '^[0-9.]+$'
               AND ${FORA}),
        v AS (
            SELECT *, ${COMISSAO_USD} AS comissao,
                   CASE WHEN pg THEN COALESCE(preco, 0) ELSE 0 END AS cheio
              FROM lin)
        SELECT grupo, funil, idioma, front, status, dia, ult7, campanha, anuncio, renov,
               COUNT(*)::int AS n,
               ROUND(SUM(comissao), 2)::float8 AS c,
               ROUND(SUM(cheio), 2)::float8 AS cheio
          FROM v
         GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10`, [[...REMOVIDOS]]);

    const dias = ultimosDias();
    const porGrupo = new Map();
    const faixa = () => ({ n: 0, cheio: 0, c: 0, n7: 0, cheio7: 0, c7: 0 });
    const novo = () => ({
        v30: 0, c30: 0, v7: 0, c7: 0,
        pontual: faixa(), recorrencia: faixa(),
        fronts: new Map(), upsell: { vendas: 0, comissao: 0 },
        serie: new Map(), campanhas: new Map(), anuncios: new Map(), semNome: 0,
        estornos: { reembolsos: 0, chargebacks: 0, comissao: 0 }, estornosFront: 0,
    });
    const campanhaDe = (g, nome) => {
        const x = g.campanhas.get(nome) || { nome, vendas: 0, comissao: 0, estornos: 0 };
        g.campanhas.set(nome, x);
        return x;
    };
    // O anúncio guarda também a campanha em que mais vendeu: "Vídeo 3" existe
    // em várias campanhas, e sem ela o afiliado não acha qual é.
    const anuncioDe = (g, nome, camp, n) => {
        const x = g.anuncios.get(nome) || { nome, vendas: 0, comissao: 0, estornos: 0, v7: 0, camps: new Map() };
        if (camp) x.camps.set(camp, (x.camps.get(camp) || 0) + (n || 0));
        g.anuncios.set(nome, x);
        return x;
    };
    for (const r of rows) {
        let g = porGrupo.get(r.grupo);
        if (!g) { g = novo(); porGrupo.set(r.grupo, g); }
        const c = r.c || 0;
        if (r.status !== 'approved') {
            if (r.status === 'chargeback') g.estornos.chargebacks += r.n;
            else g.estornos.reembolsos += r.n;
            g.estornos.comissao += c;
            if (r.front) g.estornosFront += r.n;
            // Estorno por campanha: o total dizia "12%" e não dizia qual
            // anúncio estava trazendo o comprador que pede o dinheiro de volta.
            const ce = nomeCampanha(r.campanha);
            if (ce.nome) campanhaDe(g, ce.nome).estornos += r.n;
            const ae = nomeCampanha(r.anuncio);
            if (ae.nome) anuncioDe(g, ae.nome, ce.nome, 0).estornos += r.n;
            continue;
        }
        const an = nomeCampanha(r.anuncio);
        if (an.nome) {
            const x = anuncioDe(g, an.nome, nomeCampanha(r.campanha).nome, r.n);
            x.vendas += r.n; x.comissao += c;
            if (r.ult7) x.v7 += r.n;
        }
        g.v30 += r.n; g.c30 += c;
        if (r.ult7) { g.v7 += r.n; g.c7 += c; }
        const lado = r.renov ? g.recorrencia : g.pontual;
        const cheio = r.cheio || 0;
        lado.n += r.n; lado.cheio += cheio; lado.c += c;
        if (r.ult7) { lado.n7 += r.n; lado.cheio7 += cheio; lado.c7 += c; }
        if (r.front && r.funil && r.idioma) {
            const k = `${r.funil}:${r.idioma}`;
            const f = g.fronts.get(k) || { f: r.funil, l: r.idioma, vendas: 0, comissao: 0 };
            f.vendas += r.n; f.comissao += c;
            g.fronts.set(k, f);
        } else {
            g.upsell.vendas += r.n;
            g.upsell.comissao += c;
        }
        const d = g.serie.get(r.dia) || { v: 0, c: 0 };
        d.v += r.n; d.c += c;
        g.serie.set(r.dia, d);
        const camp = nomeCampanha(r.campanha);
        if (camp.nome) {
            const x = campanhaDe(g, camp.nome);
            x.vendas += r.n; x.comissao += c;
        } else if (camp.cru) {
            g.semNome += r.n;
        }
    }

    // Campanha emprestada. O nome vem do navegador do comprador: quem clicou no
    // anúncio de A e comprou depois pelo link de B, sem utm, leva a campanha de
    // A pra venda de B. Medido: 5 de 524 campanhas, 7 vendas de 5.291. A venda
    // continua contando pra B; só o nome sai do placar dele, porque é o rótulo
    // de outra pessoa.
    const donoDa = new Map();
    for (const g of porGrupo.values()) {
        for (const c of g.campanhas.values()) donoDa.set(c.nome, (donoDa.get(c.nome) || 0) + c.vendas);
    }
    for (const g of porGrupo.values()) {
        for (const [nome, c] of g.campanhas) {
            const total = donoDa.get(nome);
            // Campanha só de estorno, sem venda aprovada, também sai: não entra na
            // lista, que é ordenada por comissão, e sobraria no "e mais N".
            if (!c.vendas || (c.vendas <= 2 && total - c.vendas >= 3 * c.vendas)) g.campanhas.delete(nome);
        }
    }

    // Ranking só entre quem vendeu: um grupo com estorno e nenhuma aprovada
    // aparece no agregado, mas não "vendeu nos últimos 30 dias".
    const ordem = [...porGrupo.entries()]
        .filter(([, g]) => g.v30 > 0)
        .sort((a, b) => b[1].c30 - a[1].c30);
    const deQuantos = ordem.length;
    const final = new Map();
    const pronto = (g, posicao) => {
        const vf = [...g.fronts.values()].reduce((s, f) => s + f.vendas, 0);
        return {
            v30: g.v30, c30: r2(g.c30), v7: g.v7, c7: r2(g.c7),
            corte: corteDe(g),
            posicao, deQuantos,
            // O mesmo "quanto vale uma venda" das ofertas, só que dele: tudo o
            // que ganhou (front + upsell) sobre as vendas de front que trouxe. O
            // custo máximo divide também pelas estornadas, que o Meta cobra e
            // não pagam.
            valorVenda: vf ? r2(g.c30 / vf) : null,
            cpaMax: vf ? r2(g.c30 / (vf + g.estornosFront)) : null,
            fronts: [...g.fronts.values()].sort((x, y) => y.vendas - x.vendas)
                .map((f) => ({ ...f, comissao: r2(f.comissao) })),
            upsell: g.upsell.vendas ? { vendas: g.upsell.vendas, comissao: r2(g.upsell.comissao) } : null,
            serie: dias.map((d) => {
                const x = g.serie.get(d);
                return { d, v: x ? x.v : 0, c: x ? r2(x.c) : 0 };
            }),
            // Cada campanha com o estorno dela, pra a lista poder ser ordenada
            // por comissão OU por estorno na tela. Manda até 30 por comissão
            // (o afiliado grande tem 199), o suficiente pra ele achar as ruins.
            campanhas: [...g.campanhas.values()].sort((a, b) => b.comissao - a.comissao)
                .slice(0, 30).map((x) => {
                    const tot = x.vendas + (x.estornos || 0);
                    return { nome: x.nome, vendas: x.vendas, comissao: r2(x.comissao),
                        estornos: x.estornos || 0, estornoPct: tot ? r1((100 * (x.estornos || 0)) / tot) : 0 };
                }),
            // As piores por estorno, com amostra mínima de 5 compras: é o que o
            // afiliado quer pausar, e some no meio das 199 ordenadas por comissão.
            campanhasPiores: [...g.campanhas.values()]
                .filter((x) => x.estornos > 0 && (x.vendas + x.estornos) >= 5)
                .map((x) => {
                    const tot = x.vendas + x.estornos;
                    return { nome: x.nome, vendas: x.vendas, comissao: r2(x.comissao),
                        estornos: x.estornos, estornoPct: r1((100 * x.estornos) / tot) };
                })
                .sort((a, b) => b.estornoPct - a.estornoPct).slice(0, 6),
            campanhasTotal: g.campanhas.size,
            // Por anúncio (criativo): até 30 por comissão, com estorno e vendas
            // dos últimos 7 dias — o que está vendendo AGORA é o que se escala.
            anuncios: [...g.anuncios.values()].filter((x) => x.vendas > 0)
                .sort((a, b) => b.comissao - a.comissao).slice(0, 30).map((x) => {
                    const tot = x.vendas + x.estornos;
                    const camp = [...x.camps.entries()].sort((a, b) => b[1] - a[1])[0];
                    return { nome: x.nome, vendas: x.vendas, v7: x.v7, comissao: r2(x.comissao), estornos: x.estornos,
                        estornoPct: tot ? r1((100 * x.estornos) / tot) : 0, campanha: camp ? camp[0] : null };
                }),
            anunciosTotal: [...g.anuncios.values()].filter((x) => x.vendas > 0).length,
            semNome: g.semNome,
            estornos: (g.estornos.reembolsos || g.estornos.chargebacks)
                ? { ...g.estornos, comissao: r2(g.estornos.comissao) } : null,
        };
    };
    ordem.forEach(([grupo, g], i) => {
        const p = pronto(g, i + 1);
        // Quanto falta pra passar o de cima: uma meta concreta em vez de só a
        // posição.
        p.faltaSubir = i > 0 ? r2(ordem[i - 1][1].c30 - g.c30) : null;
        // O líder não tinha o que perseguir. Mostra a folga sobre o 2º, que já
        // está na mão do ranking, pra o melhor afiliado ter um número também.
        p.frente = i === 0 && ordem[1] ? r2(g.c30 - ordem[1][1].c30) : null;
        final.set(grupo, p);
    });
    // Quem só teve estorno fica fora do ranking, mas não fora do placar.
    for (const [grupo, g] of porGrupo) if (!final.has(grupo)) final.set(grupo, pronto(g, null));
    final.deQuantos = deQuantos;
    return final;
}

/**
 * Campanhas de todos os afiliados com estorno alto, pra admin.
 *
 * Sai das piores de cada um que o placar já calcula. Corte de 10 compras e 30%:
 * o programa está em ~13%, e abaixo de 10 compras 3 chargebacks já dão 30%.
 * Ordena por quantidade de estorno, não por %: é o número de chargebacks que
 * pesa na conta de recebimento.
 */
async function campanhasRisco(nomes) {
    const p = await placarTodos();
    if (!p) return [];
    const out = [];
    for (const [grupo, x] of p) {
        for (const c of x.campanhasPiores || []) {
            if (c.vendas + c.estornos < 10 || c.estornoPct < 30) continue;
            out.push({ grupo, nome: (nomes && nomes.get(grupo)) || null, campanha: c.nome,
                vendas: c.vendas, estornos: c.estornos, estornoPct: c.estornoPct });
        }
    }
    return out.sort((a, b) => b.estornos - a.estornos);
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
    if (!codigoValido(cod)) return { ok: false, motivo: 'formato' };
    if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(mail)) return { ok: false, motivo: 'email_invalido' };
    if (afiliacaoRemovida(mail)) return { ok: false, motivo: 'removido' };

    // Confere pelo GRUPO, como o /api/links faz: o e-mail chega por venda e por
    // planilha e só existe em algumas linhas do afiliado. Conferindo a linha do
    // código colado, o dono legítimo recebia os links e o placar sumia calado.
    // Grupo sem e-mail nenhum não passa aqui, ao contrário dos links: o que sai
    // é faturamento.
    const { rows } = await poolLeitura.queryRetry(`
        SELECT grupo, MAX(nome) nome FROM afiliado_codigos
         WHERE grupo = (SELECT grupo FROM afiliado_codigos WHERE codigo = $1)
         GROUP BY grupo
        HAVING BOOL_OR(LOWER(email) = $2)`, [cod, mail]);
    if (!rows.length) return { ok: false, motivo: 'nao_confere' };
    return placarDoGrupo(rows[0].grupo, rows[0].nome);
}

/**
 * Hoje até agora contra ontem até a mesma hora, em Brasília.
 *
 * "Hoje US$ 3.839 · ontem US$ 4.790" comparava meio dia com um dia inteiro, e às
 * 16h todo dia parecia pior. Fora do cache do placar: são 2 dias de um grupo só,
 * e é o número que o afiliado abre o painel pra ver.
 */
async function ritmoDoGrupo(grupo) {
    const { rows } = await poolLeitura.queryRetry(`
        WITH s AS (
            SELECT ${comissaoUsdInline()} AS c,
                   (t.created_at AT TIME ZONE '${TZ}')::date AS dia,
                   (t.created_at AT TIME ZONE '${TZ}')::time AS hora
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
             WHERE t.status = 'approved' AND t.created_at > NOW() - INTERVAL '50 hours'
               AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.grupo = $1),
        agora AS (SELECT (NOW() AT TIME ZONE '${TZ}')::date AS d, (NOW() AT TIME ZONE '${TZ}')::time AS h)
        SELECT COUNT(*) FILTER (WHERE s.dia = a.d)::int AS vh,
               COALESCE(SUM(s.c) FILTER (WHERE s.dia = a.d), 0)::float8 AS ch,
               COUNT(*) FILTER (WHERE s.dia = a.d - 1 AND s.hora <= a.h)::int AS vo,
               COALESCE(SUM(s.c) FILTER (WHERE s.dia = a.d - 1 AND s.hora <= a.h), 0)::float8 AS co,
               to_char(a.h, 'HH24:MI') AS hora
          FROM agora a LEFT JOIN s ON TRUE
         GROUP BY a.d, a.h`, [grupo]);
    const r = rows[0];
    if (!r) return null;
    return { hora: r.hora, hoje: { v: r.vh, c: r2(r.ch) }, ontem: { v: r.vo, c: r2(r.co) } };
}

/**
 * Meta do mês do afiliado: as faixas que você cadastrou na admin (em reais) e a
 * comissão dele no mês de calendário, em Brasília (em dólar; o painel converte
 * pela mesma cotação do resto da tela). Sem faixas cadastradas, null e o card
 * não aparece.
 */
async function metaDoGrupo(grupo) {
    const cfg = await config('metas');
    if (!cfg || !Array.isArray(cfg.faixas) || !cfg.faixas.length) return null;
    const { rows } = await poolLeitura.queryRetry(`
        SELECT COALESCE(SUM(${comissaoUsdInline()}), 0)::float8 AS c
          FROM transactions t
          CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
          JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
         WHERE t.status = 'approved' AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.grupo = $1
           AND t.created_at >= (date_trunc('month', NOW() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}')`, [grupo]);
    return { c: r2(rows[0] ? rows[0].c : 0), faixas: cfg.faixas };
}

/**
 * O placar de um grupo, sem conferência nenhuma. Quem chama é o placar() acima,
 * depois de conferir o par, ou a admin, que já está atrás do login.
 */
async function placarDoGrupo(grupo, nome) {
    // As visitas saem da consulta de desempenho (cache de 15 min); garante que ela
    // rodou ao menos uma vez neste processo.
    if (!_visitasGrupo.size) await desempenho();
    const [todos, ritmo, meta] = await Promise.all([
        placarTodos(),
        ritmoDoGrupo(grupo).catch((e) => { console.error('[afiliados] ritmo:', e.message); return null; }),
        metaDoGrupo(grupo).catch((e) => { console.error('[afiliados] meta:', e.message); return null; }),
    ]);
    if (!todos) return { ok: false, motivo: 'indisponivel' };
    const meu = todos.get(grupo);
    // Sem venda em 30 dias o grupo nem aparece no agregado. Devolve zerado em vez
    // de "não confere": ele conferiu, só não vendeu, e são 22 dos 40 nesse caso.
    return {
        ok: true,
        nome: nome || null,
        dias: 30,
        ...(meu || {
            v30: 0, c30: 0, v7: 0, c7: 0, corte: CORTE_VAZIO, fronts: [], upsell: null,
            posicao: null, deQuantos: todos.deQuantos, faltaSubir: null, frente: null,
            serie: ultimosDias().map((d) => ({ d, v: 0, c: 0 })),
            campanhas: [], campanhasPiores: [], campanhasTotal: 0, anuncios: [], anunciosTotal: 0, semNome: 0, estornos: null,
        }),
        // Visitas dos links dele e quanto converteram, por front.
        trafego: trafegoDo(grupo),
        ritmo,
        meta,
    };
}

/* ------------------------------------------------------------- exportar CSV */

const REDE = { i: 'Instagram', w: 'WhatsApp', t: 'Tinder' };
const IDIOMA = { en: 'Inglês', es: 'Espanhol', pt: 'Português', fr: 'Francês', it: 'Italiano', de: 'Alemão' };
const STATUS_PT = { approved: 'Aprovada', refunded: 'Reembolsada', chargeback: 'Chargeback' };

/**
 * Uma linha por venda dos últimos 90 dias do afiliado, pra ele conferir com a
 * PerfectPay. Confere o par código+e-mail antes, igual ao placar: o que sai é
 * faturamento. 90 dias e não 30 porque a conferência costuma olhar mais atrás.
 */
async function vendasCsv({ codigo, email }) {
    const cod = String(codigo || '').trim().toUpperCase();
    const mail = String(email || '').trim().toLowerCase();
    if (!codigoValido(cod)) return { ok: false, motivo: 'formato' };
    if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(mail)) return { ok: false, motivo: 'email_invalido' };
    if (afiliacaoRemovida(mail)) return { ok: false, motivo: 'removido' };

    const { rows: dono } = await poolLeitura.queryRetry(`
        SELECT grupo FROM afiliado_codigos
         WHERE grupo = (SELECT grupo FROM afiliado_codigos WHERE codigo = $1)
         GROUP BY grupo HAVING BOOL_OR(LOWER(email) = $2)`, [cod, mail]);
    if (!dono.length) return { ok: false, motivo: 'nao_confere' };

    const { rows } = await poolLeitura.queryRetry(`
        SELECT to_char(t.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS quando,
               t.product, t.status, m.funil, m.idioma, m.front,
               (x->>'commission_amount')::numeric AS comissao,
               split_part(t.raw_data::jsonb -> 'metadata' ->> 'utm_campaign', '|', 1) AS campanha
          FROM transactions t
          CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
          JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
         WHERE m.grupo = $1 AND t.status IN ('approved', 'refunded', 'chargeback')
           AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate')
           AND t.created_at > NOW() - INTERVAL '90 days'
         ORDER BY t.created_at DESC`, [dono[0].grupo]);

    const esc = (v) => {
        const s = String(v == null ? '' : v);
        return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    // Dólar é o que a PerfectPay registra e o que confere com o relatório dela;
    // o real vem ao lado, na cotação de hoje, igual ao painel.
    const cot = await usdBrl();
    const cab = ['Data', 'Produto', 'Rede', 'Idioma', 'Tipo', 'Campanha', 'Comissão US$',
        ...(cot ? [`Comissão R$ (US$ 1 = R$ ${cot.brl.toFixed(2)})`] : []), 'Status'];
    const linhas = [cab.join(',')];
    for (const r of rows) {
        linhas.push([
            r.quando, r.product,
            r.funil ? (REDE[r.funil] || r.funil) : '', r.idioma ? (IDIOMA[r.idioma] || r.idioma) : '',
            r.front ? 'Front' : 'Upsell',
            (r.campanha || '').includes('{{') ? '' : (r.campanha || ''),
            r.comissao != null ? Number(r.comissao).toFixed(2) : '',
            ...(cot ? [r.comissao != null ? (Number(r.comissao) * cot.brl).toFixed(2) : ''] : []),
            STATUS_PT[r.status] || r.status,
        ].map(esc).join(','));
    }
    // BOM pro Excel abrir com acento certo.
    return { ok: true, csv: '\uFEFF' + linhas.join('\r\n'), linhas: rows.length };
}

module.exports = {
    desempenho, placar, placarDoGrupo, ofertasAdmin, vendasCsv, campanhasRisco, ritmoDoGrupo,
    // Pedaços de SQL pra admin somar comissão e casa em dólar com a MESMA conta
    // do placar. Antes cada rota tinha a sua, e a da admin somava moeda local.
    comissaoUsdInline, casaUsdInline,
};
