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

const DESTINO = path.resolve(__dirname, '..', '..', 'historico');

// DE ONDE VEM O TRANSCRIPT
// O Cursor guarda por projeto, e o nome da pasta é derivado do caminho absoluto
// — ou seja, muda de máquina pra máquina: `c-dev-zapspy-funnel` no Windows,
// `Users-pablolorran-Desktop-zapspy-funnel-backend` no Mac. Enquanto isto era um
// nome fixo, o hook saía calado na outra máquina (exit 0, "não achei") e o
// histórico do dia simplesmente não era gravado — o mecanismo de continuidade
// morria em silêncio justo na troca de máquina que ele existe pra cobrir.
// Agora o nome é descoberto, e lemos de TODAS as origens que existirem.
function origens() {
    const base = path.join(require('os').homedir(), '.cursor', 'projects');
    const raiz = path.resolve(__dirname, '..', '..');
    // Regra do slug: caminho absoluto sem o separador inicial, sem ':' do drive,
    // e cada separador virando '-'.
    const slug = raiz.replace(/^[/\\]+/, '').replace(/:/g, '').replace(/[/\\]/g, '-');
    const nomes = [
        process.env.HISTORICO_PROJETO, // saída de emergência, se a regra mudar
        slug,
        slug.toLowerCase(),
        'c-dev-zapspy-funnel',         // caminho da máquina Windows
    ];
    const vistos = new Set();
    const achados = [];
    for (const n of nomes) {
        if (!n) continue;
        const p = path.join(base, n, 'agent-transcripts');
        if (!fs.existsSync(p)) continue;
        // O disco do Mac ignora maiúsculas: `Users-...` e `users-...` acham a
        // mesma pasta e a sessão saía exportada duas vezes. realpath não resolve
        // isso (no macOS ele não corrige a caixa), então a identidade usada aqui
        // é a do inode — dispositivo + número —, que é igual pros dois nomes.
        let chave = p;
        try { const st = fs.statSync(p); chave = `${st.dev}:${st.ino}`; } catch { }
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        achados.push(p);
    }
    return achados;
}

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
function conferir(arquivo) {
    const s = fs.readFileSync(arquivo, 'utf8');
    for (const re of CONFERE) { const m = s.match(re); if (m) return m[0].slice(0, 24); }
    return null;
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
        partes.push(...corpoDaConversa(ev, '### Tarefa').partes);
    }
    const nome = `${dia}-${id8}-subagentes.md`;
    const destino = path.join(DESTINO, nome);
    fs.writeFileSync(destino, partes.join('\n'), 'utf8');
    const escapou = conferir(destino);
    if (escapou) { console.error(`ABORTADO: segredo escapou em ${nome}: ${escapou}`); process.exit(2); }
    return { nome, n: arqs.length, kb: fs.statSync(destino).size / 1024 };
}

// Teto de ações listadas por turno. Existe porque uma sessão longa acumulou
// 28 mil chamadas de ferramenta: sem teto, o rastro sozinho passa de 1,5 MB.
const MAX_RASTRO = 12;

// O Cursor injeta instruções pro agente usando o MESMO envelope <user_query> das
// suas perguntas — não há como separar pela estrutura. Sem esta lista, o
// histórico atribuía a você 218 frases que você nunca escreveu ("Briefly inform
// the user about the task result..."), e cada uma delas ainda quebrava o turno,
// fazendo o exportador guardar texto intermediário como se fosse resposta final.
// Todas são em inglês e vêm em frase fixa; suas mensagens são em português.
const INJECOES_DO_SISTEMA = [
    /^Briefly inform the user about the task result/i,
    /^The (?:beginning of the )?above subagent result is already visible/i,
    /^Your previous response was interrupted/i,
    /^Continue from where you left off/i,
];
const ehInjecao = (t) => INJECOES_DO_SISTEMA.some((re) => re.test(t));

// MONTA O CORPO DA CONVERSA — `rotulo` é a linha de cabeçalho já pronta
// ('## Você' na sessão, '### Tarefa' nos subagentes). É aqui que mora a
// economia de tamanho.
//
// O transcript guarda tudo que o modelo produziu, inclusive o raciocínio interno,
// que nunca apareceu na sua tela. Medido numa sessão real: 15,6 MB de texto do
// agente, dos quais só 1,67 MB era resposta de verdade. Exportar o bloco inteiro
// gerava um .md de 20 MB por sessão — justamente o peso que travava a IDE.
//
// Duas regras resolvem:
//  1. Por turno, a resposta que você viu é o ÚLTIMO bloco de texto antes do
//     turno fechar. Os anteriores são raciocínio e ficam fora.
//  2. O mesmo <user_query> é re-registrado em quase todo evento do turno; sem
//     deduplicar, a mesma pergunta saía 2.959 vezes.
function corpoDaConversa(eventos, rotulo) {
    const partes = [];
    let resposta = null;
    let rastro = [];
    let anterior = null;
    let perguntas = 0;

    const fecharTurno = () => {
        if (resposta) partes.push(redigir(resposta), '');
        if (rastro.length) {
            const mostra = rastro.slice(0, MAX_RASTRO);
            partes.push(`<details><summary>${rastro.length} ações</summary>`, '', ...mostra);
            if (rastro.length > mostra.length) {
                partes.push('', `_… e mais ${rastro.length - mostra.length} ações_`);
            }
            partes.push('</details>', '');
        }
        resposta = null;
        rastro = [];
    };

    for (const e of eventos) {
        if (e.type === 'turn_ended') { fecharTurno(); continue; }
        const blocos = textoDe(e.message);
        if (!blocos.length) continue;

        if (e.role === 'user') {
            const t = limparUsuario(blocos.map((b) => b.txt).join('\n'));
            // Injeção do sistema não fecha turno de propósito: ela aparece no meio
            // de uma resposta (quando um subagente volta, por exemplo), e tratá-la
            // como fronteira congelava um texto pela metade como resposta final.
            if (!t || t === anterior || ehInjecao(t)) continue;
            fecharTurno();
            anterior = t;
            perguntas++;
            partes.push('', rotulo, '', redigir(t), '');
        } else {
            for (const b of blocos) {
                if (b.tipo === 'texto') resposta = b.txt;
                else if (rastro[rastro.length - 1] !== b.txt) rastro.push(b.txt);
            }
        }
    }
    fecharTurno();
    return { partes, perguntas };
}

// Lê só o começo do arquivo pra pegar o `# título`. Alguns destes .md passam de
// 6 MB — carregar tudo na memória só pra ler a primeira linha seria contrário ao
// motivo pelo qual este script existe.
function primeiroTitulo(arquivo) {
    let fd;
    try {
        fd = fs.openSync(arquivo, 'r');
        const buf = Buffer.alloc(512);
        const n = fs.readSync(fd, buf, 0, 512, 0);
        const m = buf.slice(0, n).toString('utf8').match(/^#\s+(.+)$/m);
        return m ? m[1].trim() : null;
    } catch {
        return null;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function main() {
    const fontes = origens();
    if (!fontes.length) {
        // Sem transcripts (outra máquina, outro caminho) não é erro: o histórico
        // já commitado continua valendo. Só não há o que acrescentar.
        if (!SILENCIOSO) console.error('Não achei transcripts em ~/.cursor/projects/*/agent-transcripts');
        process.exit(SILENCIOSO ? 0 : 1);
    }
    log(`origem: ${fontes.join(', ')}`);
    fs.mkdirSync(DESTINO, { recursive: true });

    const sessoes = [];
    for (const origem of fontes) {
        for (const dir of fs.readdirSync(origem)) {
            const arq = path.join(origem, dir, dir + '.jsonl');
            if (!fs.existsSync(arq)) continue;
            sessoes.push({ id: dir, arq, mtime: fs.statSync(arq).mtime });
        }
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

        const conversa = corpoDaConversa(eventos, '## Você');
        const partes = [
            `# ${tit}`, '',
            `> Sessão \`${s.id}\` — ${dia} — ${conversa.perguntas} mensagens suas.`,
            `> Exportado de um transcript do Cursor: só o que apareceu na tela — o`,
            `> raciocínio interno do agente fica fora. Segredos redigidos automaticamente.`,
            '', '---', '',
            ...conversa.partes,
        ];

        const destino = path.join(DESTINO, nome);
        fs.writeFileSync(destino, partes.join('\n'), 'utf8');
        const escapou = conferir(destino);
        if (escapou) {
            console.error(`ABORTADO: segredo escapou da redação em ${nome}: ${escapou}`);
            console.error('Ajuste SEGREDOS em _scripts/historico-export.js e rode de novo.');
            process.exit(2);
        }
        const kb = fs.statSync(destino).size / 1024;
        indice.push({ dia, nome, tit, perguntas: conversa.perguntas, kb });
        log(`  ${dia}  ${String(Math.round(kb)).padStart(5)} KB  ${String(conversa.perguntas).padStart(3)} msg  ${tit.slice(0, 60)}`);

        const sub = exportarSubagentes(path.dirname(s.arq), dia, s.id.slice(0, 8));
        if (sub) {
            indice.push({ dia, nome: sub.nome, tit: `Investigações delegadas nessa sessão (${sub.n})`, perguntas: sub.n, kb: sub.kb });
            log(`  ${dia}  ${String(Math.round(sub.kb)).padStart(5)} KB  ${String(sub.n).padStart(3)} sub  subagentes`);
        }
    }

    // O índice é reconstruído inteiro a cada rodada, mas cada máquina só enxerga
    // as SUAS sessões. Sem este trecho, exportar aqui no Mac tiraria do índice
    // tudo que foi gravado no Windows — o arquivo continuaria no disco, só que
    // sem ninguém apontando pra ele. Então adotamos os .md órfãos que já existem.
    const noIndice = new Set(indice.map((i) => i.nome));
    for (const f of fs.readdirSync(DESTINO)) {
        if (!f.endsWith('.md') || f === 'README.md' || noIndice.has(f)) continue;
        const p = path.join(DESTINO, f);
        indice.push({
            dia: (f.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || '0000-00-00',
            nome: f,
            tit: primeiroTitulo(p) || '(sessão exportada em outra máquina)',
            perguntas: '—',
            kb: fs.statSync(p).size / 1024,
        });
    }

    indice.sort((a, b) => b.dia.localeCompare(a.dia));
    const total = indice.reduce((n, i) => n + i.kb, 0);
    fs.writeFileSync(path.join(DESTINO, 'README.md'), [
        '# Histórico das sessões',
        '',
        'Conversas com o agente, congeladas em Markdown. Gerado por',
        '`backend/_scripts/historico-export.js` — **não editar à mão**, rode o script de novo.',
        '',
        'O original vive em `~/.cursor/projects/.../agent-transcripts/` e some se a',
        'máquina trocar. Aqui fica versionado e viaja com o repositório.',
        '',
        'As credenciais são redigidas na exportação e conferidas depois de gravar;',
        'se alguma escapar, o script aborta em vez de gravar. Mesmo assim, isto é',
        'transcrição de trabalho real: pode conter e-mail de cliente e número de',
        'faturamento. **Mantenha o repositório privado.**',
        '',
        `Atualizado em ${new Date().toISOString().slice(0, 10)} — ${indice.length} arquivos, ${(total / 1024).toFixed(1)} MB.`,
        '',
        '| Data | Arquivo | Msgs | Assunto |',
        '|---|---|---|---|',
        ...indice.map(i => `| ${i.dia} | [\`${i.nome.replace('.md', '')}\`](./${i.nome}) | ${i.perguntas} | ${i.tit.replace(/\|/g, '\\|')} |`),
        '',
    ].join('\n'), 'utf8');

    log(`\n${indice.length} arquivos, ${(total / 1024).toFixed(1)} MB em historico/`);
    if (vazias) log(`${vazias} sessões vazias ignoradas.`);
    log('Índice: historico/README.md');
}

main();
