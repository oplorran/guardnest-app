'use strict';

/**
 * Resolve "código de afiliado -> todos os fronts dele" sem lista congelada.
 *
 * O painel /afiliados existia com 1.319 códigos escritos à mão dentro do HTML.
 * Quem não estava naquele arquivo o painel não reconhecia — e os ausentes eram
 * justamente o 2º e o 3º maiores afiliados (405 e 288 vendas em 30 dias, US$
 * 39.607 de bruto): colavam o código e recebiam "não reconheci esse código".
 *
 * Aqui o mapa vem de duas fontes, e a primeira existe só por causa da segunda:
 *   - seed  (afiliados-seed.json): snapshot do que estava no HTML. Guarda a
 *            única informação que o banco NÃO tem — código que ainda não
 *            vendeu. Sem ele, um afiliado aprovado em alemão que nunca vendeu
 *            em alemão perderia esse link.
 *   - vendas: todo webhook aprovado traz commission[].affiliation_code com nome
 *            e e-mail do afiliado, então código novo entra sozinho na primeira
 *            venda. É por isso que não há endpoint da API da PerfectPay aqui:
 *            ela não lista afiliados, só devolve o afiliado dentro da venda —
 *            a mesma coisa que o webhook já entrega, pelo caminho mais lento.
 */

const pool = require('../database');
const seed = require('../data/afiliados-seed.json');

// Nome do produto na PerfectPay -> (funil, idioma). O nome do front já codifica
// os dois ("Gram Espía" é Instagram em espanhol), e isso é mais confiável que
// funnel_language, que chega poluído (de_DE, hi_IN, nl_NL, e "en,es" em quase
// todo produto). Produto fora desta lista é upsell ou crédito e não gera link:
// o painel só entrega front, porque upsell é vendido dentro do funil.
// Conferidos um a um no banco: os 11 nomes existem com correspondência exata.
const FRONT_POR_PRODUTO = {
    'Gram Detect': { f: 'i', l: 'en' },
    'Gram Espía': { f: 'i', l: 'es' },
    'Gram Espion': { f: 'i', l: 'fr' },
    'Gram Espião': { f: 'i', l: 'pt' },
    'Gram Spia': { f: 'i', l: 'it' },
    'Gram Späher': { f: 'i', l: 'de' },
    'ZapSpy.ai': { f: 'w', l: 'en' },
    'Detector de Infidelidad': { f: 'w', l: 'es' },
    "Détecteur d'infidélité": { f: 'w', l: 'fr' },
    'Rilevatore di infedeltà': { f: 'w', l: 'it' },
    'Untreue-Detektor': { f: 'w', l: 'de' },
};

// Ordem de exibição. Não é alfabética: é a ordem de faturamento, pro afiliado
// bater o olho no que vende primeiro (en é 94% do bruto de afiliado).
const ORDEM_IDIOMA = ['en', 'es', 'pt', 'fr', 'it', 'de'];

const TABELA = 'afiliado_codigos';

let _tabelaPronta = false;
let _semeado = false;
let _ultimaAtualizacao = 0;
const INTERVALO_MS = 5 * 60 * 1000;

async function garanteTabela() {
    if (_tabelaPronta) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS ${TABELA} (
        codigo   TEXT PRIMARY KEY,
        grupo    TEXT NOT NULL,
        nome     TEXT,
        email    TEXT,
        funil    TEXT,
        idioma   TEXT,
        front    BOOLEAN NOT NULL DEFAULT FALSE,
        origem   TEXT NOT NULL,
        visto_em TIMESTAMPTZ
    )`);
    // grupo é a identidade do afiliado e é lido em todo resolve (self-join).
    await pool.query(`CREATE INDEX IF NOT EXISTS ${TABELA}_grupo ON ${TABELA} (grupo)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS ${TABELA}_estado (
        id     INT PRIMARY KEY DEFAULT 1,
        marca  TIMESTAMPTZ,
        em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (id = 1)
    )`);
    _tabelaPronta = true;
}

/**
 * Importa o snapshot do HTML. Roda uma vez e nunca sobrescreve o que já existe:
 * o que vem de venda é mais fresco que o seed e tem nome/e-mail de verdade.
 */
async function semeia() {
    if (_semeado) return 0;
    const { rows } = await pool.query(`SELECT COUNT(*)::int n FROM ${TABELA} WHERE origem = 'seed'`);
    if (rows[0].n > 0) { _semeado = true; return 0; }

    // owners[i] lista os FRONTS do afiliado i; codeOwner cobre todos os códigos
    // dele (front e upsell), e é o que faz "cole qualquer código seu" funcionar.
    const frontDe = new Map();
    seed.owners.forEach((lista, i) => lista.forEach((e) => frontDe.set(e.c, { i, f: e.f, l: e.l })));

    const codigos = [], grupos = [], funis = [], idiomas = [], fronts = [];
    for (const [codigo, dono] of Object.entries(seed.codeOwner)) {
        const fr = frontDe.get(codigo);
        codigos.push(codigo);
        grupos.push(`s:${dono}`);
        funis.push(fr ? fr.f : null);
        idiomas.push(fr ? fr.l : null);
        fronts.push(Boolean(fr));
    }
    await pool.queryRetry(`
        INSERT INTO ${TABELA} (codigo, grupo, funil, idioma, front, origem)
        SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::bool[]),
                    (SELECT 'seed') AS o
        ON CONFLICT (codigo) DO NOTHING`, [codigos, grupos, funis, idiomas, fronts]);
    _semeado = true;
    console.log(`[afiliados] seed importado: ${codigos.length} códigos, ${seed.owners.length} grupos`);
    return codigos.length;
}

/**
 * Lê as vendas novas e aprende código -> afiliado/funil/idioma.
 *
 * A marca d'água é COALESCE(updated_at, created_at) e não o id: o postback faz
 * ON CONFLICT DO UPDATE com updated_at = NOW(), então uma venda antiga pode
 * ganhar commission depois — por id ela passaria batida. A releitura de 2h de
 * sobreposição é grátis porque o upsert é idempotente.
 */
async function aprende() {
    const { rows: est } = await pool.query(
        `SELECT marca FROM ${TABELA}_estado WHERE id = 1`);
    const marca = est[0]?.marca || null;

    const { rows } = await pool.queryRetry(`
        WITH novas AS (
            SELECT product, raw_data::jsonb rd,
                   COALESCE(updated_at, created_at) quando
              FROM transactions
             WHERE status = 'approved'
               AND ($1::timestamptz IS NULL
                    OR COALESCE(updated_at, created_at) > $1::timestamptz - interval '2 hours')
        )
        SELECT x->>'affiliation_code' codigo,
               MAX(x->>'name')  nome,
               MAX(x->>'email') email,
               MAX(novas.product) FILTER (WHERE novas.product = ANY($2)) produto,
               MAX(novas.quando) quando
          FROM novas, jsonb_array_elements(novas.rd->'commission') x
         WHERE x->>'affiliation_type_enum_key' = 'affiliate'
           AND COALESCE(x->>'affiliation_code', '') <> ''
         GROUP BY 1`, [marca, Object.keys(FRONT_POR_PRODUTO)]);

    if (!rows.length) return { novos: 0, vistos: 0 };

    const codigos = [], grupos = [], nomes = [], emails = [];
    const funis = [], idiomas = [], fronts = [];
    let maxQuando = marca;
    for (const r of rows) {
        const fr = r.produto ? FRONT_POR_PRODUTO[r.produto] : null;
        codigos.push(r.codigo);
        // Identidade: e-mail é o que não muda. Nome vem digitado e varia
        // ("F-IDC", "Grupo FJ"); o próprio código é o último recurso, e nesse
        // caso o afiliado vê só o link que já vendeu — melhor que nada.
        grupos.push(r.email ? `e:${r.email.toLowerCase()}`
            : (r.nome ? `n:${r.nome.trim().toLowerCase()}` : `c:${r.codigo}`));
        nomes.push(r.nome || null);
        emails.push(r.email ? r.email.toLowerCase() : null);
        funis.push(fr ? fr.f : null);
        idiomas.push(fr ? fr.l : null);
        fronts.push(Boolean(fr));
        if (!maxQuando || r.quando > maxQuando) maxQuando = r.quando;
    }

    // Em código que já existe só ENRIQUECE: nome/e-mail entram, e front só é
    // promovido (o seed pode não ter sabido que aquele código é front). Nunca
    // rebaixa front pra false, senão uma venda de upsell apagaria o link.
    const r = await pool.queryRetry(`
        INSERT INTO ${TABELA} (codigo, grupo, nome, email, funil, idioma, front, origem, visto_em)
        SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[],
                             $5::text[], $6::text[], $7::bool[]),
                    (SELECT 'venda'), (SELECT NOW())
        ON CONFLICT (codigo) DO UPDATE
           SET nome     = COALESCE(excluded.nome, ${TABELA}.nome),
               email    = COALESCE(excluded.email, ${TABELA}.email),
               funil    = COALESCE(${TABELA}.funil, excluded.funil),
               idioma   = COALESCE(${TABELA}.idioma, excluded.idioma),
               front    = ${TABELA}.front OR excluded.front,
               visto_em = NOW()
        RETURNING (xmax = 0) AS inserido`, [codigos, grupos, nomes, emails, funis, idiomas, fronts]);

    await pool.query(`
        INSERT INTO ${TABELA}_estado (id, marca, em) VALUES (1, $1, NOW())
        ON CONFLICT (id) DO UPDATE SET marca = $1, em = NOW()`, [maxQuando]);

    const novos = r.rows.filter((x) => x.inserido).length;
    const extra = await aprendeDoSrc();
    return { novos: novos + extra, vistos: rows.length };
}

/**
 * Segunda fonte: funnel_source, que às vezes É o código do afiliado.
 *
 * O `commission` só passou a chegar no webhook no fim de agosto — antes disso
 * nenhuma venda tem a chave, nem vazia. O que existia era o código vindo como
 * `metadata.src` da PerfectPay, gravado aqui em funnel_source, e isso cobre
 * abril a agosto (9.692 vendas, 43 códigos). As duas fontes são complementares
 * no tempo: sem esta, todo afiliado que só vendeu antes de agosto ficaria de
 * fora. Medido: acrescenta 1 código que o `commission` nunca viu.
 *
 * Aqui não há e-mail, então o grupo nasce como 'c:<codigo>' e o afiliado vê só
 * esse link. reconcilia() promove pra 'e:<email>' se o código reaparecer numa
 * venda com comissão de afiliado.
 */
async function aprendeDoSrc() {
    const { rows } = await pool.queryRetry(`
        SELECT funnel_source codigo,
               MAX(product) FILTER (WHERE product = ANY($1)) produto
          FROM transactions
         WHERE status = 'approved'
           AND funnel_source ~ '^PPA[0-9A-Z]{3,}$'
         GROUP BY 1`, [Object.keys(FRONT_POR_PRODUTO)]);
    if (!rows.length) return 0;

    const codigos = [], grupos = [], funis = [], idiomas = [], fronts = [];
    for (const r of rows) {
        const fr = r.produto ? FRONT_POR_PRODUTO[r.produto] : null;
        codigos.push(r.codigo);
        grupos.push(`c:${r.codigo}`);
        funis.push(fr ? fr.f : null);
        idiomas.push(fr ? fr.l : null);
        fronts.push(Boolean(fr));
    }
    const r = await pool.queryRetry(`
        INSERT INTO ${TABELA} (codigo, grupo, funil, idioma, front, origem, visto_em)
        SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::bool[]),
                    (SELECT 'src'), (SELECT NOW())
        ON CONFLICT (codigo) DO UPDATE
           SET funil  = COALESCE(${TABELA}.funil, excluded.funil),
               idioma = COALESCE(${TABELA}.idioma, excluded.idioma),
               front  = ${TABELA}.front OR excluded.front
        RETURNING (xmax = 0) AS inserido`, [codigos, grupos, funis, idiomas, fronts]);
    return r.rows.filter((x) => x.inserido).length;
}

/**
 * Liga grupo do seed ao e-mail real.
 *
 * O seed agrupa por posição no arquivo ("s:7") e é anônimo; a venda agrupa por
 * e-mail ("e:...@gmail.com"). São o mesmo afiliado, e sem isso ele apareceria
 * partido em dois — colar um código velho mostraria menos links que colar um
 * código novo. Se dois grupos do seed caem no mesmo e-mail, fundem: é um
 * afiliado que recebeu dois blocos de códigos, e juntar é o certo.
 *
 * Só funde grupo cujos códigos vendidos apontam para UM único e-mail. Com voto
 * de maioria, um grupo com dois e-mails arrastaria os códigos do minoritário
 * junto — e aí um afiliado veria os links do outro. Hoje os 14 grupos com venda
 * são unânimes, mas a trava é para quando não forem: no empate ninguém funde e
 * o código vendido fica no grupo do próprio e-mail, que é o pior caso aceitável
 * (o afiliado vê menos links, nunca os de outra pessoa).
 */
async function reconcilia() {
    const r = await pool.queryRetry(`
        WITH unanime AS (
            SELECT grupo, MIN(email) email
              FROM ${TABELA}
             WHERE grupo LIKE 's:%' AND email IS NOT NULL
             GROUP BY grupo
            HAVING COUNT(DISTINCT email) = 1
        )
        UPDATE ${TABELA} c
           SET grupo = 'e:' || unanime.email
          FROM unanime
         WHERE c.grupo = unanime.grupo
        RETURNING c.codigo`);

    // Sobras: código que nasceu em grupo provisório ('c:' do funnel_source, 'n:'
    // de nome) e depois apareceu numa venda com e-mail. O INSERT não atualiza
    // grupo no conflito, então sem isto ele ficaria isolado pra sempre. Também
    // é o caminho do grupo de seed NÃO unânime: cada código vendido vai pro
    // grupo do próprio e-mail, nunca pro de outra pessoa.
    const p = await pool.queryRetry(`
        UPDATE ${TABELA}
           SET grupo = 'e:' || email
         WHERE email IS NOT NULL AND grupo NOT LIKE 'e:%'
        RETURNING codigo`);
    return (r.rowCount || 0) + (p.rowCount || 0);
}

async function atualiza({ forcar = false } = {}) {
    if (!forcar && Date.now() - _ultimaAtualizacao < INTERVALO_MS) return null;
    _ultimaAtualizacao = Date.now();
    await garanteTabela();
    const semeados = await semeia();
    const { novos, vistos } = await aprende();
    const ligados = await reconcilia();
    if (semeados || novos || ligados) {
        console.log(`[afiliados] mapa: +${semeados} seed, +${novos} códigos novos `
            + `(${vistos} vistos), ${ligados} códigos religados a e-mail`);
    }
    return { semeados, novos, vistos, ligados };
}

/** Fallback em memória: o painel nunca fica pior do que era sem banco. */
function resolveDoSeed(codigo) {
    const dono = seed.codeOwner[codigo];
    if (dono === undefined || !seed.owners[dono]) return null;
    return seed.owners[dono].map((e) => ({ c: e.c, f: e.f, l: e.l }));
}

/**
 * Devolve os fronts do afiliado dono desse código, ou null se não reconhecer.
 * O slug do link não vem daqui: é FNV-1a do próprio código, calculado na
 * página. Conferido nos 68 slugs do snapshot, 68 iguais — os links que os
 * afiliados já colocaram em anúncio continuam idênticos.
 */
async function resolve(codigoBruto) {
    const codigo = String(codigoBruto || '').trim().toUpperCase();
    if (!/^PPA[0-9A-Z]{3,}$/.test(codigo)) return { ok: false, motivo: 'formato' };
    try {
        await atualiza();
        const { rows } = await pool.queryRetry(`
            SELECT irmao.codigo c, irmao.funil f, irmao.idioma l
              FROM ${TABELA} alvo
              JOIN ${TABELA} irmao ON irmao.grupo = alvo.grupo
             WHERE alvo.codigo = $1 AND irmao.front
               AND irmao.funil IS NOT NULL AND irmao.idioma IS NOT NULL
             ORDER BY irmao.funil,
                      COALESCE(ARRAY_POSITION($2::text[], irmao.idioma), 99)`,
        [codigo, ORDEM_IDIOMA]);
        if (rows.length) return { ok: true, fonte: 'banco', entradas: rows };
        // Reconhece o código mas não achou front dele: cai pro seed antes de
        // dizer "não reconheci", que é o erro que motivou este arquivo.
        const s = resolveDoSeed(codigo);
        if (s) return { ok: true, fonte: 'seed', entradas: s };
        return { ok: false, motivo: 'desconhecido' };
    } catch (e) {
        console.error('[afiliados] resolve caiu no seed:', e.message);
        const s = resolveDoSeed(codigo);
        return s ? { ok: true, fonte: 'seed-fallback', entradas: s }
            : { ok: false, motivo: 'indisponivel' };
    }
}

module.exports = { atualiza, resolve, garanteTabela, FRONT_POR_PRODUTO, ORDEM_IDIOMA };
