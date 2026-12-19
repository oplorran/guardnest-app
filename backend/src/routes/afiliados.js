'use strict';

/**
 * Resolução de código do painel /afiliados.
 *
 * Fica montado DENTRO de /afiliados, depois do afiliadosGate, então herda o
 * mesmo portão da página — sem cookie válido não responde. Isso importa porque
 * antes os 1.319 códigos vinham dentro do HTML: quem passasse do portão uma vez
 * levava a lista inteira embora. Aqui só sai o afiliado do código perguntado.
 */

const express = require('express');
const router = express.Router();
const mapa = require('../services/afiliados-mapa');
const { desempenho, placar, vendasCsv } = require('../services/afiliados-desempenho');
const { baseLinks } = require('../lib/link-base');
const { usdBrl } = require('../services/cotacao');
const dominio = require('../services/afiliado-dominio');
const plataformaDoProduto = require('../services/plataforma-do-produto');
const pool = require('../database');

// Token de anúncio (UPSELL_AD_TOKEN), num lugar só: vai nos parâmetros de URL do
// Meta e marca a venda como tráfego pago. Sai do /links E do /desempenho — o
// /links é a chamada rápida que monta o bloco de parâmetros, e sem o atk aqui o
// bloco nascia sem ele por ~1s, até o /desempenho chegar.
const adToken = () => (process.env.UPSELL_AD_TOKEN || '').trim() || null;

// Código e e-mail chegam no corpo de um POST. Em GET o e-mail ia na query e
// ficava no log de acesso e no histórico do navegador. O GET continua
// respondendo pra aba que ainda estiver aberta com a página antiga.
router.use('/api', express.json({ limit: '4kb' }));
const par = (req) => ({
    code: (req.body && req.body.code) || req.query.code,
    email: (req.body && req.body.email) || req.query.email,
    plataforma: (req.body && req.body.plataforma) || req.query.plataforma || null,
});

async function links(req, res) {
    // Dado de afiliado não vai pra cache de CDN nem de browser.
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email, plataforma } = par(req);
        const out = await mapa.resolve(code, email, { plataforma });
        if (out.ok) mapa.marcaAcesso(code);
        // Código fora do mapa: quase sempre afiliado novo que ainda não vendeu.
        // Fica registrado pra admin saber quem está esperando o relatório.
        if (!out.ok && out.motivo === 'desconhecido') {
            mapa.registraTentativa(code, email).catch((e) => console.error('[afiliados] tentativa:', e.message));
        }
        // Domínio dos links, decidido AQUI e não pelo endereço da janela.
        //
        // O painel montava os links com window.location.origin, então quem
        // abrisse por go.zappdetect.com saía anunciando naquele domínio — que
        // está na Spamhaus DBL como phishing desde 05/09, e é justamente o que o
        // link-base existe pra evitar. Como o afiliado guarda o link do painel
        // que recebeu, não dava pra corrigir só mandando um endereço novo: quem
        // já tem o antigo continuaria copiando o domínio queimado.
        //
        // Sai de baseLinks() pra ter UM lugar pra girar quando o próximo for
        // listado, o mesmo que os e-mails já usam. Com domínio próprio ativo,
        // o painel lista cada domínio ativo dele e o padrão, e o afiliado alterna.
        const proprias = out.ok ? await dominio.basesDe(email) : [];
        const publica = baseLinks();
        out.base = proprias[0] || publica;
        out.basePublica = publica;
        out.basePropria = proprias[0] || null;
        out.basesProprias = proprias;
        out.atk = adToken();
        // Câmbio em toda resposta que a página pinta com dinheiro: a que chegar
        // primeiro já desenha em R$, sem piscar em dólar.
        out.cotacao = await usdBrl();
        res.json(out);
    } catch (e) {
        console.error('[afiliados] /api/links falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
}
router.get('/api/links', links);
router.post('/api/links', links);

/**
 * GET /api/desempenho
 *
 * Quanto cada front vende e quanto paga de comissão, medido. É o que permite
 * ordenar os links pelo que dá dinheiro em vez de por idioma, e é agregado —
 * nenhum número aqui é de um afiliado específico, então serve a todos e pode
 * ficar em cache. Não é bloqueante pro painel: se falhar, os links continuam
 * saindo, só sem estatística.
 */
router.get('/api/desempenho', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const [d, cotacao] = await Promise.all([desempenho(), usdBrl()]);
        // O domínio também sai aqui, e não só em /api/links, porque este endpoint
        // é chamado no carregamento da página, sem código nenhum. Assim o painel
        // já sabe o domínio antes de o afiliado colar o código — inclusive pro
        // gerador manual, que monta link sem passar pelo /api/links.
        // atk: o token de anúncio (UPSELL_AD_TOKEN) que vai nos parâmetros de URL
        // do Meta. É ele que marca a venda como de tráfego pago no checkout e nos
        // upsells, e o kit do afiliado não o incluía. Sai daqui, e não escrito na
        // página, pra acompanhar quando o token girar.
        const atk = adToken();
        res.json(d ? { ok: true, base: baseLinks(), atk, cotacao, ...d }
            : { ok: false, base: baseLinks(), atk, cotacao, motivo: 'indisponivel' });
    } catch (e) {
        console.error('[afiliados] /api/desempenho falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

/**
 * POST /api/placar { code, email }
 *
 * Números do próprio afiliado. Exige o par código + e-mail porque aqui, ao
 * contrário dos links, o que sai é faturamento: o código viaja dentro de todo
 * anúncio dele (?ref=), então liberar receita só com o código seria publicar
 * quanto cada afiliado ganha pra quem visse um anúncio. Herda o limitador de
 * /afiliados/api, que barra varredura.
 */
async function rotaPlacar(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email } = par(req);
        const [out, cotacao] = await Promise.all([placar({ codigo: code, email }), usdBrl()]);
        res.json({ ...out, cotacao });
    } catch (e) {
        console.error('[afiliados] /api/placar falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
}
router.get('/api/placar', rotaPlacar);
router.post('/api/placar', rotaPlacar);

/**
 * POST /api/vendas.csv { code, email }
 *
 * Baixa as vendas dos últimos 90 dias do afiliado em CSV, pra conferir com a
 * PerfectPay. Confere o par código+e-mail igual ao placar: é faturamento.
 */
async function rotaCsv(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email } = par(req);
        const out = await vendasCsv({ codigo: code, email });
        if (!out.ok) return res.status(400).json(out);
        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="minhas-vendas-${String(code).toUpperCase()}.csv"`);
        res.send(out.csv);
    } catch (e) {
        console.error('[afiliados] /api/vendas.csv falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
}
router.get('/api/vendas.csv', rotaCsv);
router.post('/api/vendas.csv', rotaCsv);

/**
 * POST /api/confere-link { url }
 *
 * O "testar meu link" do kit de primeira venda. Confere do servidor, e não
 * abrindo no navegador do afiliado: aberto direto, sem vir de anúncio, o link
 * do Instagram mostra a página neutra, e isso ele leria como link quebrado.
 * Só aceita URL do domínio de links e de um prefixo de funil conhecido, pra
 * não virar um proxy que busca qualquer endereço.
 */
router.post('/api/confere-link', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    let u;
    try { u = new URL(String((req.body && req.body.url) || '')); } catch { return res.json({ ok: false, motivo: 'url' }); }
    const base = new URL(baseLinks());
    const prefixos = Object.values(mapa.PREFIXO_LINK).flatMap((p) => Object.values(p));
    const conhecido = prefixos.some((p) => u.pathname === p + '/' || u.pathname.startsWith(p + '/'));
    const hostOk = u.host === base.host || dominio.permiteHost(u.host);
    if (!hostOk || u.protocol !== 'https:' || !conhecido) return res.json({ ok: false, motivo: 'url' });
    const t0 = Date.now();
    try {
        const r = await fetch(u.toString(), { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        res.json({ ok: r.status === 200, status: r.status, ms: Date.now() - t0 });
    } catch (e) {
        res.json({ ok: false, motivo: 'fora_do_ar', ms: Date.now() - t0 });
    }
});

/**
 * POST /api/dominio { code, email, host? , verificar?, remover? }
 *
 * Cadastro dos domínios raiz. O par código+e-mail é conferido como nos links.
 * A mesma conta pode guardar vários hosts. Remover e verificar agem num host.
 */
router.post('/api/dominio', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email } = par(req);
        // Domínio é por CONTA (email), não por plataforma. Ignorar o filtro
        // de plataforma permite cadastrar de qualquer painel (Paggins ou PP).
        const dono = await mapa.resolve(code, email);
        // 'desconhecido' = código reconhecido (par código+email confere) mas
        // sem produto/funil atribuído ainda. Pra domínio basta a identidade.
        if (!dono.ok && dono.motivo !== 'desconhecido') return res.json(dono);
        if (!dominio.liberado(email)) return res.json({ ok: false, motivo: 'nao_liberado' });
        const body = req.body || {};
        if (body.remover) return res.json(await dominio.remover(email, body.host));
        if (body.verificar) return res.json(await dominio.verificar(email, body.host));
        if (body.pixel_salvar) {
            const tokenVeio = Object.prototype.hasOwnProperty.call(body, 'pixel_token') || body.limpar_token === true;
            return res.json(await dominio.gravarPixel(email, body.host, body.pixel_id, body.pixel_token, tokenVeio));
        }
        if (body.tiktok_salvar) {
            const tokenVeio = Object.prototype.hasOwnProperty.call(body, 'tiktok_access_token') || body.tiktok_limpar_token === true;
            return res.json(await dominio.gravarTiktok(email, body.host, body.tiktok_pixel_id, body.tiktok_access_token, tokenVeio));
        }
        if (body.verificar_meta)   return res.json(await dominio.verificarMeta(email, body.host));
        if (body.verificar_tiktok) return res.json(await dominio.verificarTiktok(email, body.host));
        // Salvar o mapa produto → pixel (popup obrigatório). Aceita { mapa } ou
        // { codigo_produto, host }. Valida que o host é do próprio afiliado.
        if (body.produto_pixel_salvar) {
            const pp = require('../services/afiliado-produto-pixel');
            if (body.codigos_host) {
                return res.json(await pp.salvarDoHost(email, body.host, body.codigos_host));
            }
            const mapa = body.mapa || (body.codigo_produto ? { [body.codigo_produto]: body.host_produto || body.pixel_host || '' } : {});
            return res.json(await pp.salvar(email, mapa));
        }
        if (!body.host) {
            const out = await dominio.consultar(email);
            // Mapa produto → pixel do afiliado, para o popup obrigatório.
            try {
                const pp = require('../services/afiliado-produto-pixel');
                if (out && out.ok) out.produtos_pixel = await pp.listar(email);
            } catch (_mp) { /* fail-open */ }
            return res.json(out);
        }
        res.json(await dominio.salvar(email, body.host));
    } catch (e) {
        console.error('[afiliados] /api/dominio falhou:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
});

/**
 * GET/POST /api/paggins-produtos — produtos atribuídos ao afiliado.
 * Requer code + email (mesmo par do /api/links).
 *
 * Cada produto sai com `plataforma` e, quando o checkout é PerfectPay, com
 * `codigo_produto`: lá o código do afiliado é POR PRODUTO, e um código único
 * não credita. `parametro` diz o que o link recebe (`aff` ou `ref+src`).
 */
async function pagginsProdutos(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email } = par(req);
        const cod = (code || '').trim().toUpperCase();
        const mail = (email || '').trim().toLowerCase();
        if (!cod || !mail) return res.json({ ok: false, motivo: 'par_incompleto' });
        const { rows } = await pool.query(
            `SELECT p.id, p.nome, p.checkout_uuid, p.funil
               FROM paggins_afiliado_produtos ap
               JOIN paggins_produtos p ON p.id = ap.produto_id
              WHERE ap.codigo = $1 AND p.ativo
              ORDER BY p.funil NULLS LAST, p.nome`, [cod]);
        const { rows: pc } = await pool.query(
            `SELECT produto_id, codigo FROM paggins_produto_codigo WHERE grupo = $1`, [`e:${mail}`]);
        const porProduto = {};
        for (const r of pc) porProduto[r.produto_id] = r.codigo;
        for (const r of rows) {
            r.plataforma = plataformaDoProduto.plataforma(r);
            r.parametro = plataformaDoProduto.parametros(r).join('+');
            r.codigo_produto = porProduto[r.id] || null;
        }
        res.json({ ok: true, codigo: cod, produtos: rows });
    } catch (e) {
        console.error('[afiliados] /api/paggins-produtos:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
}
router.get('/api/paggins-produtos', pagginsProdutos);
router.post('/api/paggins-produtos', pagginsProdutos);

/**
 * GET /api/catalogo-produtos?code=&email=
 * Catálogo de produtos (código + nome) para o popup de escolha de pixel.
 * Só devolve para quem se identifica com o par código+e-mail.
 */
async function catalogoProdutos(req, res) {
    res.set('Cache-Control', 'no-store');
    try {
        const { code, email } = par(req);
        const dono = await mapa.resolve(code, email);
        if (!dono.ok && dono.motivo !== 'desconhecido') return res.json(dono);
        const pp = require('../services/afiliado-produto-pixel');
        const cat = await pp.catalogo(email, code);
        res.json({ ok: true, produtos: cat.produtos, funis: cat.funis });
    } catch (e) {
        console.error('[afiliados] /api/catalogo-produtos:', e.message);
        res.status(500).json({ ok: false, motivo: 'indisponivel' });
    }
}
router.get('/api/catalogo-produtos', catalogoProdutos);
router.post('/api/catalogo-produtos', catalogoProdutos);

module.exports = router;
