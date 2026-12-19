'use strict';

/**
 * Mapa produto → pixel do afiliado.
 *
 * O código do produto (`raw_data->'product'->>'code'`, ex.: PPPBFSJS = Hub AI)
 * chega no webhook da PerfectPay e NÃO depende de cookie, sck ou visitante. É o
 * único sinal de servidor que sempre existe. Em vez de adivinhar o domínio do
 * afiliado (o que errava nas vendas do mesmo afiliado com dois pixels), o
 * afiliado declara qual produto roda em qual domínio e a venda casa direto.
 *
 * Tabela: afiliado_produto_pixel
 *   email, produto_codigo (PK), host -> pixel vem de afiliado_dominio (host).
 *
 * Precedência de decisão (definida com o usuário):
 *   1. aff_host carimbado pelo checkout (domínio onde a compra ocorreu) VENCE.
 *   2. mapa produto → pixel do afiliado (fallback).
 *   3. histórico do visitante / domínio único / palpite marcado "não declarado".
 */

const pool = require('../database');

let _pronta = false;
let _criando = null;

function garanteTabela() {
    if (_pronta) return Promise.resolve();
    if (!_criando) _criando = criaTabela().finally(() => { _criando = null; });
    return _criando;
}

async function criaTabela() {
    if (_pronta) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS afiliado_produto_pixel (
        email          TEXT NOT NULL,
        produto_codigo TEXT NOT NULL,
        host           TEXT NOT NULL,
        atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (email, produto_codigo)
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS afiliado_produto_pixel_host_idx
        ON afiliado_produto_pixel (host)`);
    _pronta = true;
}

function emailDe(email) {
    return String(email || '').trim().toLowerCase();
}

function normCodigo(bruto) {
    return String(bruto || '').trim().toUpperCase();
}

/** Mapa { produto_codigo: host } do afiliado. */
async function listar(email) {
    if (!emailDe(email)) return {};
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT produto_codigo, host FROM afiliado_produto_pixel WHERE email = $1`,
        [emailDe(email)]
    );
    const out = {};
    for (const r of rows) out[r.produto_codigo] = r.host;
    return out;
}

/**
 * Grava o mapa do afiliado: `mapa` é { CODIGO: host } (ou [] de pares).
 * Linhas com host vazio são apagadas (desmarcou o produto).
 * Retorna a lista final e avisos (produto repetido em dois domínios).
 */
async function salvar(email, mapa) {
    const emailN = emailDe(email);
    if (!emailN) return { ok: false, motivo: 'nao_liberado' };
    await garanteTabela();

    const pares = Array.isArray(mapa)
        ? mapa.map((x) => [normCodigo(x.codigo || x.produto || x.codigo_produto), String(x.host || '').trim().toLowerCase()])
        : Object.entries(mapa || {}).map(([k, v]) => [normCodigo(k), String(v || '').trim().toLowerCase()]);

    // Domínios que o afiliado realmente tem (ativo) — não aceita host de terceiro.
    const { rows: dom } = await pool.query(
        `SELECT host FROM afiliado_dominio WHERE email = $1 AND status = 'ativo'`, [emailN]
    );
    const permitidos = new Set(dom.map((r) => String(r.host).toLowerCase()));

    const limpos = [];
    for (const [codigo, host] of pares) {
        if (!codigo) continue;
        if (!host) { limpos.push([codigo, null]); continue; }
        if (!permitidos.has(host)) {
            return { ok: false, motivo: 'host_desconhecido', host, dominios: [...permitidos] };
        }
        limpos.push([codigo, host]);
    }

    for (const [codigo, host] of limpos) {
        if (host) {
            await pool.query(
                `INSERT INTO afiliado_produto_pixel (email, produto_codigo, host, atualizado_em)
                 VALUES ($1, $2, $3, NOW())
                 ON CONFLICT (email, produto_codigo) DO UPDATE
                    SET host = EXCLUDED.host, atualizado_em = NOW()`,
                [emailN, codigo, host]
            );
        } else {
            await pool.query(
                `DELETE FROM afiliado_produto_pixel WHERE email = $1 AND produto_codigo = $2`,
                [emailN, codigo]
            );
        }
    }

    const final = await listar(emailN);
    const contagem = {};
    for (const [codigo, host] of Object.entries(final)) {
        if (!host) continue;
        contagem[host] = (contagem[host] || 0) + 1;
    }
    // Aviso (não bloqueia): mesmo produto declarado em mais de um domínio não
    // separa — o mapa guarda um host por produto.
    const avisos = [];
    const vistos = {};
    for (const [codigo, host] of limpos) {
        if (!host) continue;
        if (vistos[host]) avisos.push({ host, produtos: [vistos[host], codigo] });
        else vistos[host] = codigo;
    }

    return { ok: true, mapa: final, avisos };
}

/**
 * Códigos candidatos do mapa para um produto do webhook. O `produtoCodigo`
 * chega como product.code (quase sempre nulo em Cash Club) e pode ser
 * complementado por nome do produto/plano (ex.: "Vireon…", "CashClub AI…").
 * Para funis com product.code compartilhado/nulo o afiliado salva a chave do
 * funil (CASHC LUB / VIREON) e o match aceita qualquer um dos sinais.
 */
function chavesDoProduto(produtoCodigo, produtoNome, planoNome) {
    const chaves = [];
    const add = (v) => {
        const c = normCodigo(v);
        if (c && !chaves.includes(c)) chaves.push(c);
    };
    add(produtoCodigo);
    const nome = `${produtoNome || ''} ${planoNome || ''}`.toLowerCase();
    if (nome.includes('cashclub') || nome.includes('cash club') || normCodigo(produtoCodigo) === 'PPPBFSK0') {
        add('CASHCLUB'); add('PPPBFSK0');
    }
    if (nome.includes('vireon') || /^PPU38CQ/i.test(normCodigo(produtoCodigo))) add('VIREON');
    return chaves;
}

/**
 * Pixel do produto para o afiliado, ou null quando não declarado.
 * Devolve { host, pixel_id, pixel_token } lido de afiliado_dominio.
 * @param {string} [produtoNome] nome do produto/plano (para Cash Club/Vireon,
 *   cujo product.code pode ser nulo ou compartilhado).
 */
async function pixelDoProduto(email, produtoCodigo, produtoNome, planoNome) {
    const emailN = emailDe(email);
    const chaves = chavesDoProduto(produtoCodigo, produtoNome, planoNome);
    if (!emailN || !chaves.length) return null;
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT m.host, ad.pixel_id, ad.pixel_token
           FROM afiliado_produto_pixel m
           JOIN afiliado_dominio ad ON ad.host = m.host AND ad.status = 'ativo'
          WHERE m.email = $1 AND m.produto_codigo = ANY($2::text[])
            AND ad.pixel_id IS NOT NULL AND ad.pixel_id <> ''
            AND ad.pixel_token IS NOT NULL AND ad.pixel_token <> ''
          ORDER BY array_position($2::text[], m.produto_codigo)
          LIMIT 1`,
        [emailN, chaves]
    );
    return rows[0] || null;
}

/** Produto declarado pelo afiliado sem pixel configurado (marca "não declarado"). */
async function declaradoSemPixel(email, produtoCodigo, produtoNome, planoNome) {
    const emailN = emailDe(email);
    const chaves = chavesDoProduto(produtoCodigo, produtoNome, planoNome);
    if (!emailN || !chaves.length) return null;
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT host FROM afiliado_produto_pixel WHERE email = $1 AND produto_codigo = ANY($2::text[])
         ORDER BY array_position($2::text[], produto_codigo) LIMIT 1`,
        [emailN, chaves]
    );
    return rows[0] ? rows[0].host : null;
}

/**
 * Salva o mapa de UM host: recebe a lista de códigos escolhidos para aquele
 * domínio e apaga os que apontavam para o host e saíram da seleção. É o que o
 * popup obrigatório usa — a escolha é por domínio, então o escopo é o host.
 */
async function salvarDoHost(email, hostBruto, codigos) {
    const emailN = emailDe(email);
    const host = String(hostBruto || '').trim().toLowerCase();
    if (!emailN) return { ok: false, motivo: 'nao_liberado' };
    if (!host) return { ok: false, motivo: 'vazio' };
    await garanteTabela();
    const { rows: dom } = await pool.query(
        `SELECT host FROM afiliado_dominio WHERE email = $1 AND host = $2 AND status = 'ativo'`,
        [emailN, host]
    );
    if (!dom.length) return { ok: false, motivo: 'host_desconhecido', host };

    const lista = (Array.isArray(codigos) ? codigos : [])
        .map(normCodigo).filter(Boolean);
    const antes = await listar(emailN);

    // Produtos podem morar em um domínio só: sai do host o que não está marcado.
    await pool.query(
        `DELETE FROM afiliado_produto_pixel
          WHERE email = $1 AND host = $2
            AND NOT (produto_codigo = ANY($3::text[]))`,
        [emailN, host, lista]
    );

    for (const codigo of lista) {
        await pool.query(
            `INSERT INTO afiliado_produto_pixel (email, produto_codigo, host, atualizado_em)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (email, produto_codigo) DO UPDATE
                SET host = EXCLUDED.host, atualizado_em = NOW()`,
            [emailN, codigo, host]
        );
    }

    const final = await listar(emailN);
    // Aviso (não bloqueia): produto que já estava em outro domínio e foi movido
    // para este. O mapa guarda um host por produto; o último salvado vence e o
    // afiliado é avisado para não anunciá-lo nos dois ao mesmo tempo.
    const avisos = [];
    for (const codigo of lista) {
        if (antes[codigo] && antes[codigo] !== host) {
            avisos.push({ produto: codigo, de: antes[codigo], para: host });
        }
    }
    return { ok: true, host, mapa: final, avisos };
}

function nomeLimpo(n) {
    return String(n || '').replace(/\s*\|\s*20\d\d\s*$/i, '').replace(/\s+/g, ' ').trim();
}

/**
 * Catálogo para o popup: agrupado por FUNIL (Instagram/WhatsApp/Tinder ×
 * idioma), porque é o funil que compartilha domínio, pixel e token — ofertas
 * como "Instagram — Inglês" vendem vários códigos de produto, e o afiliado
 * reconhece a oferta pelo funil, não pelo código.
 *
 * Devolve `{ produtos, funis }`:
 *   produtos: [{ codigo, nome, vendas, upsell, funil }]
 *   funis:    [{ key, label, channel, lang, codigos, vendas, produtos }]
 *
 * O mapa continua sendo gravado por código (é o que o webhook traz), mas o
 * popup seleciona um funil e salva todos os códigos dele de uma vez.
 */
async function catalogo(emailBruto, codeBruto) {
    let skip = [];
    try {
        const mod = require('./facebook-capi');
        skip = (mod && mod.LOVETRACK_SKIP_CODES) || [];
    } catch (_e) { /* sem a lista, tudo vira principal */ }

    let fr = null;
    try { fr = require('../lib/funnel-registry'); } catch (_e) { /* sem registro */ }
    const funnels = fr ? fr.list() : [];
    const caseSql = funnels
        .map((f) => `WHEN (${fr.get(f.key).txWhere}) THEN '${f.key}'`)
        .join(' ');

    const { rows } = await pool.query(`
        SELECT codigo, funil, COUNT(*)::int AS n
          FROM (
            SELECT upper(raw_data->'product'->>'code') AS codigo,
                   CASE ${caseSql || "WHEN false THEN 'outros'"} ELSE 'outros' END AS funil
              FROM transactions
             WHERE raw_data->'product'->>'code' IS NOT NULL
               AND raw_data->'metadata'->>'src' LIKE 'PPA%'
               AND created_at >= NOW() - INTERVAL '180 days'
          ) x
         GROUP BY 1, 2
    `);

    // Nome mais frequente por código, numa consulta só.
    const { rows: nomes } = await pool.query(`
        SELECT DISTINCT ON (codigo) codigo, nome
          FROM (
            SELECT upper(raw_data->'product'->>'code') AS codigo,
                   raw_data->'product'->>'name' AS nome,
                   COUNT(*)::int AS n
              FROM transactions
             WHERE raw_data->'product'->>'code' IS NOT NULL
               AND raw_data->'product'->>'name' IS NOT NULL
               AND created_at >= NOW() - INTERVAL '180 days'
             GROUP BY 1, 2
          ) y
         ORDER BY codigo, n DESC
    `).catch(() => ({ rows: [] }));
    const nomeDe = {};
    for (const r of nomes) nomeDe[r.codigo] = nomeLimpo(r.nome);

    // Funil dominante por código (se um código aparece em dois idiomas, fica no
    // que tem mais vendas). O número de vendas é por código no funil vencedor.
    const porCodigo = {};
    for (const r of rows) {
        if (!r.codigo) continue;
        porCodigo[r.codigo] = porCodigo[r.codigo] || [];
        porCodigo[r.codigo].push([r.funil || 'outros', r.n]);
    }

    // Ofertas atribuídas ao afiliado: a fonte é paggins_afiliado_produtos (o
    // mesmo vínculo que o painel usa para montar os links). Sem isso, o popup
    // mostrava todo o histórico global (incluindo funis que o afiliado não tem)
    // e escondia Cash Club/Vireon, cujos códigos de produto não aparecem em src
    // PPA no webhook. Se nada for atribuído, cai no catálogo global.
    let atribuidos = [];
    const codAf = String(codeBruto || '').trim().toUpperCase();
    const mailAf = emailDe(emailBruto);
    try {
        const conds = [];
        const params = [];
        if (codAf) { params.push(codAf); conds.push(`ap.codigo = $${params.length}`); }
        if (mailAf) {
            params.push(`e:${mailAf}`);
            conds.push(`EXISTS (SELECT 1 FROM afiliado_codigos ac WHERE ac.grupo = $${params.length} AND ac.codigo = ap.codigo)`);
        }
        if (conds.length) {
            const q = await pool.query(
                `SELECT DISTINCT p.id, p.nome, p.funil
                   FROM paggins_afiliado_produtos ap
                   JOIN paggins_produtos p ON p.id = ap.produto_id
                  WHERE (${conds.join(' OR ')}) AND p.ativo`, params
            ).catch(() => ({ rows: [] }));
            atribuidos = q.rows || [];
        }
    } catch (_e) { /* sem tabela de produtos: cai no catálogo global */ }

    const funisAf = new Set();
    for (const a of atribuidos) {
        let alvo = null;
        try { alvo = require('./plataforma-do-produto').canalDaUrl(a.funil); } catch (_e) { alvo = null; }
        if (alvo && alvo.canal === 'cashclub') funisAf.add('cashclub');
        else if (alvo && alvo.canal === 'vireon') funisAf.add('vireon');
        else if (alvo && alvo.canal === 'instagram') funisAf.add(`insta-${alvo.idioma || 'en'}`);
        else if (alvo && alvo.canal === 'whatsapp') funisAf.add(`whatsapp-${alvo.idioma || 'en'}`);
        else if (alvo && alvo.canal === 'tinder') funisAf.add('tinder-en');
    }

    const produtos = [];
    const grupos = {};
    for (const [codigo, arr] of Object.entries(porCodigo)) {
        arr.sort((a, b) => b[1] - a[1]);
        const funil = arr[0][0];
        if (funisAf.size && !funisAf.has(funil)) continue;
        const vendas = arr.reduce((s, x) => s + x[1], 0);
        const item = {
            codigo,
            nome: nomeDe[codigo] || codigo,
            vendas,
            upsell: skip.includes(codigo),
            funil,
        };
        produtos.push(item);
        if (!grupos[funil]) {
            const meta = fr && fr.get(funil);
            grupos[funil] = {
                key: funil,
                label: meta ? meta.label : 'Outros produtos',
                channel: meta ? meta.channel : 'outros',
                lang: meta ? meta.lang : null,
                codigos: [],
                vendas: 0,
                produtos: [],
            };
        }
        grupos[funil].codigos.push(codigo);
        grupos[funil].vendas += vendas;
        grupos[funil].produtos.push(item);
    }

    // Funis atribuídos sem venda recente (ex.: Cash Club / Vireon novos) ainda
    // precisam aparecer para o afiliado declarar o pixel. Cria um grupo com as
    // chaves que o webhook traz para o funil (código do produto, id do item
    // Paggins ou a própria chave do funil, usada no match por nome/plano) e
    // zero vendas.
    const pseudoCodigos = {
        cashclub: ['PPPBFSK0', 'CASHCLUB'],
        vireon: ['VIREON'],
    };
    for (const key of funisAf) {
        if (grupos[key]) continue;
        const meta = fr && fr.get(key);
        const cods = (pseudoCodigos[key] || [key]).slice();
        grupos[key] = {
            key,
            label: meta ? meta.label : 'Outros produtos',
            channel: meta ? meta.channel : 'outros',
            lang: meta ? meta.lang : null,
            codigos: cods.slice(),
            vendas: 0,
            produtos: cods.map((c) => ({ codigo: c, nome: meta ? meta.label : c, vendas: 0, upsell: false, funil: key })),
        };
    }

    const funis = Object.values(grupos).sort((a, b) => b.vendas - a.vendas);
    for (const f of funis) {
        f.produtos.sort((a, b) => b.vendas - a.vendas);
        f.codigos.sort();
    }
    produtos.sort((a, b) => b.vendas - a.vendas);
    return { produtos, funis };
}

module.exports = {
    garanteTabela,
    listar,
    salvar,
    salvarDoHost,
    catalogo,
    pixelDoProduto,
    declaradoSemPixel,
    normCodigo,
};
