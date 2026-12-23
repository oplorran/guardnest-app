'use strict';

/**
 * Cadastro manual de códigos de afiliado.
 *
 * Fica atrás do authenticateToken, e não no portão do painel /afiliados, por um
 * motivo concreto: quem cadastra código decide de quem é o código. Se isto
 * morasse no painel do afiliado, qualquer afiliado poderia se atribuir os
 * códigos de outro e passaria a ver os links dele.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
// Analytics/relatórios usam o pool de leitura (timeout 90s, conexões próprias):
// são varreduras pesadas que não podem disputar vaga com os crons de blast.
const poolLeitura = pool.leitura || pool;
const mapa = require('../services/afiliados-mapa');
const codigoDoGateway = require('../services/codigo-do-gateway');
const plataformaDoProduto = require('../services/plataforma-do-produto');

// Letra do funil na tabela `afiliado_codigos` (mesma do mapa e dos links).
const LETRA_FUNIL = { whatsapp: 'w', instagram: 'i', tinder: 't', snapchat: 's', lovetrack: 'lovetrack' };
const { leTabela } = require('../services/xlsx-simples');
const { baseLinks } = require('../lib/link-base');
const { ofertasAdmin, placarDoGrupo, campanhasRisco, comissaoUsdInline, casaUsdInline } = require('../services/afiliados-desempenho');
// Comissão do afiliado e parte da casa, em dólar, nas duas plataformas. É a
// mesma conta do placar que o afiliado vê; a admin somava commission_amount
// cru, que na Paggins vem na moeda do comprador (US$ 218 mil de comissão sobre
// US$ 7 mil de venda, numa tela só).
const COMISSAO_USD = comissaoUsdInline();
const CASA_USD = casaUsdInline();
const EH_AFILIADO = `((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate')`;
const { usdBrl, ultimoErro } = require('../services/cotacao');
const relatorio = require('../services/afiliados-relatorio');

router.use(authenticateToken);

// Helper: filtra por plataforma (perfectpay | paggins). Sem o param, retorna
// tudo (backward compatible pro painel que já existe).
function platFilter(req) {
    const p = String(req.query.plataforma || '').toLowerCase();
    return (p === 'perfectpay' || p === 'paggins') ? p : null;
}
// Gera cláusula SQL + valor de bind. Uso: const pf = platSQL(req, 'alias');
// → pf.where = "AND alias.plataforma = $N"  pf.params = ['paggins']
function platSQL(req, alias, startParam = 1) {
    const p = platFilter(req);
    if (!p) return { where: '', params: [], nextParam: startParam };
    const ref = alias ? `${alias}.plataforma` : 'plataforma';
    return { where: `AND ${ref} = $${startParam}`, params: [p], nextParam: startParam + 1 };
}

/** Cobertura atual, pra dar contexto antes de colar qualquer coisa. */
router.get('/resumo', async (req, res) => {
    try {
        await mapa.garanteTabela();
        const pf = platFilter(req);
        const pw = pf ? `WHERE plataforma = $1` : '';
        const pp = pf ? [pf] : [];
        const { rows: t } = await poolLeitura.query(`
            SELECT COUNT(*)::int codigos,
                   COUNT(*) FILTER (WHERE front)::int fronts,
                   COUNT(DISTINCT grupo)::int afiliados,
                   COUNT(DISTINCT grupo) FILTER (WHERE grupo LIKE 'e:%')::int com_email
              FROM afiliado_codigos ${pw}`, pp);
        const { rows: o } = await poolLeitura.query(
            `SELECT origem, COUNT(*)::int n FROM afiliado_codigos ${pw} GROUP BY 1 ORDER BY 2 DESC`, pp);
        const { rows: f } = await poolLeitura.query(`
            WITH vistos AS (
                SELECT DISTINCT x->>'affiliation_code' c
                  FROM transactions t, jsonb_array_elements(t.raw_data::jsonb->'commission') x
                 WHERE t.status='approved' AND x->>'affiliation_type_enum_key'='affiliate'
                   AND COALESCE(x->>'affiliation_code','') <> ''
                 UNION
                SELECT DISTINCT funnel_source FROM transactions
                 WHERE status='approved' AND funnel_source ~ '^PPA[0-9A-Z]{3,}$'
            )
            SELECT COUNT(*)::int vendidos,
                   COUNT(*) FILTER (WHERE m.codigo IS NULL)::int faltando
              FROM vistos LEFT JOIN afiliado_codigos m ON m.codigo = vistos.c
              ${pf ? "WHERE m.plataforma = $1 OR m.codigo IS NULL" : ''}`, pp);
        res.json({ ok: true, ...t[0], porOrigem: o, cobertura: f[0], plataforma: pf || 'todas' });
    } catch (e) {
        console.error('[admin-afiliados] /resumo:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/** Lista os afiliados conhecidos, pra reaproveitar e-mail sem digitar errado. */
router.get('/lista', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pw = pf ? `WHERE plataforma = $1` : '';
        const { rows } = await pool.query(`
            SELECT grupo, MAX(nome) nome, MIN(email) email,
                   COUNT(*)::int codigos, COUNT(*) FILTER (WHERE front)::int fronts,
                   MAX(visto_em) visto_em
              FROM afiliado_codigos ${pw} GROUP BY grupo
             ORDER BY COUNT(*) FILTER (WHERE front) DESC, MAX(nome) NULLS LAST`,
            pf ? [pf] : []);
        res.json({ ok: true, afiliados: rows });
    } catch (e) {
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET  /recorrencias           assinaturas Paggins: ativas, hoje, série, taxas, previsão
 * POST /recorrencias/config    { produtos: [...nomes], ciclo }  quais produtos são assinatura
 *
 * Só alguns produtos são recorrentes na Paggins; sem marcação, vale o que os
 * dados mostram (produto com renovação observada). Ver services/recorrencias.
 */
router.get('/recorrencias', async (req, res) => {
    try {
        const recorrencias = require('../services/recorrencias');
        res.json(await recorrencias.recorrencias());
    } catch (e) {
        console.error('[admin-afiliados] /recorrencias:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});
router.post('/recorrencias/config', async (req, res) => {
    try {
        const recorrencias = require('../services/recorrencias');
        const b = req.body || {};
        const cfg = await recorrencias.gravaConfiguracao({ produtos: b.produtos, ciclo: b.ciclo });
        res.json({ ok: true, config: cfg });
    } catch (e) {
        console.error('[admin-afiliados] POST /recorrencias/config:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /painel
 *
 * O que o dono precisa saber, que a tela antiga não dizia. Ela listava códigos e
 * fronts — inventário, útil enquanto eu construía o mapa e inútil pra decidir
 * qualquer coisa. Aqui sai dinheiro, atividade e o estado de cada afiliado.
 *
 * Estados, por ordem de urgência:
 *   esfriando  - vendeu nos 30 dias e ZERO nos últimos 7. É o vazamento
 *                recuperável: alguém que estava produzindo e calou. Medido hoje,
 *                4 afiliados, e um deles fez 112 vendas / US$ 4.617 em 30 dias e
 *                está calado desde 4 de setembro.
 *   parou      - vendeu nos 180 dias mas nada nos 30.
 *   nunca      - nunca vendeu (21 dos 41).
 *   ativo      - vendeu nos últimos 7 dias.
 *
 * A janela é de 180 dias porque o estado precisa de história: sem ela, "parou"
 * e "nunca vendeu" ficam indistinguíveis, e são coisas opostas.
 */
// Períodos do ranking. Só estes: o SQL entra no texto da consulta, então nada
// que venha da query string chega lá sem passar por esta lista.
const TZ_BR = 'America/Sao_Paulo';
const MES_BR = `(date_trunc('month', NOW() AT TIME ZONE '${TZ_BR}') AT TIME ZONE '${TZ_BR}')`;
const PERIODOS = {
    '7d': { ini: `NOW() - INTERVAL '7 days'`, fim: 'NOW()', nome: 'últimos 7 dias' },
    '30d': { ini: `NOW() - INTERVAL '30 days'`, fim: 'NOW()', nome: 'últimos 30 dias' },
    mes: { ini: MES_BR, fim: 'NOW()', nome: 'este mês' },
    mesant: { ini: `(${MES_BR} - INTERVAL '1 month')`, fim: MES_BR, nome: 'mês passado' },
};

function dataIsoValida(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function diaCivil(base, soma) {
    const [y, m, d] = base.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + soma, 15, 0, 0));
    return dt.toLocaleDateString('en-CA', { timeZone: TZ_BR });
}

// de/até em YYYY-MM-DD, calendário de Brasília, fim inclusive. Sem os dois,
// vale os últimos 3 dias. A data entra só como parâmetro, nunca no texto do SQL.
function intervaloVendas(q) {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: TZ_BR });
    let de = String((q && q.de) || '');
    let ate = String((q && q.ate) || '');
    if (!de && !ate) {
        de = diaCivil(hoje, -2);
        ate = hoje;
    } else if (!dataIsoValida(de) || !dataIsoValida(ate) || de > ate) {
        return { erro: 'data_invalida' };
    }
    const dias = Math.round((Date.parse(ate + 'T00:00:00Z') - Date.parse(de + 'T00:00:00Z')) / 86400000);
    if (dias > 400) return { erro: 'intervalo_longo' };
    const br = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
    return { de, ate, nome: `${br(de)} a ${br(ate)}` };
}

/**
 * GET /vendas
 *
 * Pedido da Paggins (PP_PG_), não a comissão do afiliado. O preço é o
 * originalPrice do webhook: a coluna value tem recarga com milhares de dólares
 * que a Paggins não cobrou. No painel da Paggins cada venda paga (front e
 * upsell) já é uma assinatura semanal, mesmo sem subscriptionId — esse id só
 * chega na renovação. Aqui a assinatura é e-mail + produto: ativa se a última
 * aprovada tem menos de 7 dias; em atraso até 21 dias. Pedido que o webhook
 * nunca recebeu não entra.
 */
router.get('/vendas', async (req, res) => {
    try {
        const janela = intervaloVendas(req.query);
        if (janela.erro) return res.status(400).json({ ok: false, motivo: janela.erro });
        const faixa = `t.created_at >= ($1::date::timestamp AT TIME ZONE '${TZ_BR}')
                   AND t.created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')`;
        const preco = `CASE
            WHEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}')::numeric
            WHEN (t.raw_data::jsonb #>> '{originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (t.raw_data::jsonb #>> '{originalPrice}')::numeric
            WHEN t.value ~ '^[0-9]+(\\.[0-9]+)?$' THEN t.value::numeric
            ELSE 0 END`;
        const produto = `btrim(regexp_replace(COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,productName}', ''),
            NULLIF(t.raw_data::jsonb #>> '{productName}', ''),
            NULLIF(t.product, ''),
            'Sem nome'), '[[:space:]]+', ' ', 'g'))`;
        const credito = `(t.funnel_source = 'credit_recharge'
            OR COALESCE(t.raw_data::jsonb #>> '{_paggins,data,productName}',
                        t.raw_data::jsonb #>> '{productName}', '') ~* 'credit')`;
        const tipo = `UPPER(COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,orderType}', ''),
            NULLIF(t.raw_data::jsonb #>> '{orderType}', ''), ''))`;
        const emailSql = `LOWER(COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,email}', ''),
            NULLIF(t.raw_data::jsonb #>> '{customer,email}', ''),
            NULLIF(t.email, '')))`;
        const codSql = `COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,affiliateCode}', ''),
            NULLIF(t.raw_data::jsonb #>> '{affiliateCode}', ''))`;
        const comissaoSql = `CASE
            WHEN COALESCE(t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}',
                          t.raw_data::jsonb #>> '{affiliateCommission}') ~ '^[0-9]+(\\.[0-9]+)?$'
            THEN COALESCE(t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}',
                          t.raw_data::jsonb #>> '{affiliateCommission}')::numeric END`;
        const localSql = `CASE
            WHEN COALESCE(t.raw_data::jsonb #>> '{_paggins,data,totalAmount}',
                          t.raw_data::jsonb #>> '{totalAmount}') ~ '^[0-9]+(\\.[0-9]+)?$'
            THEN COALESCE(t.raw_data::jsonb #>> '{_paggins,data,totalAmount}',
                          t.raw_data::jsonb #>> '{totalAmount}')::numeric END`;
        // Comissão vem na moeda do cliente. A taxa é comissão / valor cobrado lá,
        // teto de 100%, e se aplica sobre o preço em dólar. Sem código, herda a
        // primeira taxa daquele e-mail.
        const pctSql = `CASE
            WHEN ${codSql} <> '' AND (${localSql}) > 0 AND (${comissaoSql}) IS NOT NULL
            THEN LEAST((${comissaoSql}) / (${localSql}), 1) END`;
        const taxasSql = `taxas AS (
                    SELECT email,
                           (array_agg(pct ORDER BY created_at) FILTER (WHERE pct IS NOT NULL))[1] AS pct,
                           (array_agg(cod ORDER BY created_at) FILTER (WHERE cod <> ''))[1] AS cod
                      FROM (
                        SELECT ${emailSql} AS email, t.created_at, ${pctSql} AS pct, ${codSql} AS cod
                          FROM transactions t
                         WHERE t.transaction_id LIKE 'PP_PG_%' AND t.status = 'approved'
                      ) s
                     WHERE email <> ''
                     GROUP BY email
                )`;
        const [vendas, cortes, cobertura, rec, porAfiliado] = await Promise.all([
            poolLeitura.query(`
                WITH ${taxasSql},
                lin AS (
                    SELECT ${produto} AS produto, ${credito} AS credito, t.status,
                           ${preco} AS preco,
                           COALESCE(${pctSql}, tx.pct, 0) AS taxa
                      FROM transactions t
                      LEFT JOIN taxas tx ON tx.email = ${emailSql}
                     WHERE t.transaction_id LIKE 'PP_PG_%'
                       AND ${faixa}
                )
                SELECT produto, credito,
                       COUNT(*) FILTER (WHERE status = 'approved')::int AS vendas,
                       COALESCE(ROUND(SUM(preco) FILTER (WHERE status = 'approved'), 2), 0)::float8 AS valor,
                       COALESCE(ROUND(SUM(preco * taxa) FILTER (WHERE status = 'approved'), 2), 0)::float8 AS comissao_usd,
                       COALESCE(ROUND(SUM(preco * (1 - taxa)) FILTER (WHERE status = 'approved'), 2), 0)::float8 AS casa,
                       COUNT(*) FILTER (WHERE status IN ('refunded', 'chargeback'))::int AS estornos
                  FROM lin
                 GROUP BY 1, 2
                 ORDER BY valor DESC`, [janela.de, janela.ate]),
            poolLeitura.query(`
                SELECT COUNT(*) FILTER (WHERE t.status = 'approved' AND ${tipo} = 'MAIN')::int AS principal,
                       COUNT(*) FILTER (WHERE t.status = 'approved' AND ${tipo} = 'UPSELL')::int AS upsell,
                       COUNT(*) FILTER (WHERE t.status = 'chargeback')::int AS chargeback
                  FROM transactions t
                 WHERE t.transaction_id LIKE 'PP_PG_%'
                   AND ${faixa}`, [janela.de, janela.ate]),
            poolLeitura.query(`
                SELECT MAX(n)::int AS maior, COUNT(DISTINCT n)::int AS recebidos
                  FROM (
                    SELECT NULLIF(COALESCE(
                             t.raw_data::jsonb #>> '{_paggins,data,orderNumber}',
                             t.raw_data::jsonb #>> '{orderNumber}'), '')::int AS n
                      FROM transactions t
                     WHERE t.transaction_id LIKE 'PP_PG_%'
                       AND COALESCE(t.raw_data::jsonb #>> '{_paggins,data,orderNumber}',
                                    t.raw_data::jsonb #>> '{orderNumber}') ~ '^[0-9]+$'
                  ) x`),
            poolLeitura.query(`
                WITH marc AS (
                    SELECT ${produto} AS produto, ${preco} AS preco, ${credito} AS credito,
                           t.status, t.created_at, ${pctSql} AS pct,
                           COALESCE(
                             NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,fullName}', ''),
                             NULLIF(t.raw_data::jsonb #>> '{customer,fullName}', ''),
                             NULLIF(t.name, '')) AS cliente,
                           LOWER(COALESCE(
                             NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,email}', ''),
                             NULLIF(t.raw_data::jsonb #>> '{customer,email}', ''),
                             NULLIF(t.email, ''))) AS email,
                           COALESCE(
                             NULLIF(t.raw_data::jsonb #>> '{_paggins,data,affiliateCode}', ''),
                             NULLIF(t.raw_data::jsonb #>> '{affiliateCode}', '')) AS cod
                      FROM transactions t
                     WHERE t.transaction_id LIKE 'PP_PG_%'
                       AND t.status IN ('approved', 'refunded', 'chargeback', 'cancelled')
                ),
                aff AS (
                    SELECT email,
                           (array_agg(cod ORDER BY created_at) FILTER (WHERE cod <> ''))[1] AS afiliado,
                           (array_agg(pct ORDER BY created_at) FILTER (WHERE pct IS NOT NULL))[1] AS pct
                      FROM marc
                     WHERE status = 'approved' AND email <> ''
                     GROUP BY email
                ),
                ult AS (
                    SELECT DISTINCT ON (email, produto)
                           produto, credito, preco, status, created_at, cliente, email, cod, pct
                      FROM marc
                     WHERE email <> ''
                     ORDER BY email, produto, created_at DESC
                )
                SELECT u.produto, u.credito, u.preco::float8 AS valor, u.cliente, u.email,
                       COALESCE(NULLIF(u.cod, ''), a.afiliado, '') AS afiliado,
                       COALESCE(u.pct, a.pct, 0)::float8 AS taxa,
                       ROUND((u.preco * (1 - COALESCE(u.pct, a.pct, 0)))::numeric, 2)::float8 AS casa,
                       u.created_at AS ultima,
                       u.created_at + INTERVAL '7 days' AS proxima,
                       (SELECT COUNT(*)::int FROM ult c
                         WHERE c.status = 'cancelled' AND c.created_at > NOW() - INTERVAL '21 days') AS canceladas
                  FROM ult u
                  LEFT JOIN aff a ON a.email = u.email
                 WHERE u.status = 'approved' AND u.created_at > NOW() - INTERVAL '21 days'
                 ORDER BY u.created_at + INTERVAL '7 days'`),
            poolLeitura.query(`
                WITH ${taxasSql},
                lin AS (
                    SELECT COALESCE(NULLIF(${codSql}, ''), tx.cod, '') AS cod,
                           ${preco} AS preco,
                           COALESCE(${pctSql}, tx.pct, 0) AS taxa
                      FROM transactions t
                      LEFT JOIN taxas tx ON tx.email = ${emailSql}
                     WHERE t.transaction_id LIKE 'PP_PG_%'
                       AND t.status = 'approved'
                       AND ${faixa}
                )
                SELECT cod,
                       COUNT(*)::int AS vendas,
                       ROUND(SUM(preco)::numeric, 2)::float8 AS valor,
                       ROUND(SUM(preco * taxa)::numeric, 2)::float8 AS comissao_usd,
                       ROUND(SUM(preco * (1 - taxa))::numeric, 2)::float8 AS casa,
                       CASE WHEN SUM(preco) > 0
                            THEN ROUND((100 * SUM(preco * taxa) / SUM(preco))::numeric, 1)
                            ELSE 0 END AS pct
                  FROM lin
                 WHERE cod <> ''
                 GROUP BY cod
                 ORDER BY SUM(preco * taxa) DESC`, [janela.de, janela.ate])
        ]);
        const funil = { vendas: 0, valor: 0, afiliado: 0, casa: 0 };
        const cred = { vendas: 0, valor: 0, afiliado: 0, casa: 0 };
        let estornos = 0;
        const produtos = [];
        for (const r of vendas.rows) {
            const alvo = r.credito ? cred : funil;
            alvo.vendas += r.vendas;
            alvo.valor += r.valor;
            alvo.afiliado += r.comissao_usd || 0;
            alvo.casa += r.casa || 0;
            estornos += r.estornos;
            if (r.vendas > 0) {
                produtos.push({
                    nome: r.produto, credito: !!r.credito, vendas: r.vendas,
                    valor: r.valor, estornos: r.estornos
                });
            }
        }
        const arred = (n) => Math.round(n * 100) / 100;
        funil.valor = arred(funil.valor);
        funil.afiliado = arred(funil.afiliado);
        funil.casa = arred(funil.casa);
        cred.valor = arred(cred.valor);
        cred.afiliado = arred(cred.afiliado);
        cred.casa = arred(cred.casa);
        const lista = rec.rows.map((r) => ({
            cliente: r.cliente || '',
            email: r.email || '',
            produto: r.produto,
            credito: !!r.credito,
            valor: r.valor,
            casa: r.casa,
            taxa: r.taxa,
            afiliado: r.afiliado || '',
            ultima: r.ultima,
            proxima: r.proxima,
            situacao: r.situacao
        }));
        const corte = cortes.rows[0] || {};
        const cob = cobertura.rows[0] || {};
        const maior = cob.maior || 0;
        const recebidos = cob.recebidos || 0;
        res.json({
            ok: true,
            periodoNome: janela.nome,
            funil,
            credito: cred,
            estornos,
            principal: corte.principal || 0,
            upsell: corte.upsell || 0,
            chargeback: corte.chargeback || 0,
            cobertura: {
                maior,
                recebidos,
                faltando: maior > recebidos ? maior - recebidos : 0
            },
            produtos,
            afiliados: porAfiliado.rows.map((r) => ({
                cod: r.cod,
                vendas: r.vendas,
                valor: r.valor,
                comissao: r.comissao_usd,
                casa: r.casa,
                pct: Number(r.pct) || 0
            })),
            recorrencias: {
                cicloDias: 7,
                canceladas: rec.rows.length ? (rec.rows[0].canceladas || 0) : 0,
                lista
            }
        });
    } catch (e) {
        console.error('[admin-afiliados] /vendas:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

router.get('/painel', async (req, res) => {
    try {
        await mapa.garanteTabela();
        const janela = intervaloVendas(req.query);
        if (janela.erro) return res.status(400).json({ ok: false, motivo: janela.erro });
        // platFilter retorna só 'perfectpay'|'paggins'|null (whitelist), seguro pra interpolar.
        const pf = platFilter(req);
        const pfJoin = pf ? `AND m.plataforma = '${pf}'` : '';
        const pfWhere = pf ? `WHERE plataforma = '${pf}'` : '';
        const { rows } = await poolLeitura.query(`
            WITH v AS (
                SELECT m.grupo, t.created_at, t.status = 'approved' AS ap,
                       (${COMISSAO_USD}) AS comissao,
                       t.value::numeric AS venda,
                       (${CASA_USD}) AS produtor
                  FROM transactions t
                  CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
                  JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code' ${pfJoin}
                 WHERE t.status IN ('approved', 'refunded', 'chargeback')
                   AND ${EH_AFILIADO}
                   AND t.created_at > NOW() - INTERVAL '180 days'
                   AND t.value ~ '^[0-9.]+$'),
            porGrupo AS (
                SELECT grupo,
                       MAX(created_at) FILTER (WHERE ap) AS ultima,
                       COUNT(*) FILTER (WHERE ap AND created_at > NOW() - INTERVAL '7 days')::int AS v7,
                       COUNT(*) FILTER (WHERE ap AND created_at > NOW() - INTERVAL '30 days')::int AS v30,
                       COUNT(*) FILTER (WHERE ap)::int AS v180,
                       COALESCE(ROUND(SUM(comissao) FILTER (
                           WHERE ap AND created_at > NOW() - INTERVAL '7 days'), 2), 0)::float8 AS c7,
                       COALESCE(ROUND(SUM(comissao) FILTER (
                           WHERE ap AND created_at <= NOW() - INTERVAL '7 days'
                             AND created_at > NOW() - INTERVAL '14 days'), 2), 0)::float8 AS c7ant,
                       COALESCE(ROUND(SUM(comissao) FILTER (
                           WHERE ap AND created_at > NOW() - INTERVAL '30 days'), 2), 0)::float8 AS c30,
                       COALESCE(ROUND(SUM(venda) FILTER (
                           WHERE ap AND created_at > NOW() - INTERVAL '30 days'), 2), 0)::float8 AS bruto30,
                       COALESCE(ROUND(SUM(produtor) FILTER (
                           WHERE ap AND created_at > NOW() - INTERVAL '30 days'), 2), 0)::float8 AS lucro30,
                       -- Estorno pesa na SUA conta de recebimento, não na do
                       -- afiliado: é o número que protege o produtor.
                       COUNT(*) FILTER (WHERE NOT ap AND created_at > NOW() - INTERVAL '30 days')::int AS estornos30,
                       -- O mesmo, no período escolhido (7d, 30d, mês, mês passado).
                       -- Estado e alertas continuam nos 30 dias: são "agora".
                       COUNT(*) FILTER (WHERE ap AND created_at >= ($3::date::timestamp AT TIME ZONE '${TZ_BR}') AND created_at < (($4::date + 1)::timestamp AT TIME ZONE '${TZ_BR}'))::int AS vp,
                       COALESCE(ROUND(SUM(comissao) FILTER (WHERE ap AND created_at >= ($3::date::timestamp AT TIME ZONE '${TZ_BR}') AND created_at < (($4::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')), 2), 0)::float8 AS cp,
                       COALESCE(ROUND(SUM(venda) FILTER (WHERE ap AND created_at >= ($3::date::timestamp AT TIME ZONE '${TZ_BR}') AND created_at < (($4::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')), 2), 0)::float8 AS brutop,
                       COALESCE(ROUND(SUM(produtor) FILTER (WHERE ap AND created_at >= ($3::date::timestamp AT TIME ZONE '${TZ_BR}') AND created_at < (($4::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')), 2), 0)::float8 AS lucrop,
                       COUNT(*) FILTER (WHERE NOT ap AND created_at >= ($3::date::timestamp AT TIME ZONE '${TZ_BR}') AND created_at < (($4::date + 1)::timestamp AT TIME ZONE '${TZ_BR}'))::int AS estornosp
                  FROM v GROUP BY 1),
            base AS (
                SELECT grupo, MAX(nome) AS nome, MIN(email) AS email,
                       COUNT(*)::int AS codigos,
                       COUNT(*) FILTER (WHERE front)::int AS fronts,
                       MIN(codigo) FILTER (WHERE front) AS codigo_front,
                       MAX(painel_em) AS painel_em,
                       COALESCE(SUM(painel_n), 0)::int AS painel_n
                  FROM afiliado_codigos ${pfWhere} GROUP BY grupo)
            SELECT b.*, COALESCE(p.v7, 0) v7, COALESCE(p.v30, 0) v30,
                   COALESCE(p.v180, 0) v180, COALESCE(p.c7, 0) c7, COALESCE(p.c7ant, 0) c7ant,
                   COALESCE(p.c30, 0) c30, COALESCE(p.bruto30, 0) bruto30,
                   COALESCE(p.lucro30, 0) lucro30, COALESCE(p.estornos30, 0) estornos30,
                   COALESCE(p.vp, 0) vp, COALESCE(p.cp, 0) cp, COALESCE(p.brutop, 0) brutop,
                   COALESCE(p.lucrop, 0) lucrop, COALESCE(p.estornosp, 0) estornosp,
                   (SELECT COUNT(*)::int FROM afiliado_codigos_notas n WHERE n.grupo = b.grupo AND n.tipo = 'nota') AS notas,
                   (SELECT MAX(n.criado_em) FROM afiliado_codigos_notas n WHERE n.grupo = b.grupo AND n.tipo = 'contato') AS contato_em,
                   p.ultima,
                   CASE WHEN b.grupo = ANY($1::text[])
                             OR LOWER(COALESCE(b.email, '')) = ANY($2::text[]) THEN 'removido'
                        WHEN COALESCE(p.v7, 0) > 0 THEN 'ativo'
                        WHEN COALESCE(p.v30, 0) > 0 THEN 'esfriando'
                        WHEN COALESCE(p.v180, 0) > 0 THEN 'parou'
                        ELSE 'nunca' END AS estado,
                   CASE WHEN p.ultima IS NULL THEN NULL
                        ELSE EXTRACT(DAY FROM NOW() - p.ultima)::int END AS dias_calado
              FROM base b LEFT JOIN porGrupo p ON p.grupo = b.grupo
             ORDER BY COALESCE(p.cp, 0) DESC, COALESCE(p.c30, 0) DESC, b.fronts DESC, b.nome NULLS LAST`,
            [[...mapa.REMOVIDOS].map((e) => 'e:' + e), [...mapa.REMOVIDOS], janela.de, janela.ate]);

        const emJogo = rows.filter((r) => r.estado !== 'removido');
        const soma = (f, lista = rows) => lista.reduce((s, r) => s + (Number(r[f]) || 0), 0);
        const c30 = soma('c30', emJogo);
        const porEstado = rows.reduce((a, r) => {
            a[r.estado] = (a[r.estado] || 0) + 1; return a;
        }, {});
        const esfriando = rows.filter((r) => r.estado === 'esfriando');

        res.json({
            ok: true,
            afiliados: rows,
            total: {
                afiliados: rows.length,
                semEmail: rows.filter((r) => !r.email).length,
                c30: Math.round(c30 * 100) / 100,
                c7: Math.round(soma('c7', emJogo) * 100) / 100,
                c7ant: Math.round(soma('c7ant', emJogo) * 100) / 100,
                bruto30: Math.round(soma('bruto30', emJogo) * 100) / 100,
                lucro30: Math.round(soma('lucro30', emJogo) * 100) / 100,
                estornos30: soma('estornos30', emJogo),
                v30: soma('v30', emJogo),
                v7: soma('v7', emJogo),
                porEstado,
                // Concentração entre quem ainda está na afiliação. Quem foi
                // removido continua na lista, com o histórico, mas não entra
                // nesta conta — senão o topo seria alguém que já saiu.
                topo1: c30 ? Math.round((1000 * (Number(emJogo[0] && emJogo[0].c30) || 0)) / c30) / 10 : null,
                topo3: c30 ? Math.round((1000 * emJogo.slice(0, 3)
                    .reduce((s, r) => s + (Number(r.c30) || 0), 0)) / c30) / 10 : null,
                esfriandoC30: Math.round(
                    esfriando.reduce((s, r) => s + (Number(r.c30) || 0), 0) * 100) / 100,
                // Totais do período escolhido, e a concentração nele.
                p: (() => {
                    const cp = soma('cp', emJogo);
                    const ord = emJogo.slice().sort((a, b) => b.cp - a.cp);
                    return {
                        c: Math.round(cp * 100) / 100, v: soma('vp', emJogo),
                        bruto: Math.round(soma('brutop', emJogo) * 100) / 100,
                        lucro: Math.round(soma('lucrop', emJogo) * 100) / 100,
                        estornos: soma('estornosp', emJogo),
                        topo1: cp ? Math.round((1000 * (Number(ord[0] && ord[0].cp) || 0)) / cp) / 10 : null,
                        topo3: cp ? Math.round((1000 * ord.slice(0, 3).reduce((s, r) => s + (Number(r.cp) || 0), 0)) / cp) / 10 : null,
                    };
                })(),
            },
            periodo: janela.de + ':' + janela.ate, periodoNome: janela.nome,
            // A chave do portão, pro botão de link pessoal montar a URL completa.
            // Sai só aqui, atrás do authenticateToken: é a mesma chave que você
            // manda pro afiliado, e sem ela o botão entregaria um link que pede
            // senha justamente pra quem ainda não tem.
            chave: process.env.AFILIADOS_KEY || null,
            // Domínio do link do painel, do mesmo lugar que os e-mails usam.
            // Antes saía o endereço da janela, então o link que você copiava
            // levava o afiliado a abrir o painel no domínio queimado — e é o
            // domínio de abertura que virava o link dos anúncios dele.
            base: baseLinks(),
        });
    } catch (e) {
        console.error('[admin-afiliados] /painel:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /ofertas
 *
 * Cada front nos últimos 30 dias: vendas, semana contra a anterior, quantos
 * afiliados venderam no mês e na semana, estorno e quanto depende do maior
 * afiliado. Os fronts do catálogo sem venda nenhuma saem à parte, porque
 * "ninguém vendeu italiano" é informação, e numa tabela de vendas ela some.
 */
router.get('/ofertas', async (req, res) => {
    try {
        const d = await ofertasAdmin();
        const tem = new Set(d.fronts.map((f) => `${f.f}:${f.l}`));
        const semVenda = Object.values(mapa.FRONT_POR_PRODUTO)
            .filter((x) => !tem.has(`${x.f}:${x.l}`));
        res.json({ ok: true, ...d, semVenda });
    } catch (e) {
        console.error('[admin-afiliados] /ofertas:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /diario
 *
 * O programa dia a dia, 30 dias em Brasília: vendas aprovadas (todas as
 * origens), vendas de afiliado e comissão de afiliado. E o ritmo de hoje: até
 * agora contra ontem até a mesma hora, que é a comparação que não engana de
 * manhã. A admin só tinha a visão semanal.
 */
router.get('/diario', async (req, res) => {
    try {
        const TZ = 'America/Sao_Paulo';
        const { rows } = await poolLeitura.query(`
            WITH t AS (
                SELECT (t.created_at AT TIME ZONE '${TZ}') AS l,
                       (SELECT SUM(${COMISSAO_USD})
                          FROM jsonb_array_elements(COALESCE(t.raw_data::jsonb -> 'commission', '[]'::jsonb)) x
                         WHERE ${EH_AFILIADO}) AS c
                  FROM transactions t
                 WHERE t.status = 'approved' AND t.created_at > NOW() - INTERVAL '31 days')
            SELECT to_char(l::date, 'YYYY-MM-DD') AS dia, l::time <= (NOW() AT TIME ZONE '${TZ}')::time AS ate_agora,
                   COUNT(*)::int AS vendas, COUNT(c)::int AS vendas_af,
                   COALESCE(SUM(c), 0)::float8 AS comissao
              FROM t GROUP BY 1, 2`);
        const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
        const ontem = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() - 864e5));
        const dias = new Map();
        const ritmo = { hoje: { v: 0, va: 0, c: 0 }, ontem: { v: 0, va: 0, c: 0 } };
        for (const r of rows) {
            const d = dias.get(r.dia) || { d: r.dia, v: 0, va: 0, c: 0 };
            d.v += r.vendas; d.va += r.vendas_af; d.c += r.comissao;
            dias.set(r.dia, d);
            const k = r.dia === hoje ? 'hoje' : (r.dia === ontem && r.ate_agora ? 'ontem' : null);
            if (k) { ritmo[k].v += r.vendas; ritmo[k].va += r.vendas_af; ritmo[k].c += r.comissao; }
        }
        // Dia sem venda também sai, com zero: sumir com ele esconderia o buraco.
        const serie = [];
        for (let i = 29; i >= 0; i--) {
            const d = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() - i * 864e5));
            serie.push(dias.get(d) || { d, v: 0, va: 0, c: 0 });
        }
        const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date());
        res.json({ ok: true, serie, ritmo: { ...ritmo, hora } });
    } catch (e) {
        console.error('[admin-afiliados] /diario:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /cruzados
 *
 * Compradores que levaram front de 2+ afiliados em 30 dias, juntados por par:
 * quem vendeu primeiro, quem vendeu depois e em quanto tempo. Minutos de
 * diferença é clique cruzado (o comprador viu os dois anúncios); dias é
 * remarketing de quem veio depois em cima do público do outro. O e-mail do
 * comprador sai mascarado: é dado de cliente, e pra decidir basta o padrão.
 */
router.get('/cruzados', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pfJoin = pf ? `AND m.plataforma = '${pf}'` : '';
        const pfWhere = pf ? `WHERE plataforma = '${pf}'` : '';
        const { rows } = await poolLeitura.query(`
            WITH f AS (
                SELECT LOWER(t.email) AS em, m.grupo, MIN(t.created_at) AS quando,
                       string_agg(DISTINCT t.product, ', ') AS produtos
                  FROM transactions t
                  CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
                  JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code' ${pfJoin}
                 WHERE t.status = 'approved' AND t.created_at > NOW() - INTERVAL '30 days'
                   AND ((x->>'affiliation_type_enum') = '5' OR (x->>'affiliation_type_enum_key') = 'affiliate') AND m.front
                   AND COALESCE(t.email, '') <> ''
                 GROUP BY 1, 2),
            c AS (SELECT em FROM f GROUP BY em HAVING COUNT(*) > 1)
            SELECT f.* FROM f JOIN c USING (em) ORDER BY f.em, f.quando`);
        const { rows: nm } = await pool.query(`SELECT grupo, MAX(nome) nome FROM afiliado_codigos ${pfWhere} GROUP BY grupo`);
        const nome = new Map(nm.map((r) => [r.grupo, r.nome]));
        const mascara = (e) => { const [u, d] = String(e).split('@'); return (u || '').slice(0, 2) + '***@' + (d || ''); };
        const porEm = new Map();
        for (const r of rows) { if (!porEm.has(r.em)) porEm.set(r.em, []); porEm.get(r.em).push(r); }
        const pares = new Map();
        for (const [em, l] of porEm) {
            const a = l[0];
            for (const b of l.slice(1)) {
                const k = a.grupo + '→' + b.grupo;
                const p = pares.get(k) || { primeiro: nome.get(a.grupo) || a.grupo, depois: nome.get(b.grupo) || b.grupo,
                    compradores: 0, minutos: [], exemplos: [] };
                const min = Math.round((new Date(b.quando) - new Date(a.quando)) / 60000);
                p.compradores++; p.minutos.push(min);
                if (p.exemplos.length < 4) {
                    p.exemplos.push({ comprador: mascara(em), antes: a.produtos, depois: b.produtos, minutos: min });
                }
                pares.set(k, p);
            }
        }
        const lista = [...pares.values()].map((p) => {
            const m = p.minutos.slice().sort((x, y) => x - y);
            return { ...p, minutos: undefined, mediana: m[Math.floor(m.length / 2)], rapidos: m.filter((x) => x <= 60).length };
        }).sort((x, y) => y.compradores - x.compradores);
        res.json({ ok: true, compradores: porEm.size, pares: lista });
    } catch (e) {
        console.error('[admin-afiliados] /cruzados:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /metas  e  POST /metas { faixas: [{ valor, premio }] }
 *
 * Faixas de premiação do mês, em reais (é como você anuncia o prêmio). O
 * progresso é a comissão do mês de calendário, em Brasília, convertida pela
 * cotação do dia na tela. O afiliado vê a dele no painel.
 */
router.get('/metas', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pfJoin = pf ? `AND m.plataforma = '${pf}'` : '';
        const cfg = (await mapa.config('metas')) || { faixas: [] };
        const { rows } = await pool.query(`
            SELECT m.grupo, MAX(m.nome) AS nome, COUNT(*)::int AS vendas,
                   ROUND(SUM(${COMISSAO_USD}), 2)::float8 AS c
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code' ${pfJoin}
             WHERE t.status = 'approved' AND t.created_at >= ${MES_BR}
               AND ${EH_AFILIADO}
               AND m.grupo NOT IN (SELECT grupo FROM afiliado_codigos WHERE LOWER(email) = ANY($1::text[]))
             GROUP BY 1 ORDER BY c DESC`,
        [[...mapa.REMOVIDOS]]);
        res.json({ ok: true, faixas: cfg.faixas || [], afiliados: rows });
    } catch (e) {
        console.error('[admin-afiliados] /metas:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});
router.post('/metas', async (req, res) => {
    try {
        const cru = Array.isArray(req.body && req.body.faixas) ? req.body.faixas : null;
        if (!cru) return res.json({ ok: false, motivo: 'sem_faixas' });
        const faixas = cru.slice(0, 8)
            .map((f) => ({ valor: Math.round(Number(f && f.valor) || 0), premio: String((f && f.premio) || '').trim().slice(0, 120) }))
            .filter((f) => f.valor > 0)
            .sort((a, b) => a.valor - b.valor);
        await mapa.gravaConfig('metas', { faixas });
        res.json({ ok: true, faixas });
    } catch (e) {
        console.error('[admin-afiliados] POST /metas:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * Relatório semanal por e-mail (toda segunda às 9h, Brasília).
 *   GET  /relatorio          situação: ativo, lista de fora, último envio, quantos recebem
 *   POST /relatorio          { ativo, fora } liga/desliga e atualiza quem não recebe
 *   GET  /relatorio/previa   ?grupo=  o e-mail de um afiliado, sem enviar
 *   POST /relatorio/teste    { para, grupo }  manda o e-mail de um afiliado pra você
 */
router.get('/relatorio', async (req, res) => {
    try {
        const [cfg, dest] = await Promise.all([relatorio.configuracao(), relatorio.destinatarios()]);
        const fora = new Set(cfg.fora || []);
        res.json({ ok: true, ...cfg, recebem: dest.filter((d) => !fora.has(d.email)).length,
            afiliados: dest.map((d) => ({ grupo: d.grupo, nome: d.nome, email: d.email })) });
    } catch (e) {
        console.error('[admin-afiliados] /relatorio:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});
router.post('/relatorio', async (req, res) => {
    try {
        const b = req.body || {};
        const muda = {};
        if (typeof b.ativo === 'boolean') muda.ativo = b.ativo;
        if (Array.isArray(b.fora)) muda.fora = b.fora.slice(0, 200);
        res.json({ ok: true, ...(await relatorio.gravaConfiguracao(muda)) });
    } catch (e) {
        console.error('[admin-afiliados] POST /relatorio:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});
router.get('/relatorio/previa', async (req, res) => {
    try {
        const p = await relatorio.previa(String(req.query.grupo || ''));
        res.json(p ? { ok: true, ...p } : { ok: false, motivo: 'sem_afiliado' });
    } catch (e) {
        console.error('[admin-afiliados] /relatorio/previa:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});
router.post('/relatorio/teste', async (req, res) => {
    try {
        const para = String((req.body && req.body.para) || '').trim().toLowerCase();
        if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(para)) return res.json({ ok: false, motivo: 'email_invalido' });
        res.json(await relatorio.teste(para, String((req.body && req.body.grupo) || '')));
    } catch (e) {
        console.error('[admin-afiliados] /relatorio/teste:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /novos
 *
 * Quem tentou entrar no painel com código fora do mapa (afiliado novo sem
 * venda) e há quanto tempo foi o último relatório de afiliados gravado.
 */
router.get('/novos', async (req, res) => {
    try {
        const [t, ult] = await Promise.all([mapa.tentativas(), mapa.config('ultimo_relatorio')]);
        res.json({ ok: true, tentativas: t, ultimoRelatorio: ult });
    } catch (e) {
        console.error('[admin-afiliados] /novos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/** GET /cotacao — dólar em reais, pra admin pintar tudo em R$. */
router.get('/cotacao', async (req, res) => {
    res.json({ ok: true, cotacao: await usdBrl(), erro: ultimoErro() });
});

/**
 * GET /campanhas-risco
 *
 * Campanhas de todos os afiliados com 30%+ de estorno (10+ compras), em 30
 * dias. Rota à parte do /painel porque sai do placar, que frio leva segundos,
 * e o ranking não precisa esperar por ela.
 */
router.get('/campanhas-risco', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pfWhere = pf ? `WHERE plataforma = '${pf}'` : '';
        const { rows } = await pool.query(`SELECT grupo, MAX(nome) nome FROM afiliado_codigos ${pfWhere} GROUP BY grupo`);
        const lista = await campanhasRisco(new Map(rows.map((r) => [r.grupo, r.nome])));
        res.json({ ok: true, campanhas: lista });
    } catch (e) {
        console.error('[admin-afiliados] /campanhas-risco:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /detalhe?grupo=
 *
 * O placar do afiliado como ele vê (gráfico, campanhas, estornos, tráfego),
 * mais as anotações. Sem conferência de e-mail: a admin já está atrás do login.
 */
router.get('/detalhe', async (req, res) => {
    try {
        const grupo = String(req.query.grupo || '');
        if (!grupo) return res.json({ ok: false, motivo: 'sem_grupo' });
        // O nome vai junto: placarDoGrupo não o conhece, e sem ele o detalhe
        // e o e-mail de teste saíam com nome vazio.
        const [p, n, { rows: nm }] = await Promise.all([
            placarDoGrupo(grupo), mapa.notas(grupo),
            pool.query(`SELECT MAX(nome) nome FROM afiliado_codigos WHERE grupo = $1`, [grupo]),
        ]);
        res.json({ ...p, nome: p.nome || (nm[0] && nm[0].nome) || null, notas: n });
    } catch (e) {
        console.error('[admin-afiliados] /detalhe:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /contato { grupo, texto }
 *
 * Registra que você falou com o afiliado. A admin chama sozinha quando você
 * copia a mensagem ou o convite: copiar é o gesto de quem vai mandar, e um
 * botão "marquei que mandei" à parte seria esquecido.
 */
router.post('/contato', async (req, res) => {
    try {
        const { grupo, texto } = req.body || {};
        const n = await mapa.anota(String(grupo || ''), texto || 'Contato', 'contato');
        res.json(n ? { ok: true, nota: n } : { ok: false, motivo: 'vazio' });
    } catch (e) {
        console.error('[admin-afiliados] /contato:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

router.post('/notas', async (req, res) => {
    try {
        const { grupo, texto } = req.body || {};
        const nota = await mapa.anota(String(grupo || ''), texto);
        res.json(nota ? { ok: true, nota } : { ok: false, motivo: 'vazia' });
    } catch (e) { res.status(500).json({ ok: false, motivo: e.message }); }
});
router.delete('/notas/:id', async (req, res) => {
    try { await mapa.apagaNota(req.params.id); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ ok: false, motivo: e.message }); }
});

/**
 * GET /semanal
 *
 * O programa semana a semana, até 26 semanas (segunda a domingo, Brasília): comissão,
 * quantos afiliados venderam e quantos fizeram a PRIMEIRA venda da vida
 * naquela semana. A tabela de 30 dias não dizia se o programa cresce ou
 * encolhe, e "nenhuma primeira venda em 7 dias" só se vê olhando a série.
 */
router.get('/semanal', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pfJoin = pf ? `AND m.plataforma = '${pf}'` : '';
        const { rows } = await poolLeitura.query(`
            WITH v AS (
                SELECT m.grupo, t.created_at, (${COMISSAO_USD}) AS comissao
                  FROM transactions t
                  CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
                  JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code' ${pfJoin}
                 WHERE t.status = 'approved' AND ${EH_AFILIADO}
                   -- Os removidos ficam: é histórico real, e a saída deles
                   -- tem que aparecer na série como a queda que foi.
                   AND t.created_at > NOW() - INTERVAL '365 days'),
            primeira AS (SELECT grupo, MIN(created_at) AS em FROM v GROUP BY 1),
            sem AS (
                SELECT date_trunc('week', created_at AT TIME ZONE 'America/Sao_Paulo')::date AS semana,
                       ROUND(SUM(comissao), 2)::float8 AS comissao,
                       COUNT(*)::int AS vendas,
                       COUNT(DISTINCT grupo)::int AS ativos
                  -- 26 semanas: desde maio, que é até onde vai o histórico de
                  -- comissão carregado do relatório da PerfectPay.
                  FROM v WHERE created_at > NOW() - INTERVAL '182 days' GROUP BY 1)
            SELECT to_char(s.semana, 'YYYY-MM-DD') AS semana, s.comissao, s.vendas, s.ativos,
                   (SELECT COUNT(*)::int FROM primeira p
                     WHERE date_trunc('week', p.em AT TIME ZONE 'America/Sao_Paulo')::date = s.semana) AS novos
              FROM sem s ORDER BY s.semana`);
        res.json({ ok: true, semanas: rows });
    } catch (e) {
        console.error('[admin-afiliados] /semanal:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /origem?dias=1|7|30
 *
 * TODAS as vendas aprovadas, separadas por origem, pra bater com o relatório da
 * PerfectPay. O resto da admin só olha venda de afiliado, e quem comparava a
 * tabela com o relatório via 1.101 contra 2.326 e achava que faltava venda.
 * Dias de calendário em Brasília, do mesmo jeito que o filtro de data de lá:
 * "7 dias" é hoje e os 6 dias anteriores, desde a meia-noite.
 */
router.get('/origem', async (req, res) => {
    try {
        const pf = platFilter(req);
        const pfJoin = pf ? `AND m.plataforma = '${pf}'` : '';
        const dias = [1, 7, 30].includes(Number(req.query.dias)) ? Number(req.query.dias) : 7;
        const { rows } = await poolLeitura.query(`
            WITH t AS (
                -- A linha de afiliado entra por LATERAL (e não por subselect
                -- escalar) pra comissão e casa em dólar serem calculadas aqui,
                -- com a mesma conta do ranking.
                SELECT t.value::numeric AS valor, af.x AS af,
                       CASE WHEN af.x IS NULL THEN 0 ELSE (${comissaoUsdInline('af.x')}) END AS comissao_usd,
                       (${casaUsdInline('af.x')}) AS casa_usd
                  FROM transactions t
                  LEFT JOIN LATERAL (
                      SELECT x FROM jsonb_array_elements(COALESCE(t.raw_data::jsonb -> 'commission', '[]'::jsonb)) x
                       WHERE ${EH_AFILIADO} LIMIT 1) af ON TRUE
                 WHERE t.status = 'approved' AND t.value ~ '^[0-9.]+$'
                   AND t.created_at >= (date_trunc('day', NOW() AT TIME ZONE 'America/Sao_Paulo')
                                        - ($1::int - 1) * INTERVAL '1 day') AT TIME ZONE 'America/Sao_Paulo'),
            c AS (
                SELECT t.valor, t.af, t.comissao_usd, t.casa_usd, m.grupo, m.front
                  FROM t LEFT JOIN afiliado_codigos m ON m.codigo = t.af->>'affiliation_code' ${pfJoin})
            SELECT CASE WHEN af IS NULL THEN 'sem_afiliado'
                        WHEN grupo IS NULL THEN 'fora_do_mapa'
                        WHEN grupo IN (SELECT grupo FROM afiliado_codigos WHERE LOWER(email) = ANY($2::text[])) THEN 'removidos'
                        WHEN front THEN 'front'
                        ELSE 'upsell' END AS origem,
                   COUNT(*)::int AS vendas,
                   ROUND(SUM(valor), 2)::float8 AS bruto,
                   ROUND(COALESCE(SUM(comissao_usd), 0), 2)::float8 AS comissao_afiliado,
                   ROUND(COALESCE(SUM(casa_usd), 0), 2)::float8 AS seu
              FROM c GROUP BY 1`, [dias, [...mapa.REMOVIDOS]]);
        res.json({ ok: true, dias, origens: rows });
    } catch (e) {
        console.error('[admin-afiliados] /origem:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /link?codigo=  e  POST /trocar-link { codigo }
 *
 * Link bloqueado pelo Meta. A consulta mostra de quem é e qual é o link hoje;
 * a troca gera um caminho novo (só Instagram) e o painel do afiliado passa a
 * avisar que aquele link mudou.
 */
router.get('/link', async (req, res) => {
    try { res.json(await mapa.infoLink(req.query.codigo, baseLinks())); }
    catch (e) { res.status(500).json({ ok: false, motivo: e.message }); }
});
router.post('/trocar-link', async (req, res) => {
    try { res.json(await mapa.trocaLink((req.body || {}).codigo, baseLinks())); }
    catch (e) {
        console.error('[admin-afiliados] /trocar-link:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /importar { email, nome, texto, aplicar }
 * Sem aplicar=true só devolve o que entendeu da colagem. O padrão é não gravar.
 */
router.post('/importar', async (req, res) => {
    try {
        const { email, nome, texto, aplicar, plataforma } = req.body || {};
        const pf = (plataforma === 'paggins') ? 'paggins' : 'perfectpay';
        const out = await mapa.importa({ email, nome, texto, aplicar: aplicar === true, plataforma: pf });
        res.json(out);
    } catch (e) {
        console.error('[admin-afiliados] /importar:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /importar-arquivo { arquivo: base64, nome, aplicar }
 *
 * O relatório vem baixado da PerfectPay, então este é o caminho principal — a
 * colagem de texto existe pro caso de uma correção pontual. Recebe o arquivo em
 * base64 dentro do JSON, que é o padrão que o projeto já usa em
 * /api/admin/criativos, em vez de trazer multer só por isto.
 */
router.post('/importar-arquivo', async (req, res) => {
    try {
        const { arquivo, aplicar, plataforma } = req.body || {};
        const pf = (plataforma === 'paggins') ? 'paggins' : 'perfectpay';
        if (!arquivo || typeof arquivo !== 'string') {
            return res.json({ ok: false, motivo: 'sem_arquivo' });
        }
        // Aceita tanto base64 puro quanto data URL (é o que o FileReader dá).
        const cru = Buffer.from(arquivo.replace(/^data:[^;]*;base64,/, ''), 'base64');
        if (!cru.length) return res.json({ ok: false, motivo: 'arquivo_vazio' });

        let linhas;
        try {
            linhas = leTabela(cru);
        } catch (e) {
            return res.json({ ok: false, motivo: 'ilegivel', detalhe: e.message });
        }
        const out = await mapa.importaTabela(linhas, { aplicar: aplicar === true, plataforma: pf });
        res.json(out);
    } catch (e) {
        console.error('[admin-afiliados] /importar-arquivo:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════════════
//  Produtos Paggins — catálogo + associação afiliado ↔ produtos
// ═══════════════════════════════════════════════════════════════════════

/**
 * GET /paggins/produtos — lista todos os produtos Paggins.
 */
router.get('/paggins/produtos', authenticateToken, async (_req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, nome, checkout_uuid, funil, ativo, criado_em
               FROM paggins_produtos ORDER BY funil NULLS LAST, nome`);
        // `plataforma`/`parametro` saem calculados: o painel monta o link com o
        // parâmetro do CHECKOUT do funil, não com um fixo do painel.
        for (const r of rows) {
            r.plataforma = plataformaDoProduto.plataforma(r);
            r.parametro = plataformaDoProduto.parametros(r).join('+');
        }
        res.json({ ok: true, produtos: rows });
    } catch (e) {
        console.error('[admin-afiliados] GET /paggins/produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /paggins/produto-codigos?email=... — código do afiliado por produto.
 *
 * A PerfectPay emite um código por produto; o painel precisa saber qual é o
 * daquele produto para montar o link. Devolve `{ produto_id: codigo }` só dos
 * produtos que têm código gravado para o grupo do e-mail.
 *
 * Quando ainda não há código gravado para o produto, `sugestao` traz o código
 * do MESMO funil/idioma que o grupo já tem (é o que a PerfectPay devolveria de
 * novo para aquele produto). Fica separado de `codigos` de propósito: sugestão
 * não é cadastro, e o painel avisa em vez de fingir que está certo.
 */
router.get('/paggins/produto-codigos', authenticateToken, async (req, res) => {
    try {
        const mail = String(req.query.email || '').trim().toLowerCase();
        if (!mail) return res.json({ ok: false, motivo: 'sem_email' });
        const grupo = `e:${mail}`;
        const { rows: gravados } = await pool.query(
            `SELECT produto_id, codigo FROM paggins_produto_codigo WHERE grupo = $1`, [grupo]);
        const codigos = {};
        for (const r of gravados) codigos[r.produto_id] = r.codigo;

        // Sugestão por funil/idioma do produto, restrita ao grupo.
        const { rows: pendentes } = await pool.query(
            `SELECT p.id, p.funil FROM paggins_produtos p
              WHERE p.ativo AND p.funil IS NOT NULL AND p.id <> ALL($1::int[])`,
            [Object.keys(codigos).map(Number)]);
        const sugestao = {};
        for (const p of pendentes) {
            const alvo = plataformaDoProduto.canalDaUrl(p.funil);
            if (!alvo) continue;
            const letra = LETRA_FUNIL[alvo.canal];
            const { rows } = await pool.query(
                `SELECT codigo FROM afiliado_codigos
                  WHERE grupo = $1 AND plataforma = 'perfectpay'
                    AND COALESCE(funil, '') = $2 AND COALESCE(idioma, '') = $3
                  ORDER BY front DESC, visto_em DESC NULLS LAST LIMIT 1`,
                [grupo, letra || '', alvo.idioma]);
            if (rows[0]) sugestao[p.id] = rows[0].codigo;
        }
        res.json({ ok: true, codigos, sugestao });
    } catch (e) {
        console.error('[admin-afiliados] GET /paggins/produto-codigos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * PUT /paggins/produto-codigos — grava/limpa o código de um produto.
 * Body: { email, produto_id, codigo } — `codigo` vazio apaga a linha.
 */
router.put('/paggins/produto-codigos', authenticateToken, async (req, res) => {
    try {
        const mail = String((req.body || {}).email || '').trim().toLowerCase();
        const id = Number((req.body || {}).produto_id);
        const codigo = String((req.body || {}).codigo || '').trim().toUpperCase();
        if (!mail || !Number.isFinite(id)) return res.json({ ok: false, motivo: 'parametros' });
        const grupo = `e:${mail}`;
        if (!codigo) {
            await pool.query('DELETE FROM paggins_produto_codigo WHERE grupo = $1 AND produto_id = $2', [grupo, id]);
            return res.json({ ok: true, codigo: null });
        }
        // O código tem de ser da PerfectPay: produto Paggins usa o código único
        // do afiliado e um PPA ali não seria lido pelo checkout.
        if (!/^PPA[0-9A-Z]{3,}$/.test(codigo)) return res.json({ ok: false, motivo: 'codigo_perfectpay_invalido' });
        // O código pode ser inédito: no cadastro o afiliado acabou de receber o
        // PPA daquele produto e ainda não existe linha dele. Nesse caso o
        // vínculo é criado aqui; se o código já pertence a OUTRO grupo, o PUT
        // recusa, porque trocar o dono é a forma mais silenciosa de não pagar
        // ninguém.
        const { rows: dono } = await pool.query(
            `SELECT grupo FROM afiliado_codigos WHERE codigo = $1 LIMIT 1`, [codigo]);
        if (dono.length && dono[0].grupo !== grupo) {
            return res.json({ ok: false, motivo: 'codigo_de_outro_afiliado' });
        }
        if (!dono.length) {
            await pool.query(
                `INSERT INTO afiliado_codigos (codigo, grupo, email, front, plataforma, origem, visto_em)
                 VALUES ($1, $2, $3, TRUE, 'perfectpay', 'admin', NOW())
                 ON CONFLICT (codigo) DO NOTHING`, [codigo, grupo, mail]);
            codigoDoGateway.limpaCache();
        }

        await pool.query(
            `INSERT INTO paggins_produto_codigo (grupo, produto_id, codigo) VALUES ($1, $2, $3)
             ON CONFLICT (grupo, produto_id) DO UPDATE SET codigo = EXCLUDED.codigo, em = NOW()`,
            [grupo, id, codigo]);
        // O painel do afiliado consulta os produtos pelo código que ele digitar
        // e ele pode digitar o PPA: o produto precisa estar atribuído ao PPA
        // também, senão o link que ele acabou de cadastrar não aparece.
        await pool.query(
            `INSERT INTO paggins_afiliado_produtos (codigo, produto_id) VALUES ($1, $2)
             ON CONFLICT DO NOTHING`, [codigo, id]);
        res.json({ ok: true, codigo });
    } catch (e) {
        console.error('[admin-afiliados] PUT /paggins/produto-codigos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /paggins/produtos — upsert em lote.
 * Body: { produtos: [{ nome, funil?, ativo?, checkout_uuid? }] }
 *
 * O UUID do checkout passou a ser opcional: o link do afiliado sai da URL do
 * funil, e o checkout já é resolvido lá dentro. O produto é identificado pelo
 * NOME — repetir um nome existente atualiza aquele produto em vez de criar
 * outro. Produto sem nome é ignorado.
 */
router.post('/paggins/produtos', authenticateToken, async (req, res) => {
    try {
        const { produtos } = req.body || {};
        if (!Array.isArray(produtos) || !produtos.length) {
            return res.json({ ok: false, motivo: 'lista_vazia' });
        }
        let inseridos = 0, atualizados = 0, ignorados = 0;
        for (const p of produtos) {
            const nome = (p.nome || '').trim();
            if (!nome) { ignorados++; continue; }
            const uuid = (p.checkout_uuid || '').trim().toLowerCase() || null;
            const ativo = p.ativo !== false;
            const funil = (p.funil || '').trim() || null;
            const r = await pool.query(
                `INSERT INTO paggins_produtos (nome, checkout_uuid, funil, ativo)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (nome) DO UPDATE
                    SET checkout_uuid = COALESCE(EXCLUDED.checkout_uuid, paggins_produtos.checkout_uuid),
                        funil = COALESCE(EXCLUDED.funil, paggins_produtos.funil),
                        ativo = EXCLUDED.ativo
                 RETURNING (xmax = 0) AS inserido`, [nome, uuid, funil, ativo]);
            if (r.rows[0]?.inserido) inseridos++; else atualizados++;
        }
        res.json({ ok: true, inseridos, atualizados, ignorados });
    } catch (e) {
        console.error('[admin-afiliados] POST /paggins/produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * PATCH /paggins/produtos/:id — atualiza um produto (funil, nome, ativo).
 */
router.patch('/paggins/produtos/:id', authenticateToken, async (req, res) => {
    try {
        const { funil, nome, ativo } = req.body || {};
        const sets = [];
        const vals = [];
        let n = 1;
        if (funil !== undefined) { sets.push(`funil = $${n++}`); vals.push((funil || '').trim() || null); }
        if (nome !== undefined) { sets.push(`nome = $${n++}`); vals.push((nome || '').trim()); }
        if (ativo !== undefined) { sets.push(`ativo = $${n++}`); vals.push(!!ativo); }
        if (!sets.length) return res.json({ ok: false, motivo: 'nada_pra_atualizar' });
        vals.push(req.params.id);
        await pool.query(`UPDATE paggins_produtos SET ${sets.join(', ')} WHERE id = $${n}`, vals);
        res.json({ ok: true });
    } catch (e) {
        console.error('[admin-afiliados] PATCH /paggins/produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * DELETE /paggins/produtos/:id — remove um produto.
 */
router.delete('/paggins/produtos/:id', authenticateToken, async (req, res) => {
    try {
        await pool.query('DELETE FROM paggins_produtos WHERE id = $1', [req.params.id]);
        res.json({ ok: true });
    } catch (e) {
        console.error('[admin-afiliados] DELETE /paggins/produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /checkout/gateways — processador de pagamento escolhido por funil.
 *
 * Responde o mapa inteiro (todas as combinações) para o painel desenhar os
 * seletores de uma vez, mais o valor efetivo por funil.
 */
router.get('/checkout/gateways', authenticateToken, async (_req, res) => {
    try {
        const gateways = require('../services/checkout-por-funil');
        const opcoes = gateways.opcoes();
        res.json({ ok: true, opcoes: opcoes, idiomas: opcoes.idiomas, funis: gateways.listar() });
    } catch (e) {
        console.error('[admin-afiliados] GET /checkout/gateways:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /checkout/gateways — grava a escolha de processador.
 * Body: { escolhas: { '<funil>:<idioma>': 'perfectpay'|'paggins'|'' } }
 * Valor vazio devolve o funil/idioma ao default dele.
 */
router.post('/checkout/gateways', authenticateToken, async (req, res) => {
    try {
        const gateways = require('../services/checkout-por-funil');
        const funis = await gateways.salvar((req.body || {}).escolhas);
        res.json({ ok: true, funis });
    } catch (e) {
        console.error('[admin-afiliados] POST /checkout/gateways:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * POST /paggins/cadastrar — cadastra afiliado com produtos selecionados.
 * Body: { nome, email, codigo, codigo_outro, produto_ids: [1,2,3] }
 *
 * O programa é multi checkout: o mesmo afiliado pode ter um código de cada
 * plataforma. Os dois entram no MESMO grupo `e:<email>` — é esse grupo que a
 * tradução do checkout (codigo-do-gateway) usa para achar o irmão quando o
 * funil aberto é da outra plataforma. Sem o irmão, o link do funil da outra
 * plataforma não credita ninguém.
 *
 * `codigo_outro` é o código da PerfectPay (PPA…), opcional. `codigo` é o da
 * Paggins e é obrigatório porque é ele que o painel do afiliado lista.
 */
router.post('/paggins/cadastrar', authenticateToken, async (req, res) => {
    try {
        const { nome, email, codigo, codigo_outro, produto_ids } = req.body || {};
        const cod = (codigo || '').trim().toUpperCase();
        const outro = (codigo_outro || '').trim().toUpperCase();
        const mail = (email || '').trim().toLowerCase();
        if (!cod) return res.json({ ok: false, motivo: 'sem_codigo' });
        if (!mail || !/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(mail)) {
            return res.json({ ok: false, motivo: 'email_invalido' });
        }
        // Formato diz a plataforma: trocar os dois de plataforma gravaria o par
        // ao contrário e o checkout procuraria irmão no lado errado.
        if (!/^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/.test(cod)) {
            return res.json({ ok: false, motivo: 'codigo_paggins_invalido' });
        }
        if (outro && !/^PPA[0-9A-Z]{3,}$/.test(outro)) {
            return res.json({ ok: false, motivo: 'codigo_perfectpay_invalido' });
        }
        if (outro === cod) return res.json({ ok: false, motivo: 'codigos_iguais' });
        const ids = Array.isArray(produto_ids) ? produto_ids.filter(Number.isFinite) : [];
        if (!ids.length) return res.json({ ok: false, motivo: 'sem_produtos' });

        // Os dois códigos no mesmo grupo. O upsert não sobrescreve dono já
        // gravado por outro caminho, mas o grupo é reafirmado: é o vínculo.
        const grupo = `e:${mail}`;
        const pares = [[cod, 'paggins']];
        if (outro) pares.push([outro, 'perfectpay']);
        for (const [c, plat] of pares) {
            await pool.query(
                `INSERT INTO afiliado_codigos (codigo, grupo, nome, email, front, plataforma, origem, visto_em)
                 VALUES ($1, $2, $3, $4, TRUE, $5, 'admin', NOW())
                 ON CONFLICT (codigo) DO UPDATE
                    SET grupo = EXCLUDED.grupo,
                        nome = COALESCE(EXCLUDED.nome, afiliado_codigos.nome),
                        email = COALESCE(EXCLUDED.email, afiliado_codigos.email),
                        plataforma = EXCLUDED.plataforma,
                        visto_em = NOW()`,
                [c, grupo, (nome || '').trim() || null, mail, plat]);
        }
        // O par de códigos acabou de nascer/mudar: o checkout cacheia a
        // tradução por código+gateway, então precisa reler.
        codigoDoGateway.limpaCache();

        // Produtos vão nos DOIS códigos: o painel do afiliado consulta pelo
        // código que ele digitar, e pode ser o PPA.
        const codigos = pares.map(([c]) => c);
        await pool.query('DELETE FROM paggins_afiliado_produtos WHERE codigo = ANY($1)', [codigos]);
        // Um INSERT por código, com placeholders posicionais ($1 = código,
        // $2.. = produtos), em vez de despejar 2×N valores num VALUES só.
        for (const c of codigos) {
            const vals = ids.map((_, i) => `($1, $${i + 2})`).join(',');
            await pool.query(
                `INSERT INTO paggins_afiliado_produtos (codigo, produto_id) VALUES ${vals}
                 ON CONFLICT DO NOTHING`, [c, ...ids]);
        }
        res.json({ ok: true, codigo: cod, codigo_outro: outro || null, produtos: ids.length });
    } catch (e) {
        console.error('[admin-afiliados] POST /paggins/cadastrar:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * PUT /paggins/afiliado/:codigo/produtos — atualiza produtos de afiliado existente.
 * Body: { produto_ids: [1,2,3] }
 *
 * Aceita o código de QUALQUER plataforma e aplica ao grupo inteiro: marcar um
 * produto no PPA tem que valer também no código Paggins do mesmo afiliado, e
 * vice-versa. Sem isso o painel do afiliado mostrava o produto por um código e
 * não pelo outro.
 */
router.put('/paggins/afiliado/:codigo/produtos', authenticateToken, async (req, res) => {
    try {
        const cod = (req.params.codigo || '').toUpperCase();
        if (!cod) return res.json({ ok: false, motivo: 'sem_codigo' });
        const { produto_ids } = req.body || {};
        const ids = Array.isArray(produto_ids) ? produto_ids.filter(Number.isFinite) : [];
        if (!ids.length) return res.json({ ok: false, motivo: 'sem_produtos' });

        // O grupo é o que identifica o afiliado nas duas plataformas.
        const { rows: af } = await pool.query(
            `SELECT alvo.grupo, MAX(alvo.nome) nome, MAX(alvo.email) email,
                    ARRAY_AGG(irmao.codigo) FILTER (WHERE irmao.front) codigos
               FROM afiliado_codigos alvo
               JOIN afiliado_codigos irmao ON irmao.grupo = alvo.grupo
              WHERE alvo.codigo = $1
              GROUP BY alvo.grupo LIMIT 1`, [cod]);
        if (!af.length) return res.json({ ok: false, motivo: 'afiliado_nao_encontrado' });
        const codigos = (af[0].codigos || []).concat(cod);
        const unicos = [...new Set(codigos)];

        // Substitui associações no grupo todo.
        await pool.query('DELETE FROM paggins_afiliado_produtos WHERE codigo = ANY($1)', [unicos]);
        for (const c of unicos) {
            const vals = ids.map((_, i) => `($1, $${i + 2})`).join(',');
            await pool.query(
                `INSERT INTO paggins_afiliado_produtos (codigo, produto_id) VALUES ${vals}
                 ON CONFLICT DO NOTHING`, [c, ...ids]);
        }
        res.json({ ok: true, codigo: cod, codigos: unicos, nome: af[0].nome, email: af[0].email, produtos: ids.length });
    } catch (e) {
        console.error('[admin-afiliados] PUT /paggins/afiliado produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/**
 * GET /paggins/afiliado/:codigo/produtos — produtos atribuídos a um afiliado.
 * Aceita qualquer plataforma e responde com os códigos do grupo, para o painel
 * conseguir mostrar os dois códigos da mesma pessoa.
 */
router.get('/paggins/afiliado/:codigo/produtos', authenticateToken, async (req, res) => {
    try {
        const cod = (req.params.codigo || '').toUpperCase();
        const { rows: dono } = await pool.query(
            `SELECT alvo.grupo, MAX(alvo.nome) nome, MAX(alvo.email) email,
                    ARRAY_AGG(irmao.codigo ORDER BY irmao.plataforma) FILTER (WHERE irmao.front) codigos,
                    ARRAY_AGG(irmao.plataforma ORDER BY irmao.plataforma) FILTER (WHERE irmao.front) plataformas
               FROM afiliado_codigos alvo
               JOIN afiliado_codigos irmao ON irmao.grupo = alvo.grupo
              WHERE alvo.codigo = $1
              GROUP BY alvo.grupo LIMIT 1`, [cod]);
        if (!dono.length) return res.json({ ok: false, motivo: 'afiliado_nao_encontrado' });
        const codigos = dono[0].codigos || [cod];
        const { rows } = await pool.query(
            `SELECT DISTINCT p.id, p.nome, p.checkout_uuid, p.funil
               FROM paggins_afiliado_produtos ap
               JOIN paggins_produtos p ON p.id = ap.produto_id
              WHERE ap.codigo = ANY($1) AND p.ativo
              ORDER BY p.funil NULLS LAST, p.nome`, [codigos]);
        res.json({
            ok: true, produtos: rows, nome: dono[0].nome, email: dono[0].email,
            codigos: codigos, plataformas: dono[0].plataformas || [],
        });
    } catch (e) {
        console.error('[admin-afiliados] GET /paggins/afiliado produtos:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// CAPI Purchase logs — comprovação de disparos com tag de afiliado
// ═══════════════════════════════════════════════════════════════════════════
router.get('/capi-logs', async (req, res) => {
    try {
        const dias = Math.min(parseInt(req.query.dias) || 7, 90);
        const r = await poolLeitura.query(`
            SELECT
                c.transaction_id,
                c.email,
                c.product,
                c.value,
                c.currency,
                c.pixel_id,
                c.pixel_name,
                c.capi_success,
                c.fb_events_received,
                c.match_method,
                c.event_source_url,
                c.funnel_language,
                c.funnel_source,
                c.has_fbc,
                c.has_fbp,
                c.has_ip,
                c.has_user_agent,
                c.has_phone,
                c.has_external_id,
                c.lead_found,
                c.created_at AS capi_sent_at,
                t.created_at AS sale_at,
                t.visitor_id,
                t.status AS tx_status,
                t.phone
            FROM capi_purchase_logs c
            LEFT JOIN transactions t ON c.transaction_id = t.transaction_id
            WHERE c.created_at >= NOW() - INTERVAL '1 day' * $1
            ORDER BY c.created_at DESC
        `, [dias]);

        // Domínios de afiliados
        const affRows = await poolLeitura.query(
            `SELECT host, pixel_id, email FROM afiliado_dominio WHERE status = 'ativo'`
        ).catch(() => ({ rows: [] }));
        const affMap = {};
        affRows.rows.forEach(a => { affMap[a.host] = { pixel: a.pixel_id, email: a.email }; });

        const logs = r.rows.map(row => {
            let host = null;
            try { host = new URL(row.event_source_url).hostname; } catch (_) {}
            const aff = host && affMap[host] ? affMap[host] : null;
            return {
                transaction_id: row.transaction_id,
                email: row.email,
                product: row.product,
                value: row.value,
                currency: row.currency,
                pixel_id: row.pixel_id,
                pixel_name: row.pixel_name,
                capi_success: row.capi_success,
                fb_events_received: row.fb_events_received,
                match_method: row.match_method,
                event_source_url: row.event_source_url,
                origin_host: host,
                is_affiliate: !!aff,
                affiliate_email: aff ? aff.email : null,
                funnel_language: row.funnel_language,
                funnel_source: row.funnel_source,
                has_fbc: row.has_fbc,
                has_fbp: row.has_fbp,
                has_ip: row.has_ip,
                has_user_agent: row.has_user_agent,
                has_phone: row.has_phone,
                has_external_id: row.has_external_id,
                lead_found: row.lead_found,
                phone: row.phone,
                sale_at: row.sale_at,
                capi_sent_at: row.capi_sent_at,
            };
        });

        const sent = logs.filter(l => l.capi_success === true).length;
        const failed = logs.filter(l => l.capi_success === false && !l.match_method?.startsWith('skipped')).length;
        const skipped = logs.filter(l => l.match_method?.startsWith('skipped')).length;
        const affCount = logs.filter(l => l.is_affiliate && l.capi_success).length;
        const totalUSD = logs.filter(l => l.capi_success).reduce((s, l) => s + (parseFloat(l.value) || 0), 0);

        res.json({
            ok: true,
            dias,
            resumo: { total: logs.length, sent, failed, skipped, affiliate: affCount, direct: sent - affCount, totalUSD: Math.round(totalUSD * 100) / 100 },
            logs,
        });
    } catch (e) {
        console.error('[admin-afiliados] /capi-logs:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════════════
// GET /landing-urls — Landing URLs dos leads com UTMs e paginação
// ═══════════════════════════════════════════════════════════════════════
router.get('/landing-urls', async (req, res) => {
    try {
        const janela = intervaloVendas(req.query);
        if (janela.erro) return res.status(400).json({ ok: false, motivo: janela.erro });

        const funil = req.query.funil ? String(req.query.funil).trim() : null;
        const busca = req.query.busca ? String(req.query.busca).trim() : null;
        const limite = Math.min(Math.max(parseInt(req.query.limite) || 100, 1), 100);
        const offset = Math.max(parseInt(req.query.offset) || 0, 0);

        const faixaLead = `l.created_at >= ($1::date::timestamp AT TIME ZONE '${TZ_BR}')
                   AND l.created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')`;
        const filtroFunilLead = `($3::text IS NULL OR l.funnel_source = $3)`;
        const filtroBuscaLead = `($4::text IS NULL OR (
            l.landing_url ILIKE '%' || $4 || '%'
            OR l.email ILIKE '%' || $4 || '%'
            OR l.utm_source ILIKE '%' || $4 || '%'
            OR l.utm_campaign ILIKE '%' || $4 || '%'))`;
        const faixaVisita = `v.created_at >= ($1::date::timestamp AT TIME ZONE '${TZ_BR}')
                   AND v.created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')`;
        const filtroFunilVisita = `($3::text IS NULL OR $3 = 'cashclub')`;
        const filtroBuscaVisita = `($4::text IS NULL OR (
            v.page_url ILIKE '%' || $4 || '%'
            OR v.utm_source ILIKE '%' || $4 || '%'
            OR v.utm_campaign ILIKE '%' || $4 || '%'
            OR v.ref ILIKE '%' || $4 || '%'))`;

        try {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS mymoney_visits (
                    id SERIAL PRIMARY KEY,
                    page_url TEXT NOT NULL,
                    host VARCHAR(180),
                    ref VARCHAR(80),
                    utm_source VARCHAR(120),
                    utm_medium VARCHAR(120),
                    utm_campaign VARCHAR(160),
                    utm_content VARCHAR(160),
                    utm_term VARCHAR(160),
                    atk VARCHAR(180),
                    fbclid VARCHAR(255),
                    created_at TIMESTAMPTZ DEFAULT NOW()
                )`);
        } catch (_) { /* a lista de leads continua se a tabela de visitas falhar */ }

        let rows;
        try {
            ({ rows } = await poolLeitura.query(`
                SELECT * FROM (
                    SELECT l.id, l.email, l.landing_url,
                           l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term,
                           l.funnel_language, l.funnel_source, l.country, l.country_code, l.created_at
                      FROM leads l
                     WHERE ${faixaLead} AND ${filtroFunilLead} AND ${filtroBuscaLead}
                    UNION ALL
                    SELECT v.id, NULL::text AS email, v.page_url AS landing_url,
                           v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.utm_term,
                           'en'::text AS funnel_language, 'cashclub'::text AS funnel_source,
                           NULL::text AS country, NULL::text AS country_code, v.created_at
                      FROM mymoney_visits v
                     WHERE ${faixaVisita} AND ${filtroFunilVisita} AND ${filtroBuscaVisita}
                ) u
                ORDER BY u.created_at DESC
                LIMIT $5 OFFSET $6`,
                [janela.de, janela.ate, funil, busca, limite, offset]));
        } catch (e) {
            ({ rows } = await poolLeitura.query(`
                SELECT l.id, l.email, l.landing_url,
                       l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term,
                       l.funnel_language, l.funnel_source, l.country, l.country_code, l.created_at
                  FROM leads l
                 WHERE ${faixaLead} AND ${filtroFunilLead} AND ${filtroBuscaLead}
                 ORDER BY l.created_at DESC
                 LIMIT $5 OFFSET $6`,
                [janela.de, janela.ate, funil, busca, limite, offset]));
        }

        let total = 0;
        try {
            const tot = await poolLeitura.query(`
                SELECT (
                    (SELECT COUNT(*) FROM leads l WHERE ${faixaLead} AND ${filtroFunilLead} AND ${filtroBuscaLead})
                    +
                    (SELECT COUNT(*) FROM mymoney_visits v WHERE ${faixaVisita} AND ${filtroFunilVisita} AND ${filtroBuscaVisita})
                )::int AS n`,
                [janela.de, janela.ate, funil, busca]);
            total = tot.rows[0] ? Number(tot.rows[0].n) : 0;
        } catch (_) {
            total = rows.length;
        }

        const leads = rows.map((l) => {
            let q = null;
            try { q = new URL(String(l.landing_url || ""), "https://local.invalid").searchParams; } catch (_) { q = null; }
            const daUrl = (chave) => {
                if (!q) return null;
                const v = String(q.get(chave) || "").trim();
                return v || null;
            };
            return {
                ...l,
                utm_source: l.utm_source || daUrl("utm_source"),
                utm_medium: l.utm_medium || daUrl("utm_medium"),
                utm_campaign: l.utm_campaign || daUrl("utm_campaign"),
                utm_content: l.utm_content || daUrl("utm_content"),
                utm_term: l.utm_term || daUrl("utm_term"),
            };
        });

        // Resumo para KPIs
        const comUtm = leads.filter(l => l.utm_source || l.utm_medium || l.utm_campaign).length;
        const sources = new Set(leads.map(l => l.utm_source).filter(Boolean));
        const paises = new Set(leads.map(l => l.country_code).filter(Boolean));

        res.json({ ok: true, leads, total, periodo: janela.nome, comUtm, sources: sources.size, paises: paises.size });
    } catch (e) {
        console.error('[admin-afiliados] /landing-urls:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════════════
// GET /vendas-afiliado — Vendas agrupadas por afiliado (ambas plataformas)
// ═══════════════════════════════════════════════════════════════════════
router.get('/vendas-afiliado', async (req, res) => {
    try {
        const janela = intervaloVendas(req.query);
        if (janela.erro) return res.status(400).json({ ok: false, motivo: janela.erro });

        const codigo = req.query.codigo ? String(req.query.codigo).trim().toUpperCase() : null;
        const faixa = `t.created_at >= ($1::date::timestamp AT TIME ZONE '${TZ_BR}')
                   AND t.created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ_BR}')`;

        const produto = `btrim(regexp_replace(COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,productName}', ''),
            NULLIF(t.raw_data::jsonb #>> '{productName}', ''),
            NULLIF(t.product, ''),
            'Sem nome'), '[[:space:]]+', ' ', 'g'))`;
        const emailComprador = `LOWER(COALESCE(
            NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,email}', ''),
            NULLIF(t.raw_data::jsonb #>> '{customer,email}', ''),
            NULLIF(t.email, '')))`;

        // Filtro por código: busca no código PPA, no grupo (e:email) ou no nome
        const filtroCodigo = codigo ? `AND (x->>'affiliation_code' = $3 OR m.grupo = $3 OR m.grupo = 'e:' || LOWER($3) OR UPPER(m.nome) = $3)` : '';
        const params = [janela.de, janela.ate];
        if (codigo) params.push(codigo);

        const { rows } = await poolLeitura.query(`
            SELECT x->>'affiliation_code' AS codigo,
                   m.grupo, m.nome, m.email AS email_afiliado,
                   t.status, t.created_at,
                   ${produto} AS produto,
                   CASE WHEN t.value ~ '^[0-9.]+$' THEN t.value::numeric ELSE 0 END AS valor,
                   (${COMISSAO_USD}) AS comissao_usd,
                   ${emailComprador} AS email_comprador
              FROM transactions t
              CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
              LEFT JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
             WHERE t.status IN ('approved', 'refunded', 'chargeback')
               AND ${EH_AFILIADO}
               AND ${faixa}
               AND t.value ~ '^[0-9.]+$'
               ${filtroCodigo}`, params);

        // Agrega em JS por AFILIADO (grupo ou email), não por código PPA.
        // Na PerfectPay cada produto tem um código diferente, mas o grupo
        // (e:email ou nome) identifica a pessoa. Sem grupo, cai no código.
        const mapa = new Map();
        for (const r of rows) {
            const chave = r.grupo || r.email_afiliado || r.codigo || 'sem_codigo';
            if (!mapa.has(chave)) {
                mapa.set(chave, {
                    codigos: new Set(), nome: r.nome || null, email: r.email_afiliado || null,
                    vendas: 0, valor_total: 0, comissao_total: 0, estornos: 0,
                    _produtos: new Map(), _ultimas: []
                });
            }
            const af = mapa.get(chave);
            if (r.codigo) af.codigos.add(r.codigo);
            if (!af.nome && r.nome) af.nome = r.nome;
            if (!af.email && r.email_afiliado) af.email = r.email_afiliado;

            if (r.status === 'approved') {
                af.vendas++;
                af.valor_total += Number(r.valor) || 0;
                af.comissao_total += Number(r.comissao_usd) || 0;
                const pm = af._produtos;
                const p = pm.get(r.produto) || { nome: r.produto, vendas: 0, valor: 0 };
                p.vendas++; p.valor += Number(r.comissao_usd) || 0;
                pm.set(r.produto, p);
                af._ultimas.push({
                    data: r.created_at, produto: r.produto,
                    valor: Number(r.valor) || 0, email_comprador: r.email_comprador
                });
            } else {
                af.estornos++;
            }
        }

        const arred = (n) => Math.round(n * 100) / 100;
        const afiliados = [...mapa.values()]
            .map((af) => ({
                codigo: [...af.codigos].join(', '), codigos: [...af.codigos],
                nome: af.nome, email: af.email,
                vendas: af.vendas,
                valor_total: arred(af.valor_total),
                comissao_total: arred(af.comissao_total),
                ticket_medio: af.vendas ? arred(af.valor_total / af.vendas) : 0,
                estornos: af.estornos,
                produtos: [...af._produtos.values()]
                    .sort((a, b) => b.valor - a.valor).slice(0, 10)
                    .map((p) => ({ ...p, valor: arred(p.valor) })),
                ultimas_vendas: af._ultimas
                    .sort((a, b) => new Date(b.data) - new Date(a.data)).slice(0, 5)
            }))
            .sort((a, b) => b.comissao_total - a.comissao_total);

        res.json({ ok: true, afiliados, periodo: janela.nome });
    } catch (e) {
        console.error('[admin-afiliados] /vendas-afiliado:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

module.exports = router;
