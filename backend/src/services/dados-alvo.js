/**
 * Dados do alvo para a copy dos e-mails.
 *
 * A copy das esteiras já tinha o gancho — "o número que você verificou" — mas
 * o dado nunca chegava nela. O e-mail 4 do funnel_abandon mandava literalmente
 * "the number ending in the number you searched" para o cliente, porque quem
 * escreveu o HTML deixou a descrição no lugar do valor e nada preenchia. Este
 * arquivo é a fonte desse dado.
 *
 * 93,6% dos leads têm `target_phone` gravado: é o número que a própria pessoa
 * digitou no funil. Devolver esse número pra ela é o dado mais forte que temos
 * — ninguém mais poderia saber.
 *
 * Os números de "evidência" (conversas ocultas, mensagens apagadas) aparecem
 * TAMBÉM nas páginas de destino: /recovery/ e /expired/ mostram "23 hidden
 * chats" e "147 deleted msgs" fixos no HTML. Por isso eles não podem ser
 * sorteados aqui: e-mail e página têm que dizer o mesmo número, senão a
 * contradição aparece no momento exato em que a pessoa ia comprar. A saída é
 * derivar tudo de uma semente vinda do e-mail — o mesmo cálculo roda no Node
 * (aqui) e no navegador (evidencia.js), então os dois chegam ao mesmo valor
 * sem precisar passar nada pela URL.
 */

const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();

/**
 * Semente estável por pessoa. FNV-1a de 32 bits: o mesmo algoritmo, byte por
 * byte, tem que existir no navegador — qualquer diferença de arredondamento
 * faria a página mostrar um número e o e-mail outro. Multiplicação por
 * decomposição para não estourar o inteiro de 32 bits do JavaScript.
 */
function semente(chave) {
    let h = 0x811c9dc5;
    const s = String(chave || '').toLowerCase().trim();
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = (h + ((h << 1) >>> 0) + ((h << 4) >>> 0) + ((h << 7) >>> 0)
            + ((h << 8) >>> 0) + ((h << 24) >>> 0)) >>> 0;
    }
    return h >>> 0;
}

/** Extrai um número na faixa [min,max] de uma posição da semente. */
function faixa(sem, posicao, min, max) {
    const misturado = semente(`${sem}:${posicao}`);
    return min + (misturado % (max - min + 1));
}

/**
 * Números de evidência da pessoa. As faixas ficam em volta dos valores que
 * estavam fixos no HTML (147 mensagens, 23 conversas, 38 mídias, 12 trocas de
 * madrugada, 87% de suspeita) para a copy continuar lendo igual — o que muda é
 * cada pessoa ver um número próprio, e o mesmo número em todos os toques.
 */
function evidencia(email) {
    const sem = semente(email);
    return {
        ocultas: faixa(sem, 'ocultas', 11, 34),
        apagadas: faixa(sem, 'apagadas', 96, 214),
        midias: faixa(sem, 'midias', 19, 61),
        madrugada: faixa(sem, 'madrugada', 6, 23),
        suspeita: faixa(sem, 'suspeita', 74, 94),
    };
}

/** Só os dígitos, do jeito que `profile_picture_cache.phone` e /api/avatar querem. */
function digitos(tel) {
    return String(tel || '').replace(/\D/g, '');
}

/**
 * Devolve o número do jeito que a pessoa viu no funil.
 *
 * Reagrupar por conta própria dá errado: sem tabela de código de país não há
 * como saber onde o DDI termina, e a primeira tentativa aqui transformou
 * "+255 714 194 924" (Tanzânia) em "+25 571 419 4924". O front já grava com o
 * agrupamento certo, vindo do seletor de país — então só normalizamos espaço e
 * garantimos o "+". Menos processamento, e o número sai idêntico ao que ela
 * digitou, que é justamente o que faz ela reconhecer.
 */
function formata(tel) {
    const bruto = String(tel || '').trim().replace(/\s+/g, ' ');
    if (digitos(bruto).length < 8) return '';
    return bruto.startsWith('+') ? bruto : `+${bruto}`;
}

/**
 * Versão com o meio escondido: prova que sabemos o número sem escrever ele
 * todo. Preserva o agrupamento original pelo mesmo motivo de `formata` —
 * mascara os dígitos do meio no lugar onde já estão.
 */
function mascara(tel) {
    const limpo = formata(tel);
    if (!limpo) return '';
    const fim = ultimos4(limpo);
    // Guarda o início (DDI + primeiro grupo) e o fim; some com o meio.
    const partes = limpo.split(' ');
    if (partes.length >= 3) {
        return `${partes[0]} ${partes[1]} ••• ${fim}`;
    }
    const d = digitos(limpo);
    return `+${d.slice(0, Math.max(2, d.length - 8))} ••• ${fim}`;
}

function ultimos4(tel) {
    const d = digitos(tel);
    return d.length >= 4 ? d.slice(-4) : '';
}

/**
 * Carrega o alvo de quem vai receber o e-mail.
 *
 * A foto sai de `profile_picture_cache`, servida por /api/avatar/:phone — uma
 * rota que já existe e responde do cache local. Só entra na copy quando há
 * `picture_data` gravado: `<img>` quebrado no e-mail é pior que e-mail sem
 * imagem, e cliente de e-mail não tem como avisar que falhou.
 */
async function carrega(pool, email) {
    const chave = String(email || '').toLowerCase().trim();
    if (!chave) return null;

    const emCache = cache.get(chave);
    if (emCache && emCache.expira > Date.now()) return emCache.dados;

    let linha = null;
    try {
        const r = await pool.query(
            `SELECT l.target_phone, l.target_gender, l.name, l.city, l.country,
                    l.funnel_language, l.created_at,
                    (ppc.picture_data IS NOT NULL) AS tem_foto,
                    ppc.cached_name AS nome_alvo
               FROM leads l
               LEFT JOIN profile_picture_cache ppc
                      ON ppc.phone = regexp_replace(COALESCE(l.target_phone, ''), '\\D', '', 'g')
              WHERE LOWER(l.email) = $1
              ORDER BY l.created_at DESC
              LIMIT 1`,
            [chave]
        );
        linha = r.rows[0] || null;
    } catch (err) {
        // Personalização não pode derrubar o disparo: sem o dado a copy cai no
        // texto neutro (ver aplicaPlaceholders) e o e-mail sai igual.
        console.log(`dados-alvo: falha ao carregar ${chave}: ${err.message}`);
    }

    const tel = linha ? linha.target_phone : null;
    // A foto entra como <img src> no corpo, então o host é lido contra a
    // Spamhaus DBL junto com os links — por isso passa pelo baseSegura, que
    // recusa a env se ela apontar pro domínio listado como phishing.
    const base = require('../lib/link-base').baseSegura(process.env.AVATAR_BASE_URL);
    const d = digitos(tel);

    const dados = {
        temAlvo: Boolean(d && d.length >= 8),
        telefone: formata(tel),
        mascara: mascara(tel),
        ultimos4: ultimos4(tel),
        genero: linha ? linha.target_gender : null,
        cidade: linha ? linha.city : null,
        pais: linha ? linha.country : null,
        nomeAlvo: linha && linha.nome_alvo ? String(linha.nome_alvo).trim() : '',
        foto: linha && linha.tem_foto && d ? `${base}/api/avatar/${d}` : '',
        ...evidencia(chave),
    };

    cache.set(chave, { dados, expira: Date.now() + CACHE_TTL });
    if (cache.size > 5000) {
        for (const k of cache.keys()) {
            cache.delete(k);
            if (cache.size <= 4000) break;
        }
    }
    return dados;
}

module.exports = {
    carrega, evidencia, semente, formata, mascara, ultimos4, digitos,
};
