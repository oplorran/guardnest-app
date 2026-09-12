'use strict';

/**
 * Leitor mínimo de .xlsx, só o suficiente pra ler o relatório de afiliados da
 * PerfectPay. Não é uma biblioteca de planilha: não faz fórmula, data, estilo
 * nem mais de uma aba com nome.
 *
 * Existe pra não instalar dependência nova. O projeto não tem nenhuma lib de
 * planilha, e um .xlsx é só um ZIP de XML — o zlib do Node dá conta do ZIP e o
 * XML aqui é raso. As duas alternativas eram piores: o `xlsx` do npm está
 * defasado e carrega muito, e o `yauzl` que aparece em node_modules é
 * dependência transitiva do puppeteer, então some no dia que a árvore mudar.
 */

const zlib = require('zlib');

// ─── ZIP ───────────────────────────────────────────────────────────────────
// Lê pelo diretório central, não pelos cabeçalhos locais: quando o gerador
// escreve em fluxo, o cabeçalho local vem com tamanho 0 e o tamanho de verdade
// só existe no diretório central.

const FIM_CENTRAL = 0x06054b50;
const ENTRADA_CENTRAL = 0x02014b50;

function achaFimCentral(buf) {
    // O comentário do zip pode ter até 65535 bytes, então a assinatura não está
    // necessariamente no fim exato.
    const minimo = Math.max(0, buf.length - 65557);
    for (let i = buf.length - 22; i >= minimo; i--) {
        if (buf.readUInt32LE(i) === FIM_CENTRAL) return i;
    }
    return -1;
}

function listaEntradas(buf) {
    const fim = achaFimCentral(buf);
    if (fim < 0) throw new Error('não é um arquivo zip/xlsx válido');
    const total = buf.readUInt16LE(fim + 10);
    let p = buf.readUInt32LE(fim + 16);
    const entradas = new Map();
    for (let i = 0; i < total; i++) {
        if (buf.readUInt32LE(p) !== ENTRADA_CENTRAL) break;
        const metodo = buf.readUInt16LE(p + 10);
        const compresso = buf.readUInt32LE(p + 20);
        const nomeLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const comentLen = buf.readUInt16LE(p + 32);
        const offset = buf.readUInt32LE(p + 42);
        const nome = buf.toString('utf8', p + 46, p + 46 + nomeLen);
        entradas.set(nome, { metodo, compresso, offset });
        p += 46 + nomeLen + extraLen + comentLen;
    }
    return entradas;
}

function extrai(buf, entrada) {
    const { metodo, compresso, offset } = entrada;
    if (buf.readUInt32LE(offset) !== 0x04034b50) throw new Error('cabeçalho local inválido');
    const nomeLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const ini = offset + 30 + nomeLen + extraLen;
    const dados = buf.subarray(ini, ini + compresso);
    if (metodo === 0) return dados;
    if (metodo === 8) return zlib.inflateRawSync(dados);
    throw new Error(`compressão ${metodo} não suportada`);
}

// ─── XML ───────────────────────────────────────────────────────────────────

function desescapa(s) {
    return s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

/** Junta os <t> de um bloco, que é como texto rico vem partido em pedaços. */
function textoDe(xml) {
    let out = '';
    for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
    return desescapa(out);
}

function leSharedStrings(xml) {
    if (!xml) return [];
    return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1]));
}

const colParaIndice = (ref) => {
    const letras = /^([A-Z]+)/.exec(ref)?.[1] || 'A';
    let n = 0;
    for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
};

/**
 * Célula. O relatório da PerfectPay usa t="inlineStr" com <is><t>, e NÃO
 * sharedStrings (o sharedStrings.xml dele vem praticamente vazio) — foi o que
 * fez uma primeira versão deste leitor devolver zero linhas, porque só procurava
 * <v>. Os outros tipos ficam suportados porque custam uma linha cada.
 */
function valorDaCelula(corpo, tipo, shared) {
    if (tipo === 'inlineStr') {
        const is = /<is>([\s\S]*?)<\/is>/.exec(corpo);
        return is ? textoDe(is[1]) : '';
    }
    const v = /<v>([\s\S]*?)<\/v>/.exec(corpo);
    if (!v) return tipo === 'str' ? textoDe(corpo) : '';
    if (tipo === 's') return shared[Number(v[1])] ?? '';
    return desescapa(v[1]);
}

/**
 * Devolve as linhas da primeira planilha como array de arrays de string.
 * Respeita a coluna pelo atributo r ("D7" -> índice 3), então célula vazia no
 * meio não desloca as outras — o que importa aqui, porque as colunas são lidas
 * por posição depois de achar o cabeçalho.
 */
function lePlanilha(buffer) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const entradas = listaEntradas(buf);

    const nomeFolha = [...entradas.keys()]
        .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
        .sort()[0];
    if (!nomeFolha) throw new Error('nenhuma aba encontrada no xlsx');

    const compartilhadas = entradas.has('xl/sharedStrings.xml')
        ? leSharedStrings(extrai(buf, entradas.get('xl/sharedStrings.xml')).toString('utf8'))
        : [];
    const xml = extrai(buf, entradas.get(nomeFolha)).toString('utf8');

    const linhas = [];
    for (const lm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const celulas = [];
        // Casa tanto <c ...>...</c> quanto <c ... /> (célula vazia com estilo).
        for (const cm of lm[1].matchAll(/<c\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = cm[1];
            const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
            const tipo = /t="([^"]+)"/.exec(attrs)?.[1];
            const i = ref ? colParaIndice(ref) : celulas.length;
            celulas[i] = cm[2] == null ? '' : valorDaCelula(cm[2], tipo, compartilhadas);
        }
        for (let i = 0; i < celulas.length; i++) if (celulas[i] == null) celulas[i] = '';
        linhas.push(celulas);
    }
    return linhas;
}

/** CSV/TSV, porque a PerfectPay também oferece esse formato. */
function leCsv(texto) {
    const t = String(texto).replace(/^\uFEFF/, '');
    const sep = (t.match(/;/g) || []).length > (t.match(/,/g) || []).length ? ';'
        : ((t.match(/\t/g) || []).length > (t.match(/,/g) || []).length ? '\t' : ',');
    const linhas = [];
    let campo = '', linha = [], entreAspas = false;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (entreAspas) {
            if (c === '"') {
                if (t[i + 1] === '"') { campo += '"'; i++; } else entreAspas = false;
            } else campo += c;
        } else if (c === '"') entreAspas = true;
        else if (c === sep) { linha.push(campo); campo = ''; }
        else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
        else if (c !== '\r') campo += c;
    }
    if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas;
}

/** Decide pelo conteúdo, não pela extensão: 'PK' é a assinatura do zip/xlsx. */
function leTabela(buffer) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b) return lePlanilha(buf);
    return leCsv(buf.toString('utf8'));
}

module.exports = { leTabela, lePlanilha, leCsv };
