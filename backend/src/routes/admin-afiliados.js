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
