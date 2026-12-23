'use strict';

/**
 * Resolve "código de afiliado -> todos os fronts dele" sem lista congelada.
 *
 * O painel /afiliados existia com 1.319 códigos escritos à mão dentro do HTML.
 * Quem não estava naquele arquivo o painel não reconhecia — e os ausentes eram
 * justamente o 2º e o 3º maiores afiliados (405 e 288 vendas em 30 dias, US$
 * 39.607 de bruto): colavam o código e recebiam "não reconheci esse código".
 *
 * O mapa vem de três fontes, em ordem de autoridade:
 *   - seed  (afiliados-seed.json): a exportação de afiliados da PerfectPay.
 *            1.979 códigos, 40 afiliados, 250 fronts. É a ÚNICA fonte que
 *            conhece afiliado que nunca vendeu, porque todas as outras nascem
 *            de venda. Reimportado sempre que a versão do arquivo muda.
 *   - vendas: todo webhook aprovado traz commission[].affiliation_code com nome
 *            e e-mail, então afiliado aprovado depois da exportação entra
 *            sozinho na primeira venda, sem exportação nova. É também o que dá
 *            o e-mail real, que o seed não carrega.
 *   - funnel_source: o código que vinha como metadata.src. Cobre abril a
 *            agosto, quando o commission ainda não chegava no webhook.
 *
 * Não há chamada à API da PerfectPay aqui, e não é por preguiça: sondados 10
 * endpoints de afiliado, todos 404. O /v1/sales/get devolve affiliation_name e
 * affiliation_email, mas NÃO devolve affiliation_code — sabe dizer quem é o
 * afiliado, nunca qual código é dele. O webhook é estritamente mais rico.
 *
 * Conferido contra a exportação: nos 201 códigos em que banco e planilha se
 * sobrepunham, zero divergência de dono e zero de funil/idioma.
 */

const pool = require('../database');
const seed = require('../data/afiliados-seed.json');
const plataformaDoProduto = require('./plataforma-do-produto');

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
    // "Tindr", sem o e: é o nome cadastrado na PerfectPay. Os sete upsells dele
    // ("Tindr Detect - Fast Lane" etc.) ficam fora e não viram link.
    'Tindr Detect': { f: 't', l: 'en' },
};

// Ordem de exibição. Não é alfabética: é a ordem de faturamento, pro afiliado
// bater o olho no que vende primeiro (en é 94% do bruto de afiliado).
const ORDEM_IDIOMA = ['en', 'es', 'pt', 'fr', 'it', 'de'];

const TABELA = 'afiliado_codigos';

// Formato de código por plataforma:
//   PerfectPay: PPA + 3+ alfanuméricos  (ex: PPAB7FVD, PPA25KTV)
//   Paggins:    3+ letras no início, depois alfanumérico com pelo menos 1 dígito
//               (ex: VINICI8087, GUSTAV6BA2, MARK4521)
// O padrão combinado é usado em validação, extração de colagem e queries.
const RE_CODIGO_PP = /PPA[0-9A-Z]{3,}/gi;
const RE_CODIGO_PG = /[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}/gi;
const RE_CODIGO_AMBOS = /(?:PPA[0-9A-Z]{3,}|[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,})/gi;
function codigoValido(c) {
    return /^PPA[0-9A-Z]{3,}$/.test(c) || /^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/.test(c);
}

// Afiliação encerrada na PerfectPay e na Cúpula em 23/09/2026. O seed e as
// vendas antigas continuam no banco (o histórico de comissão é real), mas o
// painel não devolve link nem placar: os três copiaram o funil pra virar
// produtor. Conferir aqui, e não só apagar a linha, porque o seed em memória
// ainda serviria o link no fallback.
const REMOVIDOS = new Set([
    'gjsnnegociosdigitais@gmail.com',
    'victorrweyn@gmail.com',
    'ssnegociosdigitaisllc@gmail.com',
]);

function afiliacaoRemovida(email) {
    return REMOVIDOS.has(String(email || '').trim().toLowerCase());
}

let _tabelaPronta = false;
let _semeado = false;
let _ultimaAtualizacao = 0;
const INTERVALO_MS = 5 * 60 * 1000;

// Uma criação por vez: duas chamadas juntas (Promise.all numa rota) rodavam o
// mesmo CREATE TABLE IF NOT EXISTS em paralelo, e o Postgres recusa a segunda
// com "duplicate key ... pg_type_typname_nsp_index".
let _criando = null;
function garanteTabela() {
    if (_tabelaPronta) return Promise.resolve();
    if (!_criando) _criando = criaTabelas().finally(() => { _criando = null; });
    return _criando;
}
async function criaTabelas() {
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
    // Versão do seed aplicada. Sem isto, trocar o arquivo não teria efeito em
    // banco já semeado, e foi exatamente o que aconteceu quando a exportação da
    // PerfectPay chegou com 660 códigos a mais.
    await pool.query(`ALTER TABLE ${TABELA}_estado ADD COLUMN IF NOT EXISTS seed_versao TEXT`);
    // Caminho novo do link do Instagram, quando o Meta bloqueia o antigo. O
    // slug é FNV-1a de código + sal; trocar o sal gera outra URL pro mesmo
    // código, e qualquer slug abre o funil, então não precisa de deploy.
    await pool.query(`ALTER TABLE ${TABELA} ADD COLUMN IF NOT EXISTS sal TEXT`);
    await pool.query(`ALTER TABLE ${TABELA} ADD COLUMN IF NOT EXISTS sal_em TIMESTAMPTZ`);
    // Último acesso ao painel e quantas vezes: sem isto não havia como saber se
    // o afiliado que nunca vendeu sequer abriu o link que recebeu.
    await pool.query(`ALTER TABLE ${TABELA} ADD COLUMN IF NOT EXISTS painel_em TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE ${TABELA} ADD COLUMN IF NOT EXISTS painel_n INT NOT NULL DEFAULT 0`);
    // Anotações da admin por afiliado ("chamei no WhatsApp, a conta caiu").
    await pool.query(`CREATE TABLE IF NOT EXISTS ${TABELA}_notas (
        id        SERIAL PRIMARY KEY,
        grupo     TEXT NOT NULL,
        texto     TEXT NOT NULL,
        criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS ${TABELA}_notas_grupo ON ${TABELA}_notas (grupo)`);
    // 'contato' = você mandou mensagem/convite; 'nota' = anotação livre. Na mesma
    // tabela porque aparecem juntos, em ordem, no detalhe do afiliado.
    await pool.query(`ALTER TABLE ${TABELA}_notas ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'nota'`);
    await pool.query(`CREATE TABLE IF NOT EXISTS afiliado_tentativas (
        codigo   TEXT PRIMARY KEY,
        email    TEXT,
        n        INT NOT NULL DEFAULT 1,
        primeira TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ultima   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // Plataforma de origem do código: 'perfectpay' (default/legado) ou 'paggins'.
    // Separação pedida pra que cada plataforma tenha seu painel admin próprio.
    await pool.query(`ALTER TABLE ${TABELA} ADD COLUMN IF NOT EXISTS plataforma TEXT NOT NULL DEFAULT 'perfectpay'`);
    await pool.query(`CREATE INDEX IF NOT EXISTS ${TABELA}_plataforma ON ${TABELA} (plataforma)`);
    // Configuração do programa (metas do mês, relatório semanal), chave → JSON.
    await pool.query(`CREATE TABLE IF NOT EXISTS afiliado_config (
        chave  TEXT PRIMARY KEY,
        valor  JSONB NOT NULL,
        em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // Produtos Paggins: catálogo gerenciado pelo admin.
    await pool.query(`CREATE TABLE IF NOT EXISTS paggins_produtos (
        id             SERIAL PRIMARY KEY,
        nome           TEXT NOT NULL,
        checkout_uuid  TEXT,
        funil          TEXT,
        ativo          BOOLEAN NOT NULL DEFAULT TRUE,
        criado_em      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await pool.query(`ALTER TABLE paggins_produtos ADD COLUMN IF NOT EXISTS funil TEXT`);
    // O UUID do checkout deixou de ser obrigatório: o link do afiliado sai da URL
    // do funil. A identidade do produto passa a ser o NOME — o upsert em lote usa
    // ON CONFLICT (nome), então o índice único precisa ser exatamente em "nome".
    await pool.query(`ALTER TABLE paggins_produtos ALTER COLUMN checkout_uuid DROP NOT NULL`).catch(() => {});
    await pool.query(`ALTER TABLE paggins_produtos
                      DROP CONSTRAINT IF EXISTS paggins_produtos_checkout_uuid_key`).catch(() => {});
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS paggins_produtos_nome
                      ON paggins_produtos (nome)`);
    // Associação afiliado ↔ produtos Paggins (muitos-para-muitos).
    await pool.query(`CREATE TABLE IF NOT EXISTS paggins_afiliado_produtos (
        codigo      TEXT NOT NULL,
        produto_id  INTEGER NOT NULL REFERENCES paggins_produtos(id) ON DELETE CASCADE,
        criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (codigo, produto_id)
    )`);
    // Código do afiliado NAQUELE produto, na PerfectPay.
    //
    // A Paggins usa um código para todos os produtos; a PerfectPay emite um
    // código por produto e o checkout dela só credita o daquele produto. Sem
    // esta tabela o painel montava todo link com o código único e o produto
    // PerfectPay saía com ?aff= (que a PerfectPay nem lê).
    //
    // A chave é (grupo, produto), não o código: o afiliado tem dezenas de
    // códigos PerfectPay e o mesmo par código-produto vale para todos eles.
    await pool.query(`CREATE TABLE IF NOT EXISTS paggins_produto_codigo (
        grupo      TEXT NOT NULL,
        produto_id INTEGER NOT NULL REFERENCES paggins_produtos(id) ON DELETE CASCADE,
        codigo     TEXT NOT NULL,
        em         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (grupo, produto_id)
    )`);
    _tabelaPronta = true;
}

/**
 * Importa o seed, que hoje é a exportação de afiliados da PerfectPay.
 *
 * Roda de novo sempre que o arquivo muda (compara seed.versao com a versão
 * gravada), porque é assim que uma exportação nova entra: 1.979 códigos, 40
 * afiliados, 250 fronts, incluindo afiliado que nunca vendeu — o único caso que
 * nenhuma fonte automática alcança.
 *
 * No reimport o seed MANDA no agrupamento, inclusive sobre 'e:<email>' já
 * gravado. Parece contraintuitivo preferir o seed ao e-mail vindo da venda, mas
 * o contrário partia o afiliado em dois: os códigos que já venderam ficariam em
 * 'e:x@mail' e os códigos novos em 's:<i>', e colar um código velho mostraria
 * menos links que colar um novo. Como reconcilia() roda depois e promove o grupo
 * inteiro de volta pra 'e:<email>', o resultado converge com todos juntos.
 *
 * Funil, idioma e front nunca são rebaixados: só entram quando faltavam.
 */
async function semeia() {
    if (_semeado) return 0;
    const { rows } = await pool.query(
        `SELECT seed_versao FROM ${TABELA}_estado WHERE id = 1`);
    if (rows[0]?.seed_versao && rows[0].seed_versao === seed.versao) {
        _semeado = true; return 0;
    }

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
    const r = await pool.queryRetry(`
        INSERT INTO ${TABELA} (codigo, grupo, funil, idioma, front, origem)
        SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::bool[]),
                    (SELECT 'seed') AS o
        ON CONFLICT (codigo) DO UPDATE
           SET grupo  = excluded.grupo,
               funil  = COALESCE(${TABELA}.funil, excluded.funil),
               idioma = COALESCE(${TABELA}.idioma, excluded.idioma),
               front  = ${TABELA}.front OR excluded.front
        RETURNING (xmax = 0) AS inserido`, [codigos, grupos, funis, idiomas, fronts]);

    await pool.query(`
        INSERT INTO ${TABELA}_estado (id, seed_versao, em) VALUES (1, $1, NOW())
        ON CONFLICT (id) DO UPDATE SET seed_versao = $1, em = NOW()`, [seed.versao]);

    _semeado = true;
    const novos = r.rows.filter((x) => x.inserido).length;
    console.log(`[afiliados] seed ${seed.versao} aplicado: ${codigos.length} códigos `
        + `(${novos} novos), ${seed.owners.length} afiliados`);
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
        ),
        codigos_raw AS (
            -- Fonte 1: commission[] (PerfectPay e Paggins com deploy novo)
            SELECT x->>'affiliation_code' codigo,
                   x->>'name'  nome,
                   x->>'email' email,
                   novas.product, novas.quando,
                   novas.rd ? '_paggins' AS is_paggins
              FROM novas, jsonb_array_elements(novas.rd->'commission') x
             WHERE x->>'affiliation_type_enum_key' = 'affiliate'
               AND COALESCE(x->>'affiliation_code', '') <> ''
            UNION ALL
            -- Fonte 2: _paggins.data.affiliateCode (Paggins pré-deploy, sem commission)
            SELECT novas.rd->'_paggins'->'data'->>'affiliateCode' codigo,
                   NULL nome,
                   NULL email,
                   novas.product, novas.quando,
                   TRUE AS is_paggins
              FROM novas
             WHERE novas.rd ? '_paggins'
               AND COALESCE(novas.rd->'_paggins'->'data'->>'affiliateCode', '') <> ''
               AND NOT (novas.rd ? 'commission'
                        AND jsonb_array_length(novas.rd->'commission') > 0)
        )
        SELECT codigo,
               MAX(nome)  nome,
               MAX(email) email,
               MAX(product) FILTER (WHERE product = ANY($2)) produto,
               MAX(quando) quando,
               bool_or(is_paggins) AS is_paggins
          FROM codigos_raw
         GROUP BY 1`, [marca, Object.keys(FRONT_POR_PRODUTO)]);

    if (!rows.length) return { novos: 0, vistos: 0 };

    const codigos = [], grupos = [], nomes = [], emails = [];
    const funis = [], idiomas = [], fronts = [], plataformas = [];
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
        plataformas.push(r.is_paggins ? 'paggins' : 'perfectpay');
        if (!maxQuando || r.quando > maxQuando) maxQuando = r.quando;
    }

    // Em código que já existe só ENRIQUECE: nome/e-mail entram, e front só é
    // promovido (o seed pode não ter sabido que aquele código é front). Nunca
    // rebaixa front pra false, senão uma venda de upsell apagaria o link.
    const r = await pool.queryRetry(`
        INSERT INTO ${TABELA} (codigo, grupo, nome, email, funil, idioma, front, plataforma, origem, visto_em)
        SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[],
                             $5::text[], $6::text[], $7::bool[], $8::text[]),
                    (SELECT 'venda'), (SELECT NOW())
        ON CONFLICT (codigo) DO UPDATE
           SET nome     = COALESCE(excluded.nome, ${TABELA}.nome),
               email    = COALESCE(excluded.email, ${TABELA}.email),
               funil    = COALESCE(${TABELA}.funil, excluded.funil),
               idioma   = COALESCE(${TABELA}.idioma, excluded.idioma),
               front    = ${TABELA}.front OR excluded.front,
               plataforma = excluded.plataforma,
               visto_em = NOW()
        RETURNING (xmax = 0) AS inserido`, [codigos, grupos, nomes, emails, funis, idiomas, fronts, plataformas]);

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
/**
 * Confere se o e-mail é do dono do código.
 *
 * Confere por GRUPO, não pela linha do código: o e-mail chega por venda e por
 * planilha, então ele existe em algumas linhas do afiliado e não em todas.
 * Conferir só a linha do código colado reprovaria o dono legítimo sempre que ele
 * colasse justamente um código sem e-mail gravado.
 *
 * Devolve 'sem_registro' quando o grupo inteiro não tem e-mail nenhum. É 1 grupo
 * de 41 (o PPA25KTV, que vendeu 6 vezes em agosto e não está na exportação de
 * ativos): sem e-mail no banco não há o que conferir, e barrar seria trancar um
 * afiliado real do lado de fora por falta de dado nosso, não por suspeita.
 */
async function confereDono(codigo, email) {
    const { rows } = await pool.queryRetry(`
        SELECT MAX(nome) nome,
               BOOL_OR(LOWER(email) = $2) confere,
               BOOL_OR(email IS NOT NULL) tem_email,
               MAX(LOWER(email)) FILTER (WHERE email IS NOT NULL) email_dono
          FROM ${TABELA}
         WHERE grupo = (SELECT grupo FROM ${TABELA} WHERE codigo = $1)`,
    [codigo, email]);
    const r = rows[0];
    if (!r || (!r.confere && !r.tem_email && r.nome === null)) return { estado: 'desconhecido' };
    if (r.confere) return { estado: 'ok', nome: r.nome };
    if (!r.tem_email) return { estado: 'sem_registro', nome: r.nome };
    return { estado: 'nao_confere', nome: r.nome, emailDono: r.email_dono || null };
}

// Paggins não usa a malha de irmãos do mapa: o afiliado recebe um código por
// conta e o admin amarra os produtos a ele. Um código Paggins nasce com
// front=TRUE e sem idioma/funil, então a busca por irmão devolvia zero linhas e
// o painel caía no modo manual, montando link do funil antigo (/vw/?ref=) —
// que nem leva o ?aff= que o checkout Paggins espera.
//
// Aqui cada produto atribuído vira uma entrada, com o próprio funil do produto
// e o idioma lido do fim da URL. É o único lugar onde o painel Paggins acha os
// links certos.
const LANG_URL = /(?:^|\/)([a-z]{2}(?:-iso)?)\/?$/;
// Nossos funis moram em /aff/... . Qualquer outro host é funil de fora: não tem
// rede nem idioma no caminho, e o link precisa manter o domínio dele (trocar
// por tryfidelo.pro levava a um 404).
//
// `/csc` e `/dfc` são a exceção: são funis NOSSOS, mas servidos em domínio
// próprio, fora do padrão /aff. Também precisam de "externo" (o link sai com o
// host do produto) e o `externo` avisa o painel a não reescrever para a base.
const HOSTS_FUNIL = /(^|\.)(cashclub\.lat|vireonprotocol\.pro)$/i;
// Canal do catálogo (canalDaUrl) -> chave que o painel usa. Rede social vira a
// letra histórica; funil próprio mantém o nome, que é como o funil já é gravado
// em `afiliado_codigos`. Desconhecido cai em 'i' só como último recurso.
const CANAL_DO_PAINEL = {
    instagram: 'i', whatsapp: 'w', tinder: 't', snapchat: 's',
    cashclub: 'cashclub', vireon: 'vireon', lovetrack: 'lovetrack',
};
function canalDoPainel(alvo) {
    return (alvo && CANAL_DO_PAINEL[alvo.canal]) || 'i';
}
function ehExterno(url) {
    try {
        const u = new URL(url);
        if (HOSTS_FUNIL.test(u.hostname)) return true;
        return !/(^|\.)tryfidelo\.(com|pro)$/i.test(u.hostname);
    } catch { return false; }
}
async function entradasDeProdutos(codigo) {
    const { rows } = await pool.queryRetry(`
        SELECT p.funil url, p.nome, p.checkout_uuid "checkoutUuid", p.id
          FROM paggins_afiliado_produtos ap
          JOIN paggins_produtos p ON p.id = ap.produto_id
         WHERE ap.codigo = $1 AND p.ativo AND p.funil IS NOT NULL
         ORDER BY p.funil`, [codigo]);
    // Código do afiliado NAQUELE produto, quando o checkout é PerfectPay. Lá o
    // código é por produto: mandar o código único no ?aff= não credita, e o
    // painel precisa saber disso para montar o link certo.
    const grupos = await pool.queryRetry(
        `SELECT DISTINCT grupo FROM ${TABELA} WHERE codigo = $1`, [codigo]);
    const grupo = grupos.rows[0] ? grupos.rows[0].grupo : null;
    const porProduto = {};
    if (grupo) {
        const { rows: pc } = await pool.queryRetry(
            `SELECT produto_id, codigo FROM paggins_produto_codigo WHERE grupo = $1`, [grupo]);
        for (const r of pc) porProduto[r.produto_id] = r.codigo;
    }
    return rows.map((r) => {
        const url = String(r.url || '');
        const externo = ehExterno(url);
        const m = LANG_URL.exec(url.replace(/\/+$/, ''));
        // O canal sai do MESMO helper que a plataforma usa. A regex local daqui
        // só conhecia tinder/snap/whatsapp, então todo funil que não fosse dessas
        // redes caía em 'i': o /csc (Cash Club) aparecia escrito "Instagram" no
        // card e ainda herdava a estatística do insta-inglês.
        const canal = canalDoPainel(plataformaDoProduto.canalDaUrl(url));
        // A plataforma sai do MESMO helper que o resto do painel usa, nunca de
        // palpite aqui: canal do funil + checkout_uuid.
        const plataforma = plataformaDoProduto.plataforma({ funil: url, checkout_uuid: r.checkoutUuid });
        return {
            c: codigo,
            f: externo ? null : canal,
            l: externo ? null : (m ? m[1] : 'en'),
            sal: null,
            salEm: null,
            url,
            externo,
            dominio: externo ? new URL(url).hostname.replace(/^www\./, '') : null,
            nome: r.nome || null,
            plataforma,
            codigoProduto: plataforma === 'perfectpay' ? (porProduto[r.id] || null) : null,
        };
    });
}

async function resolve(codigoBruto, emailBruto, { plataforma } = {}) {
    const codigo = String(codigoBruto || '').trim().toUpperCase();
    if (!codigoValido(codigo)) return { ok: false, motivo: 'formato' };
    // E-mail é opcional: o link pessoal traz o código, e o dono do código é
    // quem define o que aparece. Sem e-mail, o par é completado pelo próprio
    // cadastro — é o que faz "abrir o link do fulano" mostrar o fulano.
    const email = String(emailBruto || '').trim().toLowerCase();
    const temMail = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(email);
    if (email && !temMail) return { ok: false, motivo: 'email_invalido' };
    if (temMail && afiliacaoRemovida(email)) return { ok: false, motivo: 'removido' };
    const platOk = (plataforma === 'perfectpay' || plataforma === 'paggins') ? plataforma : null;
    try {
        await atualiza();
        // O par é conferido ANTES de montar a lista. A lista é o que revela em
        // quais mercados o afiliado atua, e o código sozinho não serve de senha:
        // ele viaja no ?ref= de todo anúncio que ele publica.
        const dono = temMail
            ? await confereDono(codigo, email)
            : await confereDono(codigo, null);
        // E-mail que não é do dono do código: em vez de recusar, segue com o
        // e-mail que o próprio código aponta e avisa a página. O link pessoal
        // (?k=…&code=…&email=…) precisa abrir o dono do CÓDIGO — se o e-mail
        // digitado/salvo for de outra pessoa, recusar fazia o painel parecer
        // "cair no perfil anterior" e deixava a tela vazia.
        if (dono.estado === 'nao_confere' && !dono.emailDono) return { ok: false, motivo: 'nao_confere' };
        const trocouEmail = dono.estado === 'nao_confere' ? dono.emailDono : null;
        // Paggins: os produtos atribuídos são a fonte. Só cai na malha de
        // irmãos quando o código não tem produto nenhum (afiliado legado que
        // ainda aponta pros funis antigos).
        if (platOk === 'paggins') {
            const meus = await entradasDeProdutos(codigo);
            if (meus.length) {
                return { ok: true, fonte: 'produtos', nome: dono.nome || null,
                         emailDono: trocouEmail, entradas: meus };
            }
        }
        const platWhere = platOk ? `AND irmao.plataforma = $3` : '';
        const params = platOk
            ? [codigo, ORDEM_IDIOMA, platOk]
            : [codigo, ORDEM_IDIOMA];
        const { rows } = await pool.queryRetry(`
            SELECT irmao.codigo c, irmao.funil f, irmao.idioma l,
                   irmao.sal, irmao.sal_em "salEm"
              FROM ${TABELA} alvo
              JOIN ${TABELA} irmao ON irmao.grupo = alvo.grupo
             WHERE alvo.codigo = $1 AND irmao.front
               AND irmao.funil IS NOT NULL AND irmao.idioma IS NOT NULL
               ${platWhere}
             ORDER BY irmao.funil,
                      COALESCE(ARRAY_POSITION($2::text[], irmao.idioma), 99)`,
        params);
        if (rows.length) {
            return { ok: true, fonte: 'banco', nome: dono.nome || null,
                     emailDono: trocouEmail, entradas: rows };
        }
        // Reconhece o código mas não achou front dele: cai pro seed antes de
        // dizer "não reconheci", que é o erro que motivou este arquivo.
        const s = resolveDoSeed(codigo);
        if (s) return { ok: true, fonte: 'seed', nome: dono.nome || null,
                        emailDono: trocouEmail, entradas: s };
        return { ok: false, motivo: 'desconhecido' };
    } catch (e) {
        // Banco fora do ar. O seed não guarda e-mail — de propósito, porque vai
        // pro git — então aqui não há como conferir o par. Devolve indisponível
        // em vez de servir a lista sem conferência: o fallback existia pra não
        // deixar o afiliado sem link, e não pra virar a porta que dispensa o
        // e-mail justamente quando ninguém está olhando.
        console.error('[afiliados] resolve falhou:', e.message);
        return { ok: false, motivo: 'indisponivel' };
    }
}

// ─────────────────────────── importação manual ───────────────────────────
//
// O único caso que nenhuma fonte automática cobre: afiliado aprovado que ainda
// não vendeu nada. O webhook só fala em venda, o funnel_source só existe em
// venda, e a API da PerfectPay não devolve affiliation_code (sondados 10
// endpoints de afiliado, todos 404). Então esse caso só entra pela mão.

// Prefixos de URL dos funis, iguais aos da página. Se a colagem tiver os LINKS
// em vez de códigos soltos, o caminho já diz funil e idioma — é a colagem mais
// rica possível, então vale reconhecê-la.
const PREFIXO = [
    ['/vw-es', 'i', 'es'], ['/vw-pt', 'i', 'pt'], ['/vw-fr', 'i', 'fr'],
    ['/vw-it', 'i', 'it'], ['/vw-de', 'i', 'de'], ['/vw', 'i', 'en'],
    ['/ingles', 'w', 'en'], ['/espanhol', 'w', 'es'], ['/portugues', 'w', 'pt'],
    ['/frances', 'w', 'fr'], ['/italiano', 'w', 'it'], ['/alemao', 'w', 'de'],
    ['/tinder-en', 't', 'en'],
];

const LABEL_IDIOMA = {
    ingles: 'en', english: 'en', espanhol: 'es', spanish: 'es', portugues: 'pt',
    frances: 'fr', french: 'fr', italiano: 'it', italian: 'it', alemao: 'de', german: 'de',
};

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PRODUTO_NORM = new Map(
    Object.entries(FRONT_POR_PRODUTO).map(([nome, v]) => [semAcento(nome), v]),
);

// Marcadores de upsell/crédito, tirados dos nomes reais do catálogo. Existem
// porque 34 dos 69 produtos que NÃO são front carregam o nome de um front
// dentro ('Gram Detect — Message Vault', 'Créditos: Gram Espía', 'EXC - Gram
// Detect'). Numa linha com qualquer um destes, não se promove nada a front: o
// código é de upsell, e um link de front com código de upsell provavelmente não
// paga o afiliado — pior que não ter link.
const MARCA_UPSELL = /credit|credito|credits?\b|cofre|boveda|coffre|cassaforte|vault|tracker|rastreador|\bvip\b|invisib|manto|radar|multiperfil|multi-?profile|multi-?device|multi-?appareils|behavior|comportam|comportemental|salle|live room|instant access|fantome|fantasma|\bexc\b|console boost|recuperacion|vision total|dossier|historico de conversas/;

/**
 * Acha o nome do produto na linha e devolve (funil, idioma).
 *
 * Exige correspondência EXATA do nome, não pedaço: 'Gram Detect' é pedaço de
 * 'Gram Detect credits', e por isso a versão por pedaço marcava código de
 * crédito como front. Divide só em separador de coluna forte (tab, |, ;, vírgula
 * ou 2+ espaços) e nunca em '-', '—' ou ':', que é justamente o que os upsells
 * usam entre o nome do front e o sufixo. Assim uma tabela colada continua
 * funcionando e 'Gram Detect — Message Vault' não vira front.
 */
function nomeFront(linha) {
    const limpo = String(linha)
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(RE_CODIGO_AMBOS, ' ')
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, ' ');
    for (const pedaco of limpo.split(/\t|\||;|,|\s{2,}/)) {
        const chave = semAcento(pedaco).replace(/^[\s\-–—:.]+|[\s\-–—:.]+$/g, '').trim();
        if (chave && PRODUTO_NORM.has(chave)) return PRODUTO_NORM.get(chave);
    }
    return null;
}

/**
 * Lê uma colagem livre e tira dela código + funil + idioma.
 *
 * Tolerante de propósito: não sei em que formato a PerfectPay entrega, então
 * tenta na ordem mais confiável primeiro (URL do funil > nome do produto >
 * palavras "WhatsApp/Instagram" + idioma) e, se nada casar, ainda guarda o
 * código. Guardar código sem funil já vale: é ele que faz "cole QUALQUER código
 * seu" reconhecer o afiliado, mesmo que aquele código não gere link.
 */
function parseColagem(texto) {
    const linhas = String(texto || '').split(/\r?\n/);
    const achados = new Map();
    for (const linha of linhas) {
        // Extrai códigos pelo regex E por parâmetro ?aff= de URLs Paggins
        const codigos = linha.match(RE_CODIGO_AMBOS) || [];
        const affMatch = linha.match(/[?&]aff=([A-Z0-9]{4,})/gi);
        if (affMatch) {
            for (const m of affMatch) {
                const val = m.replace(/^[?&]aff=/i, '').toUpperCase();
                if (val && !codigos.includes(val)) codigos.push(val);
            }
        }
        if (!codigos.length) continue;
        const norm = semAcento(linha);

        let par = null;
        // 1) URL do funil: o caminho já É o funil e o idioma, não tem como errar.
        for (const [pre, f, l] of PREFIXO) {
            if (norm.includes(pre)) { par = { f, l }; break; }
        }
        // 2) e 3) só valem se a linha não for de upsell/crédito.
        const upsell = MARCA_UPSELL.test(norm);
        if (!par && !upsell) par = nomeFront(linha);
        if (!par && !upsell) {
            const funil = /whatsapp|whats|zap/.test(norm) ? 'w'
                : (/instagram|insta|gram/.test(norm) ? 'i' : null);
            const idioma = Object.entries(LABEL_IDIOMA)
                .find(([k]) => new RegExp(`\\b${k}\\b`).test(norm))?.[1] || null;
            if (funil && idioma) par = { f: funil, l: idioma };
        }
        // E-mail na própria linha manda mais que o do formulário: permite colar
        // uma tabela com vários afiliados de uma vez.
        const email = (linha.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0] || null;

        for (const c of codigos) {
            const codigo = c.toUpperCase();
            const ja = achados.get(codigo);
            // Primeira ocorrência com funil ganha; sem funil não sobrescreve.
            if (ja && (ja.f || !par)) { if (email && !ja.email) ja.email = email.toLowerCase(); continue; }
            achados.set(codigo, {
                codigo, f: par?.f || null, l: par?.l || null,
                email: (email || ja?.email || '').toLowerCase() || null,
            });
        }
    }
    return [...achados.values()];
}

/**
 * Importa a colagem. Com aplicar=false só mostra o que entendeu (é o padrão:
 * gravar mapa de afiliado às cegas é como se erra bonito aqui).
 *
 * Nunca move código que já pertence a OUTRO e-mail. Se movesse, um afiliado
 * passaria a ver os links de outro — o mesmo risco que a trava do reconcilia()
 * evita. Esses casos saem na resposta como conflito, pra decisão humana.
 */
async function importa({ email, nome, texto, aplicar = false, plataforma = 'perfectpay' }) {
    const dono = String(email || '').trim().toLowerCase();
    if (dono && !/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(dono)) {
        return { ok: false, motivo: 'email_invalido' };
    }
    const itens = parseColagem(texto);
    if (!itens.length) return { ok: false, motivo: 'nada_encontrado' };

    const semDono = itens.filter((i) => !i.email && !dono);
    if (semDono.length) {
        return {
            ok: false, motivo: 'sem_dono',
            detalhe: `${semDono.length} códigos sem e-mail na linha e sem e-mail no formulário`,
        };
    }
    return aplicaItens(itens, { dono, nome, aplicar, plataforma });
}

/**
 * Grava (ou só simula) uma lista de {codigo, f, l, email, nome}.
 *
 * Separado de quem produz a lista porque hoje há dois produtores — colagem de
 * texto e arquivo da PerfectPay — e a parte perigosa é esta, não a leitura.
 */
async function aplicaItens(itens, { dono = '', nome = '', aplicar = false, plataforma = 'perfectpay' } = {}) {
    await garanteTabela();
    const codigos = itens.map((i) => i.codigo);
    const { rows: existentes } = await pool.query(
        `SELECT codigo, grupo, email, funil, idioma, front FROM ${TABELA} WHERE codigo = ANY($1)`,
        [codigos],
    );
    const mapaExistente = new Map(existentes.map((r) => [r.codigo, r]));

    const conflitos = [], novos = [], enriquece = [], iguais = [];
    for (const it of itens) {
        const alvo = it.email || dono;
        const ja = mapaExistente.get(it.codigo);
        if (!ja) { novos.push({ ...it, grupo: `e:${alvo}` }); continue; }
        if (ja.email && ja.email !== alvo) {
            conflitos.push({ codigo: it.codigo, atual: ja.email, colado: alvo });
            continue;
        }
        const ganhaFunil = it.f && !ja.funil;
        const ganhaGrupo = ja.grupo !== `e:${alvo}`;
        if (ganhaFunil || ganhaGrupo) enriquece.push({ ...it, grupo: `e:${alvo}` });
        else iguais.push(it.codigo);
    }

    const resumo = {
        ok: true, aplicado: false,
        lidos: itens.length,
        novos: novos.length,
        enriquecidos: enriquece.length,
        inalterados: iguais.length,
        conflitos,
        comFunil: itens.filter((i) => i.f).length,
        semFunil: itens.filter((i) => !i.f).length,
        amostra: itens.slice(0, 40),
    };
    if (!aplicar) return resumo;

    const grava = [...novos, ...enriquece];
    if (grava.length) {
        const _plat = (plataforma === 'paggins') ? 'paggins' : 'perfectpay';
        await pool.queryRetry(`
            INSERT INTO ${TABELA} (codigo, grupo, nome, email, funil, idioma, front, plataforma, origem, visto_em)
            SELECT * FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[],
                                 $5::text[], $6::text[], $7::bool[]),
                        (SELECT $8::text), (SELECT 'painel'), (SELECT NOW())
            ON CONFLICT (codigo) DO UPDATE
               SET grupo  = excluded.grupo,
                   nome   = COALESCE(excluded.nome, ${TABELA}.nome),
                   email  = COALESCE(excluded.email, ${TABELA}.email),
                   funil  = COALESCE(${TABELA}.funil, excluded.funil),
                   idioma = COALESCE(${TABELA}.idioma, excluded.idioma),
                   front  = ${TABELA}.front OR excluded.front,
                   plataforma = excluded.plataforma,
                   visto_em = NOW()`,
        [
            grava.map((g) => g.codigo),
            grava.map((g) => g.grupo),
            // Nome por item primeiro: no arquivo da PerfectPay cada linha traz o
            // nome do seu afiliado, e são 40 afiliados diferentes no mesmo envio.
            grava.map((g) => g.nome || (nome ? String(nome).trim() : null)),
            grava.map((g) => g.email || dono),
            grava.map((g) => g.f),
            grava.map((g) => g.l),
            grava.map((g) => Boolean(g.f)),
            _plat,
        ]);
    }
    resumo.aplicado = true;
    resumo.gravados = grava.length;
    console.log(`[afiliados] importação manual: ${grava.length} códigos gravados `
        + `(${novos.length} novos, ${enriquece.length} enriquecidos, ${conflitos.length} conflitos)`);
    return resumo;
}

// ───────────────────── importação do arquivo da PerfectPay ─────────────────
//
// Caminho preferido sobre a colagem: o relatório baixado traz e-mail e nome do
// produto na mesma linha do código, então não há adivinhação nenhuma — nem de
// dono, nem de funil, nem de idioma.

// Colunas procuradas pelo cabeçalho, não por posição: se a PerfectPay
// acrescentar uma coluna no meio, posição fixa quebraria calada.
const COLUNAS = {
    codigo: [/^codigo\s*(do\s*)?afiliado$/, /^codigo$/, /codigo.*afiliad/],
    email: [/^e-?mail\s*(do\s*)?afiliado$/, /^e-?mail$/, /e-?mail.*afiliad/],
    nome: [/^nome\s*(do\s*)?afiliado$/, /^nome$/, /nome.*afiliad/],
    produto: [/^produto$/, /produto/],
    status: [/^status$/, /situacao/],
    tipo: [/tipo.*afilia/, /^tipo$/],
};

function achaCabecalho(linhas) {
    for (let i = 0; i < Math.min(linhas.length, 20); i++) {
        const norm = (linhas[i] || []).map((c) => semAcento(c).trim());
        const col = {};
        for (const [campo, padroes] of Object.entries(COLUNAS)) {
            for (const p of padroes) {
                const j = norm.findIndex((c) => c && p.test(c));
                if (j >= 0) { col[campo] = j; break; }
            }
        }
        if (col.codigo != null && col.produto != null) return { linha: i, col };
    }
    return null;
}

/**
 * Importa o relatório de afiliados da PerfectPay (xlsx ou csv).
 *
 * Só entra linha com status Ativo e tipo Afiliado, quando essas colunas
 * existirem: afiliação desativada não deve voltar a gerar link, e 'Produtor' ou
 * 'Co-Produtor' na lista é você mesmo, não afiliado.
 */
async function importaTabela(linhas, { aplicar = false, plataforma = 'perfectpay' } = {}) {
    const cab = achaCabecalho(linhas);
    if (!cab) return { ok: false, motivo: 'cabecalho_nao_encontrado' };
    const { col } = cab;
    if (col.email == null) return { ok: false, motivo: 'sem_coluna_email' };

    const pega = (linha, campo) => (col[campo] == null ? '' : String(linha[col[campo]] ?? '').trim());
    const itens = new Map();
    let ignoradas = 0, foraDeStatus = 0, foraDeTipo = 0, semEmail = 0;

    for (const linha of linhas.slice(cab.linha + 1)) {
        const codigo = pega(linha, 'codigo').toUpperCase();
        if (!codigoValido(codigo)) { ignoradas++; continue; }
        // Ancorado no início de propósito: /ativ/ solto casa dentro de
        // "inativo" e deixaria entrar afiliação desativada.
        const status = semAcento(pega(linha, 'status'));
        if (col.status != null && status && !/^ativ/.test(status)) { foraDeStatus++; continue; }
        const tipo = semAcento(pega(linha, 'tipo'));
        if (col.tipo != null && tipo && !/^afiliad/.test(tipo)) { foraDeTipo++; continue; }
        const email = pega(linha, 'email').toLowerCase();
        if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(email)) { semEmail++; continue; }
        if (afiliacaoRemovida(email)) { foraDeStatus++; continue; }

        const produto = pega(linha, 'produto');
        const fr = FRONT_POR_PRODUTO[produto] || null;
        const ja = itens.get(codigo);
        // Mesmo código em duas linhas: a que identifica front ganha.
        if (ja && (ja.f || !fr)) continue;
        itens.set(codigo, {
            codigo, email, nome: pega(linha, 'nome') || null,
            f: fr ? fr.f : null, l: fr ? fr.l : null, produto,
        });
    }

    if (!itens.size) {
        return { ok: false, motivo: 'nada_encontrado', ignoradas, foraDeStatus, foraDeTipo, semEmail };
    }

    const lista = [...itens.values()];
    const out = await aplicaItens(lista, { aplicar, plataforma });
    out.arquivo = {
        linhas: linhas.length, ignoradas, foraDeStatus, foraDeTipo, semEmail,
        colunas: Object.keys(col).filter((k) => col[k] != null),
    };

    // Resumo por afiliado: 1.979 linhas numa tabela não dizem nada, o que
    // interessa é quantos links cada pessoa passa a ter.
    const porAfiliado = new Map();
    for (const i of lista) {
        if (!porAfiliado.has(i.email)) porAfiliado.set(i.email, { nome: i.nome, email: i.email, codigos: 0, fronts: 0 });
        const a = porAfiliado.get(i.email);
        a.codigos++;
        if (i.f) a.fronts++;
        if (!a.nome && i.nome) a.nome = i.nome;
    }
    out.afiliados = [...porAfiliado.values()].sort((a, b) => b.fronts - a.fronts);
    out.amostra = undefined;
    // Data do último relatório gravado: afiliado novo sem venda só entra por
    // ele, e a admin avisa quando fica velho.
    if (aplicar && out.ok) {
        await gravaConfig('ultimo_relatorio', { em: new Date().toISOString(), afiliados: porAfiliado.size, codigos: lista.length })
            .catch((e) => console.error('[afiliados] ultimo_relatorio:', e.message));
    }
    return out;
}

/**
 * Tentativa de entrar no painel com código que o mapa não conhece.
 *
 * É o afiliado novo que já se afiliou a várias ofertas mas não vendeu: nenhuma
 * fonte automática traz os códigos dele (a API da PerfectPay não lista
 * afiliados), e ele ficava invisível até alguém subir o relatório. Guarda o
 * código e o e-mail que ele digitou pra admin mostrar quem está esperando.
 */
async function registraTentativa(codigo, email) {
    await garanteTabela();
    const c = String(codigo || '').trim().toUpperCase().slice(0, 40);
    const e = String(email || '').trim().toLowerCase().slice(0, 200);
    if (!codigoValido(c)) return;
    await pool.query(`
        INSERT INTO afiliado_tentativas (codigo, email, n, primeira, ultima) VALUES ($1, $2, 1, NOW(), NOW())
        ON CONFLICT (codigo) DO UPDATE SET email = excluded.email, n = afiliado_tentativas.n + 1, ultima = NOW()`, [c, e || null]);
}
/** Tentativas dos últimos 30 dias cujo código continua fora do mapa. */
async function tentativas() {
    await garanteTabela();
    const { rows } = await pool.query(`
        SELECT t.codigo, t.email, t.n, t.primeira, t.ultima,
               (SELECT MAX(nome) FROM ${TABELA} m WHERE LOWER(m.email) = t.email) AS nome_conhecido
          FROM afiliado_tentativas t
         WHERE t.ultima > NOW() - INTERVAL '30 days'
           AND NOT EXISTS (SELECT 1 FROM ${TABELA} m WHERE m.codigo = t.codigo)
         ORDER BY t.ultima DESC LIMIT 50`);
    return rows;
}

// ─────────────────────────── troca de link bloqueado ───────────────────────
//
// Espelha a página: mesmo FNV-1a, mesmo sal padrão (o francês já foi trocado
// uma vez pra todo mundo) e os mesmos prefixos. Se um mudar sem o outro, a
// admin mostraria um link que o painel não gera.
const SAL_PADRAO = { fr: '|fr2' };
const PREFIXO_LINK = {
    i: { en: '/vw', es: '/vw-es', fr: '/vw-fr', pt: '/vw-pt', it: '/vw-it', de: '/vw-de' },
    w: { en: '/ingles', es: '/espanhol', pt: '/portugues', fr: '/frances', it: '/italiano', de: '/alemao' },
    t: { en: '/tinder-en' },
};

function slug(codigo, idioma, sal) {
    const src = String(codigo) + (sal != null ? sal : (SAL_PADRAO[idioma] || ''));
    let h = 2166136261;
    for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(36);
}

function linkDe(base, { codigo, funil, idioma, sal }) {
    const pre = PREFIXO_LINK[funil] && PREFIXO_LINK[funil][idioma];
    if (!pre) return null;
    const b = String(base).replace(/\/+$/, '');
    return funil === 'i'
        ? `${b}${pre}/${slug(codigo, idioma, sal)}/?ref=${encodeURIComponent(codigo)}`
        : `${b}${pre}/?ref=${encodeURIComponent(codigo)}`;
}

async function infoLink(codigoBruto, base) {
    await garanteTabela();
    const codigo = String(codigoBruto || '').trim().toUpperCase();
    if (!codigoValido(codigo)) return { ok: false, motivo: 'formato' };
    const { rows } = await pool.query(`
        SELECT c.codigo, c.funil, c.idioma, c.front, c.sal, c.sal_em,
               (SELECT MAX(nome) FROM ${TABELA} x WHERE x.grupo = c.grupo) nome
          FROM ${TABELA} c WHERE c.codigo = $1`, [codigo]);
    const r = rows[0];
    if (!r) return { ok: false, motivo: 'desconhecido' };
    if (!r.front || !r.funil || !r.idioma) return { ok: false, motivo: 'nao_e_front' };
    return {
        ok: true, codigo, nome: r.nome, funil: r.funil, idioma: r.idioma,
        link: linkDe(base, { codigo, funil: r.funil, idioma: r.idioma, sal: r.sal }),
        trocadoEm: r.sal_em,
        // O link do WhatsApp não tem caminho próprio por afiliado: é o prefixo
        // do idioma + ?ref. Não há o que girar sem mexer no de todo mundo.
        podeTrocar: r.funil === 'i',
    };
}

/**
 * Gera um caminho novo pro link do Instagram desse código. O antigo continua
 * abrindo o funil (qualquer slug abre), então anúncio no ar não quebra: só
 * passa a existir uma URL que o Meta ainda não marcou.
 */
async function trocaLink(codigoBruto, base) {
    const antes = await infoLink(codigoBruto, base);
    if (!antes.ok) return antes;
    if (!antes.podeTrocar) return { ok: false, motivo: 'whatsapp_sem_caminho' };
    const sal = `|${antes.idioma}${Date.now().toString(36)}`;
    await pool.query(`UPDATE ${TABELA} SET sal = $2, sal_em = NOW() WHERE codigo = $1`, [antes.codigo, sal]);
    console.log(`[afiliados] link trocado: ${antes.codigo} (${antes.funil}/${antes.idioma})`);
    const depois = await infoLink(antes.codigo, base);
    return { ...depois, anterior: antes.link };
}

/** Marca o acesso ao painel. Não espera nem falha: é registro, não função. */
function marcaAcesso(codigoBruto) {
    const codigo = String(codigoBruto || '').trim().toUpperCase();
    if (!codigoValido(codigo)) return;
    pool.query(`UPDATE ${TABELA} SET painel_em = NOW(), painel_n = painel_n + 1 WHERE codigo = $1`, [codigo])
        .catch((e) => console.error('[afiliados] marcaAcesso:', e.message));
}

async function notas(grupo) {
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT id, texto, tipo, criado_em FROM ${TABELA}_notas WHERE grupo = $1 ORDER BY criado_em DESC`, [grupo]);
    return rows;
}
async function anota(grupo, texto, tipo = 'nota') {
    await garanteTabela();
    const t = String(texto || '').trim().slice(0, 2000);
    if (!grupo || !t) return null;
    const { rows } = await pool.query(
        `INSERT INTO ${TABELA}_notas (grupo, texto, tipo) VALUES ($1, $2, $3) RETURNING id, texto, tipo, criado_em`,
        [grupo, t, tipo === 'contato' ? 'contato' : 'nota']);
    return rows[0];
}

async function config(chave) {
    await garanteTabela();
    const { rows } = await pool.query(`SELECT valor FROM afiliado_config WHERE chave = $1`, [chave]);
    return rows.length ? rows[0].valor : null;
}
async function gravaConfig(chave, valor) {
    await garanteTabela();
    await pool.query(`INSERT INTO afiliado_config (chave, valor, em) VALUES ($1, $2, NOW())
        ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor, em = NOW()`, [chave, JSON.stringify(valor)]);
}
async function apagaNota(id) {
    await garanteTabela();
    await pool.query(`DELETE FROM ${TABELA}_notas WHERE id = $1`, [Number(id) || 0]);
}

module.exports = {
    atualiza, resolve, garanteTabela, importa, importaTabela, parseColagem,
    FRONT_POR_PRODUTO, ORDEM_IDIOMA, afiliacaoRemovida, REMOVIDOS,
    codigoValido,
    infoLink, trocaLink, linkDe, PREFIXO_LINK,
    marcaAcesso, notas, anota, apagaNota, config, gravaConfig,
    registraTentativa, tentativas,
};
