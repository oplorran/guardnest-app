#!/bin/bash
# LIMPA CURSOR — recupera disco do banco de estado do Cursor (macOS).
#
#   bash backend/_scripts/_limpa-cursor.sh              # só mede, não muda nada
#   bash backend/_scripts/_limpa-cursor.sh --executar   # faz a limpeza
#
# POR QUE ISTO EXISTE
# Em 3/set/2026 o `state.vscdb` deste Mac chegou a 145 GB, com 100% de dado vivo
# (freelist de 28 MB — VACUUM não recuperaria nada). São 7,76 milhões de linhas
# `bubbleId:`, uma por bolha de mensagem, e 93% delas pertenciam a UMA conversa
# aberta desde 16 de maio. Medido por duas amostras de 1/16 que concordaram:
# ~85 GB de payload num único chat. O efeito colateral era a máquina inteira
# afogada em I/O: `git status` pendurado por 11 minutos, `index.lock` órfão,
# crashes pedindo reopen, e leitura do disco a 24 MB/s num SSD.
#
# O QUE NÃO É TOCADO AQUI
# O conteúdo das conversas vive em dois outros lugares, e nenhum é apagado:
#   - ~/.cursor/projects/<projeto>/agent-transcripts/*.jsonl  (transcript cru)
#   - <repo>/historico/*.md                                   (export versionado)
# Também não se mexe em código, settings.json, extensões ou keybindings.
#
# O QUE SE PERDE
# A conversa some da barra lateral do Cursor (não dá pra reabrir e rolar).
# Com a poda de snapshots, some também o "restaurar arquivo" dos checkpoints —
# o que o git já cobre melhor.

set -uo pipefail

EXECUTAR=0
MATAR=0
for arg in "$@"; do
    case "$arg" in
        --executar) EXECUTAR=1 ;;
        --matar-restos) MATAR=1 ;;
        # Para de ler no '#'. O zsh interativo do macOS vem com
        # `interactive_comments` DESLIGADO, então quem copia a linha de uso com o
        # comentário ao lado ("... --executar   # limpa") entrega '#', 'limpa' e
        # companhia como argumentos de verdade. Aconteceu em 3/set: a validação
        # estrita que eu tinha acabado de escrever transformou um copiar-e-colar
        # do próprio README num erro. Aqui o script faz o que o shell deveria.
        '#'*) break ;;
        *)
            echo "ERRO: argumento desconhecido: $arg"
            echo "      uso: bash $0 [--executar] [--matar-restos]"
            exit 1
            ;;
    esac
done

BASE="$HOME/Library/Application Support/Cursor"
G="$BASE/User/globalStorage"
DB="$G/state.vscdb"
NOVO="$G/state.vscdb.novo"
ANTIGO="$G/state.vscdb.antigo"
SNAPS="$BASE/snapshots"
DIAS_SNAPSHOT=7

titulo() { printf '\n\033[1m%s\033[0m\n' "$1"; }
gb() { # bytes -> GB com 1 decimal
    awk -v b="$1" 'BEGIN { printf "%.1f GB", b/1073741824 }'
}
tam() { # tamanho em disco de um caminho, 0 se não existir
    [[ -e "$1" ]] && du -sk "$1" 2>/dev/null | awk '{print $1*1024}' || echo 0
}

# --------------------------------------------------------------------------
# 0) Guardas. Mexer no SQLite com o Cursor aberto corrompe o banco.
# --------------------------------------------------------------------------
if [[ ! -f "$DB" ]]; then
    echo "ERRO: não achei $DB"
    exit 1
fi

# A checagem é `lsof` no próprio arquivo, não o nome do processo. Duas razões:
# ela testa exatamente o que importa (alguém tem o banco aberto?) e o nome não é
# confiável — no macOS o processo principal do Cursor aparece com o caminho
# inteiro em `comm`, então `pgrep -x Cursor` NÃO acha, e `pgrep -f` com barras no
# padrão também falhou no teste. O `pgrep` fica só como rede de segurança.
if lsof -- "$DB" >/dev/null 2>&1; then
    echo "ERRO: alguém está com o banco aberto:"
    lsof -- "$DB" 2>/dev/null | awk 'NR>1 { printf "        %s (pid %s)\n", $1, $2 }' | sort -u
    echo ""
    echo "      Feche o Cursor por completo (Cmd+Q) e rode de novo. Mexer no"
    echo "      SQLite com o app escrevendo nele corrompe o banco."
    exit 1
fi
# Rede de segurança secundária: processo do Cursor vivo mesmo com o banco já
# fechado. Dois deles ficam de fora da conta porque são ÓRFÃOS (ppid 1) que o
# Cmd+Q não derruba e que nunca abrem o banco: o `chrome_crashpad_handler`
# (relator de crash) e o `cursorsandbox --run-proxy` (proxy dos comandos em
# sandbox). Eram exatamente esses dois que travavam a limpeza num loop sem
# saída em 3/set: o script dizia "2 processos vivos" sem dizer QUAIS, o Cmd+Q
# não os matava, e não havia como seguir. Por isso agora a mensagem lista pid e
# comando, e existe o `--matar-restos`.
restos() {
    ps ax -o pid,command 2>/dev/null \
        | grep -F '/Applications/Cursor.app' \
        | grep -v ' grep ' \
        | grep -vE 'chrome_crashpad_handler|cursorsandbox'
}
R=$(restos)
if [[ -n "$R" && $MATAR -eq 1 ]]; then
    echo "Derrubando os processos que sobraram..."
    for sinal in -TERM -KILL; do
        while read -r pid _; do
            [[ -n "$pid" ]] && kill "$sinal" "$pid" 2>/dev/null
        done <<< "$R"
        sleep 3
        R=$(restos)
        [[ -z "$R" ]] && break
    done
fi
if [[ -n "$R" ]]; then
    echo "ERRO: o Cursor ainda tem processos vivos:"
    echo "$R" | awk '{ printf "        pid %-7s %s\n", $1, substr($0, index($0, $2)) }' | cut -c1-108
    echo ""
    echo "      Feche por completo com Cmd+Q (fechar a janela não basta) e rode de novo."
    echo "      Se o Cmd+Q não derrubar, rode com --matar-restos que eu mato."
    exit 1
fi
command -v sqlite3 >/dev/null || { echo "ERRO: sqlite3 não encontrado"; exit 1; }

LIVRE_KB=$(df -k / | awk 'NR==2 {print $4}')
titulo "ESTADO ATUAL"
printf '  livre no disco      : %s\n' "$(gb $((LIVRE_KB * 1024)))"
printf '  state.vscdb         : %s\n' "$(gb "$(tam "$DB")")"
printf '  state.vscdb.backup  : %s\n' "$(gb "$(tam "$DB.backup")")"
printf '  snapshots           : %s\n' "$(gb "$(tam "$SNAPS")")"

# --------------------------------------------------------------------------
# 0.5) Dobra o WAL dentro do banco e confirma que dá pra ler em read-only.
#
# O Cursor não fecha limpo: ele crasha. Sobra um `state.vscdb-wal` com páginas
# pendentes (59 MB aqui) e, sem o processo vivo, some o `-shm` que fica ao lado.
# Abrir um banco em modo WAL com `mode=ro` exige criar/escrever esse `-shm`, o
# que em read-only é impossível — o SQLite devolve "unable to open database
# file (14)" já no prepare. Foi o que barrou a limpeza em 3/set: as leituras
# funcionavam com o Cursor ABERTO (o `-shm` existia) e falhavam justamente com
# ele fechado, que é a única situação em que o script pode rodar.
#
# O conserto é fazer o checkpoint numa conexão de escrita — exatamente o que o
# Cursor faria na próxima abertura — e só depois seguir em read-only pra
# varredura dos 145 GB. `immutable=1` calaria o erro, mas ignorando o WAL: a
# leitura sairia de uma foto velha do banco.
# --------------------------------------------------------------------------
diagnostico_acesso() {
    echo ""
    echo "  Diagnóstico do acesso, pra separar problema de banco de problema de permissão:"
    printf '    permissões do arquivo : %s\n' "$(ls -l "$DB" 2>/dev/null | awk '{print $1, $3, $4}')"
    if head -c 16 "$DB" >/dev/null 2>&1; then
        echo "    ler o conteúdo        : OK"
    else
        echo "    ler o conteúdo        : NEGADO   <<< é isto"
    fi
    if touch "$G/.teste-limpa-cursor" 2>/dev/null; then
        echo "    escrever na pasta     : OK"
        rm -f "$G/.teste-limpa-cursor"
    else
        echo "    escrever na pasta     : NEGADO   <<< é isto"
    fi
    echo ""
    echo "  Se apareceu NEGADO, quem está barrando é o macOS, não o SQLite: o"
    echo "  Terminal.app não tem permissão pra abrir arquivos dentro da pasta de"
    echo "  outro aplicativo. Repare que o 'du' do bloco acima funcionou — ele só"
    echo "  lê metadados, e por isso os tamanhos apareceram antes do erro."
    echo ""
    echo "  Conserto: Ajustes do Sistema › Privacidade e Segurança › Acesso Total ao"
    echo "  Disco › adicione o Terminal (ou o terminal que você usa), feche e reabra"
    echo "  o Terminal por completo, e rode este script de novo."
}

WAL="$DB-wal"
if [[ -s "$WAL" ]]; then
    titulo "0) DOBRANDO O WAL NO BANCO ($(gb "$(tam "$WAL")") pendentes)"
    # O Cursor não fecha limpo, ele crasha: sobra um `-wal` com páginas pendentes.
    # Dobrar isso no banco antes de ler é o que o próprio Cursor faria na abertura
    # seguinte. Não é fatal se falhar — dá pra ler o banco do jeito que ele está,
    # e uma falha aqui costuma ser permissão de escrita, que a sonda abaixo apura.
    if SAIDA=$(sqlite3 "$DB" "PRAGMA wal_checkpoint(TRUNCATE);" 2>&1); then
        printf '  checkpoint            : %s\n' "${SAIDA:-ok}"
        printf '  WAL agora             : %s\n' "$(gb "$(tam "$WAL")")"
    else
        printf '  checkpoint            : falhou (%s)\n' "$SAIDA"
        echo   '  seguindo sem dobrar o WAL'
    fi
fi

# Sonda barata: descobre AGORA se dá pra ler, em vez de descobrir depois de
# anunciar uma varredura de 30s — foi assim que a rodada de 3/set morreu num
# "unable to open database file (14)" seco, sem dizer o motivo.
#
# Tenta read-only primeiro (é o modo seguro pra varrer 145 GB) e cai pra leitura
# normal se preciso: a guarda do `lsof` já provou que ninguém mais está no banco,
# e esta etapa não escreve nada. Se nenhum dos dois abrir, o problema não é o
# modo — é acesso, e aí o diagnóstico acima diz qual.
titulo "0b) CONFERINDO QUE DÁ PRA LER O BANCO"
ORIGEM="file:$DB?mode=ro"
if sqlite3 "$ORIGEM" "SELECT 1;" >/dev/null 2>&1; then
    echo "  leitura               : OK em read-only"
elif sqlite3 "$DB" "SELECT 1;" >/dev/null 2>&1; then
    ORIGEM="$DB"
    echo "  leitura               : read-only indisponível, seguindo em modo normal"
else
    echo "ERRO: não consigo abrir o banco em nenhum dos dois modos."
    echo "      Mensagem do SQLite: $(sqlite3 "$DB" "SELECT 1;" 2>&1 | head -1)"
    diagnostico_acesso
    exit 1
fi

# --------------------------------------------------------------------------
# 1) Descobre a conversa mais pesada. Não fica fixo no id de setembro/2026
#    porque o problema volta se um chat novo ficar aberto meses.
# --------------------------------------------------------------------------
titulo "1) CONVERSA MAIS PESADA (varredura só do índice de chaves, ~30s)"
LEITURA=$(sqlite3 "$ORIGEM" "
CREATE TEMP TABLE b AS SELECT substr(key,10,36) AS cid FROM cursorDiskKV WHERE key LIKE 'bubbleId:%';
SELECT cid || '|' || n || '|' || (SELECT count(*) FROM b) FROM (
  SELECT cid, count(*) AS n FROM b GROUP BY cid ORDER BY n DESC LIMIT 1);
" 2>&1) || { echo "ERRO ao ler o banco: $LEITURA"; exit 1; }

CID="${LEITURA%%|*}"
RESTO="${LEITURA#*|}"
BOLHAS="${RESTO%%|*}"
TOTAL="${RESTO##*|}"

if [[ -z "$CID" || -z "$BOLHAS" ]]; then
    echo "ERRO: não consegui identificar a conversa mais pesada. Saída: $LEITURA"
    exit 1
fi

PCT=$(awk -v a="$BOLHAS" -v t="$TOTAL" 'BEGIN { printf "%.1f", 100*a/t }')
printf '  conversa            : %s\n' "$CID"
printf '  bolhas dela         : %s de %s (%s%%)\n' "$BOLHAS" "$TOTAL" "$PCT"

# Só vale o esforço se a conversa realmente domina o banco. Abaixo disso, a
# troca de arquivo custa mais (tempo e risco) do que o espaço que devolve.
if (( $(awk -v p="$PCT" 'BEGIN { print (p < 50) }') )); then
    echo ""
    echo "  A conversa mais pesada tem menos de 50% das bolhas — o ganho seria pequeno."
    echo "  Rodando só as limpezas seguras (backup e snapshots)."
    RECONSTRUIR=0
else
    RECONSTRUIR=1
fi

if [[ $EXECUTAR -eq 0 ]]; then
    titulo "MODO ANÁLISE — nada foi alterado"
    echo "  Pra executar:  bash backend/_scripts/_limpa-cursor.sh --executar"
    echo ""
    echo "  O que ele faria:"
    [[ $RECONSTRUIR -eq 1 ]] && echo "   - reconstruir o state.vscdb sem a conversa $CID e sem bolhas órfãs"
    echo "   - apagar state.vscdb.backup, -wal e -shm"
    echo "   - podar snapshots com mais de $DIAS_SNAPSHOT dias"
    echo ""
    echo "  Preservados: código, historico/*.md, agent-transcripts/*.jsonl,"
    echo "  settings.json, extensões e as outras conversas."
    exit 0
fi

# --------------------------------------------------------------------------
# 2) Reconstrói o banco sem a conversa gigante.
#
#    O caminho óbvio (DELETE + VACUUM) não serve: VACUUM precisa de espaço livre
#    do tamanho do banco, e aqui sobram 51 GB pra um arquivo de 145 GB.
#    Então a gente ESCREVE UM BANCO NOVO só com o que fica.
#
#    Detalhe que decide o tempo de execução: a lista de chaves a manter sai
#    primeiro, numa varredura só do índice (barata, ~30s). Depois o INSERT busca
#    cada uma por chave. Assim os ~130 GB de valores descartados NUNCA são lidos.
#    Um `INSERT ... WHERE key NOT LIKE '%cid%'` direto faria varredura completa
#    da tabela e leria os 145 GB — a 24 MB/s, mais de uma hora.
# --------------------------------------------------------------------------
if [[ $RECONSTRUIR -eq 1 ]]; then
    titulo "2) RECONSTRUINDO O BANCO SEM A CONVERSA $CID"
    rm -f "$NOVO" "$NOVO-wal" "$NOVO-shm"
    INICIO=$(date +%s)

    sqlite3 "$NOVO" "
PRAGMA journal_mode = OFF;
PRAGMA synchronous  = OFF;
ATTACH DATABASE '$ORIGEM' AS velho;

CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);
CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);
CREATE TABLE composerHeaders (
  composerId TEXT PRIMARY KEY, workspaceId TEXT, createdAt INTEGER,
  lastUpdatedAt INTEGER, isArchived INTEGER, isSubagent INTEGER,
  recency INTEGER, checkpointAt INTEGER, value TEXT, subagentTypeName TEXT);

INSERT INTO ItemTable SELECT key, value FROM velho.ItemTable;
INSERT INTO composerHeaders SELECT * FROM velho.composerHeaders WHERE composerId <> '$CID';

-- Lista do que fica: sem a conversa gigante e sem bolha órfã (de chat que já
-- foi deletado mas cujas bolhas ficaram para trás — eram 139 mil aqui).
CREATE TEMP TABLE manter AS
SELECT key FROM velho.cursorDiskKV
WHERE key NOT LIKE '%$CID%'
  AND (key NOT LIKE 'bubbleId:%'
       OR substr(key,10,36) IN (SELECT composerId FROM velho.composerHeaders));

-- Busca por chave, um a um: lê só o que fica.
INSERT INTO cursorDiskKV
SELECT v.key, v.value FROM manter m JOIN velho.cursorDiskKV v ON v.key = m.key;

DETACH DATABASE velho;
PRAGMA journal_mode = WAL;
" || { echo "ERRO na reconstrução. O banco original está intacto; nada foi trocado."; rm -f "$NOVO"; exit 1; }

    printf '  levou %s min\n' "$(awk -v s="$(( $(date +%s) - INICIO ))" 'BEGIN{printf "%.1f", s/60}')"

    # ---------------------------------------------------------------------
    # 3) Conferência ANTES de trocar. Sem isto seria troca no escuro.
    # ---------------------------------------------------------------------
    titulo "3) CONFERINDO O BANCO NOVO"
    OK=$(sqlite3 "$NOVO" "PRAGMA quick_check;" 2>&1)
    CONVERSAS=$(sqlite3 "$NOVO" "SELECT count(*) FROM composerHeaders;" 2>&1)
    CHAVES=$(sqlite3 "$NOVO" "SELECT count(*) FROM cursorDiskKV;" 2>&1)
    ORIG_CONVERSAS=$(sqlite3 "$ORIGEM" "SELECT count(*) FROM composerHeaders;" 2>&1)

    printf '  integridade         : %s\n' "$OK"
    printf '  conversas           : %s (antes: %s)\n' "$CONVERSAS" "$ORIG_CONVERSAS"
    printf '  chaves              : %s\n' "$CHAVES"
    printf '  tamanho             : %s\n' "$(gb "$(tam "$NOVO")")"

    if [[ "$OK" != "ok" ]] || [[ "$CONVERSAS" -lt 1 ]] || [[ "$CHAVES" -lt 1 ]]; then
        echo ""
        echo "ERRO: o banco novo não passou na conferência. NADA foi trocado."
        echo "      O original segue em $DB. Apagando o candidato."
        rm -f "$NOVO" "$NOVO-wal" "$NOVO-shm"
        exit 1
    fi

    # ---------------------------------------------------------------------
    # 4) Troca. O antigo é RENOMEADO, não apagado: se o Cursor abrir torto,
    #    dá pra voltar. Ele só sai do disco quando você confirmar.
    # ---------------------------------------------------------------------
    titulo "4) TROCANDO"
    mv "$DB" "$ANTIGO" && mv "$NOVO" "$DB"
    # Os `-wal`/`-shm` dos dois nomes. O `mv` renomeia só o arquivo principal,
    # então na rodada de 3/set sobraram um `state.vscdb.novo-shm` e um
    # `state.vscdb.novo-wal` órfãos ao lado do banco — inofensivos, mas confundem
    # quem for olhar a pasta depois.
    rm -f "$DB-wal" "$DB-shm" "$NOVO-wal" "$NOVO-shm"
    echo "  banco novo no lugar; o antigo virou state.vscdb.antigo"
fi

# --------------------------------------------------------------------------
# 5) Limpezas que não custam conversa nenhuma.
# --------------------------------------------------------------------------
titulo "5) BACKUP VELHO E SNAPSHOTS"
if [[ -f "$DB.backup" ]]; then
    printf '  apagando state.vscdb.backup (%s)\n' "$(gb "$(tam "$DB.backup")")"
    rm -f "$DB.backup"
fi
if [[ -d "$SNAPS" ]]; then
    ANTES=$(tam "$SNAPS")
    find "$SNAPS" -mindepth 1 -maxdepth 1 -type d -mtime +$DIAS_SNAPSHOT -exec rm -rf {} + 2>/dev/null
    printf '  snapshots: %s -> %s (podado o que tinha mais de %s dias)\n' \
        "$(gb "$ANTES")" "$(gb "$(tam "$SNAPS")")" "$DIAS_SNAPSHOT"
fi

# --------------------------------------------------------------------------
titulo "PRONTO"
printf '  state.vscdb agora   : %s\n' "$(gb "$(tam "$DB")")"
printf '  livre no disco      : %s\n' "$(gb $(( $(df -k / | awk 'NR==2 {print $4}') * 1024 )))"
if [[ -f "$ANTIGO" ]]; then
    echo ""
    echo "  O banco antigo ainda está no disco, ocupando $(gb "$(tam "$ANTIGO")"):"
    echo "    $ANTIGO"
    echo ""
    echo "  Abra o Cursor e confira se as conversas antigas aparecem na barra"
    echo "  lateral. Se estiver tudo bem, libere o espaço com:"
    echo "    rm -f \"$ANTIGO\""
    echo ""
    echo "  Se algo estiver errado, volte atrás com:"
    echo "    mv \"$ANTIGO\" \"$DB\""
fi
