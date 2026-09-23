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
const mapa = require('../services/afiliados-mapa');
const { leTabela } = require('../services/xlsx-simples');
const { baseLinks } = require('../lib/link-base');
const { ofertasAdmin } = require('../services/afiliados-desempenho');

router.use(authenticateToken);

/** Cobertura atual, pra dar contexto antes de colar qualquer coisa. */
router.get('/resumo', async (req, res) => {
    try {
        await mapa.garanteTabela();
        const { rows: t } = await pool.query(`
            SELECT COUNT(*)::int codigos,
                   COUNT(*) FILTER (WHERE front)::int fronts,
                   COUNT(DISTINCT grupo)::int afiliados,
                   COUNT(DISTINCT grupo) FILTER (WHERE grupo LIKE 'e:%')::int com_email
              FROM afiliado_codigos`);
        const { rows: o } = await pool.query(
            `SELECT origem, COUNT(*)::int n FROM afiliado_codigos GROUP BY 1 ORDER BY 2 DESC`);
        const { rows: f } = await pool.query(`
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
              FROM vistos LEFT JOIN afiliado_codigos m ON m.codigo = vistos.c`);
        res.json({ ok: true, ...t[0], porOrigem: o, cobertura: f[0] });
    } catch (e) {
        console.error('[admin-afiliados] /resumo:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

/** Lista os afiliados conhecidos, pra reaproveitar e-mail sem digitar errado. */
router.get('/lista', async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT grupo, MAX(nome) nome, MIN(email) email,
                   COUNT(*)::int codigos, COUNT(*) FILTER (WHERE front)::int fronts,
                   MAX(visto_em) visto_em
              FROM afiliado_codigos GROUP BY grupo
             ORDER BY COUNT(*) FILTER (WHERE front) DESC, MAX(nome) NULLS LAST`);
        res.json({ ok: true, afiliados: rows });
    } catch (e) {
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
router.get('/painel', async (req, res) => {
    try {
        await mapa.garanteTabela();
        const { rows } = await pool.query(`
            WITH v AS (
                SELECT m.grupo, t.created_at,
                       (x->>'commission_amount')::numeric AS comissao,
                       t.value::numeric AS venda
                  FROM transactions t
                  CROSS JOIN LATERAL jsonb_array_elements(t.raw_data::jsonb -> 'commission') x
                  JOIN afiliado_codigos m ON m.codigo = x->>'affiliation_code'
                 WHERE t.status = 'approved'
                   AND (x->>'affiliation_type_enum') = '5'
                   AND t.created_at > NOW() - INTERVAL '180 days'
                   AND t.value ~ '^[0-9.]+$'),
            porGrupo AS (
                SELECT grupo,
                       MAX(created_at) AS ultima,
                       COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS v7,
                       COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '30 days')::int AS v30,
                       COUNT(*)::int AS v180,
                       COALESCE(ROUND(SUM(comissao) FILTER (
                           WHERE created_at > NOW() - INTERVAL '7 days'), 2), 0)::float8 AS c7,
                       COALESCE(ROUND(SUM(comissao) FILTER (
                           WHERE created_at > NOW() - INTERVAL '30 days'), 2), 0)::float8 AS c30,
                       COALESCE(ROUND(SUM(venda) FILTER (
                           WHERE created_at > NOW() - INTERVAL '30 days'), 2), 0)::float8 AS bruto30
                  FROM v GROUP BY 1),
            base AS (
                SELECT grupo, MAX(nome) AS nome, MIN(email) AS email,
                       COUNT(*)::int AS codigos,
                       COUNT(*) FILTER (WHERE front)::int AS fronts,
                       -- Um código de front qualquer, pro botão que monta o link
                       -- pessoal. Qualquer código do grupo resolveria, mas de
                       -- front o link já sai apontando pra uma página de venda.
                       MIN(codigo) FILTER (WHERE front) AS codigo_front
                  FROM afiliado_codigos GROUP BY grupo)
            SELECT b.*, COALESCE(p.v7, 0) v7, COALESCE(p.v30, 0) v30,
                   COALESCE(p.v180, 0) v180, COALESCE(p.c7, 0) c7,
                   COALESCE(p.c30, 0) c30, COALESCE(p.bruto30, 0) bruto30,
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
             ORDER BY COALESCE(p.c30, 0) DESC, b.fronts DESC, b.nome NULLS LAST`,
            [[...mapa.REMOVIDOS].map((e) => 'e:' + e), [...mapa.REMOVIDOS]]);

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
                bruto30: Math.round(soma('bruto30', emJogo) * 100) / 100,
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
            },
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
        const { email, nome, texto, aplicar } = req.body || {};
        const out = await mapa.importa({ email, nome, texto, aplicar: aplicar === true });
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
        const { arquivo, aplicar } = req.body || {};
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
        const out = await mapa.importaTabela(linhas, { aplicar: aplicar === true });
        res.json(out);
    } catch (e) {
        console.error('[admin-afiliados] /importar-arquivo:', e.message);
        res.status(500).json({ ok: false, motivo: e.message });
    }
});

module.exports = router;
