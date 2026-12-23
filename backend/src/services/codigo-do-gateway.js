'use strict';

/**
 * codigo-do-gateway
 * =================
 *
 * Código de afiliado da PerfectPay e da Paggins são contas SEPARADAS: o
 * `PPAB7FVD` de alguém não existe como código na Paggins, e o `VINICI8087`
 * dele não existe na PerfectPay. O checkout de cada processador só credita o
 * código que é daquele processador.
 *
 * Então mandar o código para o outro lado não é "quase certo": a venda entra
 * como tráfego do produtor e o afiliado fica sem comissão. Sem erro visível.
 *
 * Aqui o código é TRADUZIDO para a plataforma do gateway de destino:
 *   - já é do formato do destino ......... devolve igual (custo zero, sem banco)
 *   - é da outra plataforma e tem par ..... devolve o código irmão
 *   - é da outra plataforma e não tem par . devolve o original (não piora)
 *
 * O par vem da tabela `afiliado_codigos`: `grupo` é `e:<email>` nas duas
 * plataformas, então o vínculo já existe para quem está cadastrado nas duas
 * contas, ou vendeu nas duas.
 *
 * Um afiliado tem MUITOS códigos (um por funil/idioma, mais um por upsell), e
 * a PerfectPay devolve todos no webhook. Por isso o `funil`/`idioma` do funil
 * que está sendo aberto desempatam: o código certo de um front é o daquele
 * front, não o de upsell nem o de outro idioma.
 *
 * O formato é o discriminador, e é o mesmo que o `afiliados-mapa` usa para
 * validar: PPA + 3 alfanuméricos é PerfectPay; 3+ letras seguidas de
 * alfanumérico com ao menos 1 dígito é Paggins. Código fora dos dois formatos
 * (slug de campanha, hash) passa intacto.
 */

const pool = require('../database');

const TABELA = 'afiliado_codigos';
const RE_PP = /^PPA[0-9A-Z]{3,}$/;
const RE_PG = /^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/;

// Letra que a tabela usa para o funil (é a mesma dos links e do seed).
const LETRA_FUNIL = { whatsapp: 'w', instagram: 'i', tinder: 't', snapchat: 's', lovetrack: 'lovetrack' };

// A coluna `idioma` é sigla (`en`, `es`) e os fronts mandam o nome por extenso
// (`ingles`, `espanhol`). Sem normalizar, o desempate por idioma nunca casava e
// o irmão escolhido podia ser o de outro idioma.
const IDIOMA_SIGLA = {
    ingles: 'en', english: 'en', en: 'en',
    espanhol: 'es', spanish: 'es', es: 'es',
    portugues: 'pt', portuguese: 'pt', pt: 'pt',
    frances: 'fr', french: 'fr', fr: 'fr',
    italiano: 'it', italian: 'it', it: 'it',
    alemao: 'de', german: 'de', de: 'de',
};
function idiomaSigla(v) {
    const base = String(v || '').trim().toLowerCase().replace(/-.*$/, '');
    return IDIOMA_SIGLA[base] || '';
}

// Positivo e negativo, para não ir ao banco a cada clique do mesmo código.
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

/** Plataforma dona do formato do código, ou '' se não casar nenhum. */
function plataformaDoCodigo(codigo) {
    const c = String(codigo || '').trim().toUpperCase();
    if (RE_PP.test(c)) return 'perfectpay';
    if (RE_PG.test(c)) return 'paggins';
    return '';
}

function daCache(chave) {
    const item = cache.get(chave);
    if (!item) return undefined;
    if (item.expira < Date.now()) { cache.delete(chave); return undefined; }
    return item.valor;
}

function guarda(chave, valor) {
    if (cache.size > 5000) cache.clear();
    cache.set(chave, { valor, expira: Date.now() + CACHE_MS });
}

/**
 * Código equivalente na plataforma `destino`.
 *
 * `ctx` (`{ funil, idioma }`) é opcional e só desempata qual código do afiliado
 * é o certo para o funil aberto.
 *
 * Devolve sempre uma string: o próprio código quando não há o que traduzir.
 * Nunca lança — atribuição não pode derrubar checkout.
 */
async function traduzir(codigoBruto, destino, ctx = {}) {
    const codigo = String(codigoBruto || '').trim().toUpperCase();
    if (!codigo) return '';
    const alvo = destino === 'perfectpay' || destino === 'paggins' ? destino : '';
    if (!alvo) return codigo;

    const origem = plataformaDoCodigo(codigo);
    // Formato desconhecido ou já é do destino: nada a fazer.
    if (!origem || origem === alvo) return codigo;

    const letra = LETRA_FUNIL[String(ctx.funil || '').toLowerCase()] || '';
    const idioma = idiomaSigla(ctx.idioma);

    const chave = [codigo, alvo, letra, idioma].join('|');
    const emCache = daCache(chave);
    if (emCache !== undefined) return emCache;

    let saida = codigo;
    try {
        // O irmão precisa ser do formato do DESTINO: um grupo pode ter mais de
        // um código, e o filtro garante que o devolvido é utilizável lá.
        // Prioridade: mesmo funil > mesmo idioma > front > recente.
        //
        // `$3`/`$4` vão como texto vazio, nunca NULL, e o resultado do `=` passa
        // por COALESCE: comparar com NULL devolve NULL, e NULL vem PRIMEIRO num
        // ORDER BY DESC — sem isso o código de upsell vencia o do front.
        const { rows } = await pool.queryRetry(
            `SELECT irmao.codigo
               FROM ${TABELA} alvo
               JOIN ${TABELA} irmao ON irmao.grupo = alvo.grupo
              WHERE alvo.codigo = $1
                AND irmao.plataforma = $2
                AND irmao.codigo <> $1
              ORDER BY COALESCE(irmao.funil = $3, false) DESC,
                       COALESCE(irmao.idioma = $4, false) DESC,
                       irmao.front DESC,
                       irmao.visto_em DESC NULLS LAST
              LIMIT 1`,
            [codigo, alvo, letra || '', idioma || '']
        );
        if (rows[0] && rows[0].codigo) saida = String(rows[0].codigo).toUpperCase();
    } catch (e) {
        console.error('[codigo-do-gateway] traduzir falhou:', e.message);
    }
    guarda(chave, saida);
    return saida;
}

/** Esquece o cache — usado pelo painel depois de mexer em afiliado. */
function limpaCache() {
    cache.clear();
}

module.exports = { traduzir, plataformaDoCodigo, limpaCache };
