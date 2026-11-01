'use strict';
/**
 * HISTÓRICO — congela as conversas do agente em Markdown legível dentro do repo.
 *
 *   cd backend && node _scripts/historico-export.js
 *
 * POR QUE ISTO EXISTE
 * O Cursor já grava cada sessão em .jsonl, mas dentro da pasta do usuário
 * (C:\Users\...\.cursor\), que não está no Git. Numa troca de máquina — já
 * aconteceu uma vez, Mac -> Windows — esse histórico some. Aqui ele vira
 * arquivo versionado, que viaja junto com o código.
 *
 * POR QUE NÃO COPIAR O .jsonl CRU
 * Ele contém credencial de produção: na primeira varredura, 490 ocorrências da
 * chave da Render e 35 strings de conexão do Postgres com senha. Commitar isso
 * seria vazar produção pro GitHub. Então todo texto passa por redigir() antes
 * de ser gravado, e no fim conferir() relê o que foi escrito e aborta se
 * qualquer padrão de segredo tiver escapado.
 */
const fs = require('fs');
const path = require('path');

// O hook do Cursor chama com --silencioso: nesse modo nada vai pro stdout, que
// o Cursor tenta interpretar como JSON de resposta do hook.
const SILENCIOSO = process.argv.includes('--silencioso');
const log = (...a) => { if (!SILENCIOSO) console.log(...a); };

const ORIGEM = path.join(process.env.USERPROFILE || require('os').homedir(),
    '.cursor', 'projects', 'c-dev-zapspy-funnel', 'agent-transcripts');
const DESTINO = path.resolve(__dirname, '..', '..', 'historico');

// Cada padrão é [regex, substituto]. Preferir errar pro lado de redigir demais:
// histórico ilegível num trecho é problema pequeno; chave viva no GitHub não.
const SEGREDOS = [
    [/rnd_[A-Za-z0-9_-]{8,}/g, 'rnd_«REDIGIDO»'],
    [/postgres(?:ql)?:\/\/[^\s"'`)<]+/gi, 'postgres://«REDIGIDO»'],
    [/redis:\/\/[^\s"'`)<]+/gi, 'redis://«REDIGIDO»'],
    [/re_[A-Za-z0-9_-]{16,}/g, 're_«REDIGIDO»'],
    [/sk-[A-Za-z0-9_-]{20,}/g, 'sk-«REDIGIDO»'],
    [/(?:ghp|gho|ghs)_[A-Za-z0-9]{16,}/g, 'gh«REDIGIDO»'],
    [/github_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_«REDIGIDO»'],
    // Qualquer blob base64 começando em eyJ ({" em base64) — com ou sem as três
    // partes do JWT. O cabeçalho sozinho é inofensivo, mas não vale a pena
    // distinguir: redigir tudo custa nada e fecha a porta.
    [/eyJ[A-Za-z0-9_-]{15,}(?:\.[A-Za-z0-9_-]+){0,2}/g, '«JWT REDIGIDO»'],
    [/AKIA[0-9A-Z]{16}/g, 'AKIA«REDIGIDO»'],
    [/\bBearer\s+[A-Za-z0-9_\-.]{20,}/gi, 'Bearer «REDIGIDO»'],
    // Atribuição genérica: CHAVE=valor / "token": "valor". Pega o que os padrões
    // acima não conhecem (MillionVerifier, ActiveCampaign, Resend antigo...).
    [/\b([A-Za-z_]*(?:KEY|TOKEN|SECRET|SENHA|PASSWORD|PASSWD|APIKEY)[A-Za-z_]*)\s*[:=]\s*["']?([A-Za-z0-9_\-]{16,})["']?/gi,
        (_m, k) => `${k}=«REDIGIDO»`],
];

function redigir(txt) {
    let s = String(txt);
    for (const [re, sub] of SEGREDOS) s = s.replace(re, sub);
    return s;
}

// Relê o que foi gravado. Se algo passou, o export inteiro é inválido.
const CONFERE = [
    /rnd_[A-Za-z0-9]{10}/,
    /postgres(?:ql)?:\/\/[A-Za-z0-9_]+:[^@\s]{6,}@/,
    /\bre_[A-Za-z0-9]{20,}/,
    /eyJ[A-Za-z0-9_-]{15,}/,
];
// O hook roda ao fim de cada turno, mas quase nada muda entre um e outro: o
// arquivo de ontem já está fechado e nunca mais muda. Reescrever megabytes à toa
// acorda o vigia de arquivos do editor, que reindexa tudo de novo — foi assim
// que a janela passou a estourar a memória. Só grava o que de fato mudou.
//
// A conferência de segredos acontece antes da gravação, não depois: se algo
// escapou da redação, nada chega ao disco.
function gravar(destino, texto) {
    for (const re of CONFERE) {
        const m = texto.match(re);
        if (m) return { escapou: m[0].slice(0, 24) };
    }
    let atual = null;
    try { atual = fs.readFileSync(destino, 'utf8'); } catch { /* ainda não existe */ }
    if (atual === texto) return { mudou: false };
    fs.writeFileSync(destino, texto, 'utf8');
    return { mudou: true };
}

// O texto do agente vem embrulhado em marcações que o usuário nunca viu
// (<timestamp>, <user_query>, lembretes do sistema). Sem tirar, o histórico
// fica ilegível.
function limparUsuario(t) {
    let s = String(t);
    const q = s.match(/<user_query>([\s\S]*?)<\/user_query>/);
    if (q) s = q[1];
    s = s.replace(/<timestamp>[\s\S]*?<\/timestamp>/g, '')
        .replace(/<system[^>]*>[\s\S]*?<\/system[^>]*>/g, '')
        .replace(/<open_and_recently_viewed_files>[\s\S]*?<\/open_and_recently_viewed_files>/g, '')
        .replace(/<attached_files>[\s\S]*?<\/attached_files>/g, '');
    return s.trim();
}

// Uma linha por ferramenta, com a pista mais útil (arquivo, comando, padrão).
// O corpo completo do input fica de fora de propósito: é o que faz o .jsonl
// pesar 12 MB, e o valor do histórico está na conversa, não no payload.
function resumirFerramenta(c) {
    const i = c.input || {};
    const pista = i.path || i.command || i.pattern || i.glob_pattern
        || i.target_notebook || i.url || i.description || '';
    const p = redigir(String(pista)).replace(/\s+/g, ' ').trim();
    return `_→ ${c.name}${p ? ': `' + (p.length > 120 ? p.slice(0, 117) + '...' : p) + '`' : ''}_`;
}

function textoDe(msg) {
    const c = msg && msg.content;
    if (typeof c === 'string') return [{ tipo: 'texto', txt: c }];
    if (!Array.isArray(c)) return [];
    const out = [];
    for (const b of c) {
        if (b.type === 'text' && b.text && b.text.trim()) out.push({ tipo: 'texto', txt: b.text });
        else if (b.type === 'tool_use') out.push({ tipo: 'ferramenta', txt: resumirFerramenta(b) });
    }
    return out;
}

function titulo(eventos) {
    for (const e of eventos) {
        if (e.role !== 'user') continue;
        const t = limparUsuario((textoDe(e.message)[0] || {}).txt || '');
        const linha = t.split('\n').map(x => x.trim()).find(x => x.length > 3);
        if (linha) return linha.length > 90 ? linha.slice(0, 87) + '...' : linha;
    }
    return '(sem título)';
}

function lerEventos(arq) {
    const out = [];
    for (const linha of fs.readFileSync(arq, 'utf8').split('\n')) {
        if (!linha.trim()) continue;
        try { out.push(JSON.parse(linha)); } catch { }
    }
    return out;
}

// Os subagentes carregam boa parte das investigações (varreduras de código,
// diagnósticos). Vão num arquivo só por sessão pra não poluir o índice com
// dezenas de entradas que ninguém procura pelo nome.
function exportarSubagentes(dirSessao, dia, id8) {
    const pasta = path.join(dirSessao, 'subagents');
    if (!fs.existsSync(pasta)) return null;
    const arqs = fs.readdirSync(pasta).filter(f => f.endsWith('.jsonl'))
        .map(f => ({ f, p: path.join(pasta, f), m: fs.statSync(path.join(pasta, f)).mtime }))
        .sort((a, b) => a.m - b.m);
    if (!arqs.length) return null;

    const partes = [
        `# Subagentes — ${dia}`, '',
        `> Investigações delegadas durante a sessão \`${id8}\`. ${arqs.length} no total.`,
        '', '---', '',
    ];
    for (const a of arqs) {
        const ev = lerEventos(a.p);
        if (!ev.length) continue;
        partes.push('', `## ${a.f.slice(0, 8)}`, '');
        for (const e of ev) {
            const blocos = textoDe(e.message);
            if (!blocos.length) continue;
            const t = blocos.map(b => b.tipo === 'texto' ? redigir(limparUsuario(b.txt)) : b.txt).join('\n\n').trim();
            if (!t) continue;
            partes.push(e.role === 'user' ? `**Tarefa:**\n\n${t}` : t, '');
        }
    }
    const nome = `${dia}-${id8}-subagentes.md`;
    const destino = path.join(DESTINO, nome);
    const r = gravar(destino, partes.join('\n'));
    if (r.escapou) { console.error(`ABORTADO: segredo escapou em ${nome}: ${r.escapou}`); process.exit(2); }
    return { nome, n: arqs.length, kb: fs.statSync(destino).size / 1024 };
}

function main() {
    if (!fs.existsSync(ORIGEM)) {
        // Sem transcripts (outra máquina, outro caminho) não é erro: o histórico
        // já commitado continua valendo. Só não há o que acrescentar.
        if (!SILENCIOSO) console.error('Não achei os transcripts em ' + ORIGEM);
        process.exit(SILENCIOSO ? 0 : 1);
    }
    fs.mkdirSync(DESTINO, { recursive: true });

    const sessoes = [];
    for (const dir of fs.readdirSync(ORIGEM)) {
        const arq = path.join(ORIGEM, dir, dir + '.jsonl');
        if (!fs.existsSync(arq)) continue;
        sessoes.push({ id: dir, arq, mtime: fs.statSync(arq).mtime });
    }
    sessoes.sort((a, b) => a.mtime - b.mtime);

    const indice = [];
    let vazias = 0;
    for (const s of sessoes) {
        const eventos = lerEventos(s.arq);
        const perguntas = eventos.filter(e => e.role === 'user').length;
        if (!eventos.length || !perguntas) { vazias++; continue; }

        const dia = s.mtime.toISOString().slice(0, 10);
        const nome = `${dia}-${s.id.slice(0, 8)}.md`;
        const tit = titulo(eventos);

        const partes = [
            `# ${tit}`, '',
            `> Sessão \`${s.id}\` — ${dia} — ${perguntas} mensagens suas.`,
            `> Exportado de um transcript do Cursor. Segredos redigidos automaticamente.`,
            '', '---', '',
        ];
        for (const e of eventos) {
            const blocos = textoDe(e.message);
            if (!blocos.length) continue;
            if (e.role === 'user') {
                const t = limparUsuario(blocos.map(b => b.txt).join('\n'));
                if (!t) continue;
                partes.push('', '## Você', '', redigir(t), '');
            } else {
                const t = blocos.map(b => b.tipo === 'texto' ? redigir(b.txt) : b.txt).join('\n\n').trim();
                if (t) partes.push(t, '');
            }
        }

        const destino = path.join(DESTINO, nome);
        const r = gravar(destino, partes.join('\n'));
        if (r.escapou) {
            console.error(`ABORTADO: segredo escapou da redação em ${nome}: ${r.escapou}`);
            console.error('Ajuste SEGREDOS em _scripts/historico-export.js e rode de novo.');
            process.exit(2);
        }
        const kb = fs.statSync(destino).size / 1024;
        indice.push({ dia, nome, tit, perguntas, kb });
        log(`  ${dia}  ${String(Math.round(kb)).padStart(5)} KB  ${String(perguntas).padStart(3)} msg  ${tit.slice(0, 60)}`);

        const sub = exportarSubagentes(path.dirname(s.arq), dia, s.id.slice(0, 8));
        if (sub) {
            indice.push({ dia, nome: sub.nome, tit: `Investigações delegadas nessa sessão (${sub.n})`, perguntas: sub.n, kb: sub.kb });
            log(`  ${dia}  ${String(Math.round(sub.kb)).padStart(5)} KB  ${String(sub.n).padStart(3)} sub  subagentes`);
        }
    }

    indice.sort((a, b) => b.dia.localeCompare(a.dia));
    const total = indice.reduce((n, i) => n + i.kb, 0);
    gravar(path.join(DESTINO, 'README.md'), [
        '# Histórico das sessões',
        '',
        'Conversas com o agente, congeladas em Markdown. Gerado por',
        '`backend/_scripts/historico-export.js` — **não editar à mão**, rode o script de novo.',
        '',
        'O original vive em `~/.cursor/projects/.../agent-transcripts/` e some se a',
        'máquina trocar. Aqui fica versionado e viaja com o repositório.',
        '',
        'As credenciais são redigidas na exportação e conferidas antes de gravar;',
        'se alguma escapar, o script aborta sem tocar no disco. Mesmo assim, isto é',
        'transcrição de trabalho real: pode conter e-mail de cliente e número de',
        'faturamento. **Mantenha o repositório privado.**',
        '',
        `Atualizado em ${new Date().toISOString().slice(0, 10)} — ${indice.length} arquivos, ${(total / 1024).toFixed(1)} MB.`,
        '',
        '| Data | Arquivo | Msgs | Assunto |',
        '|---|---|---|---|',
        ...indice.map(i => `| ${i.dia} | [\`${i.nome.replace('.md', '')}\`](./${i.nome}) | ${i.perguntas} | ${i.tit.replace(/\|/g, '\\|')} |`),
        '',
    ].join('\n'));

    log(`\n${indice.length} arquivos, ${(total / 1024).toFixed(1)} MB em historico/`);
    if (vazias) log(`${vazias} sessões vazias ignoradas.`);
    log('Índice: historico/README.md');
}

main();
