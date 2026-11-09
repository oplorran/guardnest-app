const pool = require('../database');
const appSettings = require('./app-settings');

const TZ = process.env.APP_TZ || 'America/Sao_Paulo';

// Teto DIÁRIO global de disparo frio.
//
// Por que existe: o teto por pessoa (BLAST_FREQ_CAP) não limita volume. Com a
// base atual, 1 e-mail/pessoa/24h ainda dá ~140k/dia. Em 20-21/08 o volume foi
// de 14k para 353k/dia e a reputação do domínio caiu junto: a abertura ficou em
// 2% e o e-mail de acesso pós-compra — que sai do MESMO domínio — passou a cair
// em spam. A conversão de comprador em conta caiu de 55% para 20% nos dois dias.
// Enquanto transacional e disparo frio dividem domínio, volume alto de blast é
// prejuízo: perde-se a entrega do produto pago.
const DEFAULT_MAX = 60000;
const CACHE_TTL_MS = 60 * 1000;

// Avisa no máximo uma vez por hora quando app_settings e env discordam. O risco
// aqui não é o valor: é a MUDANÇA SILENCIOSA. Em 3/set o app_settings valia
// 25.000 e a env 12.000; como o app_settings ganha, quem limpasse aquela linha
// derrubaria o teto pela metade sem nenhum sinal, e a queda de volume ia parecer
// problema de entregabilidade — dias de investigação no lugar errado. Alinhar os
// dois números é decisão de negócio (quanto disparar); tornar a divergência
// visível não é, então é isso que o código faz.
let _avisoDivergenciaEm = 0;
const AVISO_DIVERGENCIA_MS = 60 * 60 * 1000;

function dailyMax() {
    // Precedência: app_settings.blast_daily_max (o auto-ramp escreve aqui, então
    // o teto muda em produção sem redeploy) > env BLAST_DAILY_MAX > DEFAULT_MAX.
    const s = parseInt(appSettings.get('blast_daily_max', ''), 10);
    const n = parseInt(process.env.BLAST_DAILY_MAX || String(DEFAULT_MAX), 10);
    const temS = Number.isFinite(s) && s > 0;
    const temN = Number.isFinite(n) && n > 0;

    if (temS && temN && s !== n && Date.now() - _avisoDivergenciaEm > AVISO_DIVERGENCIA_MS) {
        _avisoDivergenciaEm = Date.now();
        console.warn(`⚠️ Teto de blast divergente: app_settings.blast_daily_max=${s} (VALE ESTE) `
            + `vs env BLAST_DAILY_MAX=${n}. Se a linha do app_settings for apagada, o teto `
            + `vira ${n} de uma hora pra outra e parece queda de entregabilidade.`);
    }

    if (temS) return s;
    return temN ? n : DEFAULT_MAX;
}

let _cache = { at: 0, n: 0 };
// Reserva em memória: e-mails JÁ concedidos por budgetFor desde o último refresh
// do banco (que ainda não aparecem na contagem em cache). Sem isto, vários
// drivers (v3, v4, openers, insta…) na MESMA janela de 60s liam o mesmo "usado"
// antigo e cada um pegava o lote inteiro — somando muito além do teto (medido:
// 18,5k contra teto de 12k). Contar a reserva faz as concessões concorrentes
// serem aditivas e pararem no teto de verdade.
let _reserved = 0;

async function sentLast24h() {
    if (Date.now() - _cache.at < CACHE_TTL_MS) return _cache.n;
    // blast_app_console* fica de fora: é o convite/acesso de quem JÁ pagou, o
    // e-mail que a gente mais precisa que chegue. Volume baixo (~1,5k/dia) e não
    // é disparo frio, então não deve competir pelo orçamento nem ser pausado.
    const r = await pool.query(`
        SELECT COUNT(*)::int AS n FROM email_dispatch_log
        WHERE status='sent' AND sent_at > NOW() - INTERVAL '24 hours'
          AND category LIKE 'blast_%'
          AND category NOT LIKE 'blast_app_console%'`);
    _cache = { at: Date.now(), n: r.rows[0]?.n || 0 };
    // A contagem fresca do banco já inclui tudo que foi concedido antes deste
    // refresh, então a reserva volta a zero para não contar em dobro.
    _reserved = 0;
    return _cache.n;
}

// ─────────────────────────────────────────────────────────────────────────
// PRIORIDADE DA COTA — a massa não pode comer o dia inteiro.
//
// O teto diário é disputado por todos os motores e quem chama budgetFor
// primeiro na janela de 60s leva o lote — ou seja, a ordem é o offset de boot,
// não o retorno. Na prática a v4 (massa) esgota o dia até meio da manhã: em
// 03/09, dos 25.193 e-mails do dia 22.188 foram da v4 e TODOS os motores
// pararam juntos às 09:52, cota zerada. O problema é que o e-mail quente paga
// muito mais: medido em 60 dias, insta-recovery US$823 e clickers US$448 por
// mil pessoas alcançadas, contra US$171 do #1 da v4. Então guardamos uma fatia
// que a massa não encosta enquanto o dia corre.
//
// Depois de MASS_RECLAIM_HOUR a massa recupera o que sobrou — o quente já teve
// o dia todo pra pegar o que precisava e cota parada é receita jogada fora.
// `blast_base_v1` entra aqui porque é massa pela definição que importa: 133 mil
// endereços frios, US$114 por mil de histórico. Sem estar na lista ela comeria a
// reserva do quente, que mede US$823 (insta-recovery) e US$448 (clickers) por
// mil — trocar isso por volume frio seria perder dinheiro fazendo mais trabalho.
// `blast_base_v1_sb` e' o braco B do A/B de assunto do degrau 1: mesma base fria,
// mesmo custo de reputacao. Precisa estar aqui explicitamente porque isMass()
// compara a etiqueta INTEIRA, nao por prefixo — fora da lista, o braco B nao
// pagaria a reserva do quente e receberia orcamento maior que o A, e o teste
// mediria teto em vez de assunto.
const MASS_LABELS = (process.env.BLAST_MASS_LABELS || 'v3,v4,insta-launch,blast_base_v1,blast_base_v1_sb,blast_base_v2,blast_base_v2_sb')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const MASS_RECLAIM_HOUR = (() => {
    const n = parseInt(process.env.BLAST_MASS_RECLAIM_HOUR ?? '21', 10);
    return Number.isFinite(n) && n >= 0 && n <= 23 ? n : 21;
})();

function isMass(label) {
    return MASS_LABELS.includes(String(label || '').toLowerCase());
}

// Reserva absoluta, limitada a 25% do teto: se o auto-ramp derrubar o teto pro
// piso (6k), uma reserva fixa de 4k travaria a massa quase inteira.
// Precedência igual à do teto: app_settings > env > 4000. Em app_settings porque
// a reserva passou a ser o que separa o frio do quente dentro do MESMO teto — com
// o degrau do frio em 30k, uma reserva de 4k deixaria 6,9k pro resto e o frio
// começaria a barrar insta, clickers e as transacionais.
function warmReserve(cap) {
    const s = parseInt(appSettings.get('blast_warm_reserve', ''), 10);
    const n = parseInt(process.env.BLAST_WARM_RESERVE ?? '4000', 10);
    const want = Number.isFinite(s) && s >= 0 ? s
        : (Number.isFinite(n) && n >= 0 ? n : 4000);
    return Math.min(want, Math.floor(cap * 0.25));
}

function inReclaimWindow() {
    // `% 24` porque hour12:false devolve "24" à meia-noite em parte das versões
    // do ICU — sem isto a janela abriria entre 00h e 01h, fora da intenção.
    const raw = parseInt(new Date().toLocaleString('en-US',
        { timeZone: TZ, hour: 'numeric', hour12: false }), 10);
    if (!Number.isFinite(raw)) return false;
    return (raw % 24) >= MASS_RECLAIM_HOUR;
}

// Quantos e-mails o driver pode pegar neste tick. 0 = pausa até o teto liberar.
// Falha de leitura libera o lote: um soluço de banco não deve parar a receita.
async function budgetFor(batch, label = 'blast') {
    try {
        // used = contagem do banco (cache 60s) + o que já foi concedido nesta
        // janela mas ainda não refletido no banco. É o que impede a corrida.
        const used = (await sentLast24h()) + _reserved;
        const cap = dailyMax();
        const reserve = isMass(label) && !inReclaimWindow() ? warmReserve(cap) : 0;
        const left = cap - reserve - used;
        if (left <= 0) {
            const motivo = reserve > 0 && used < cap
                ? `reserva do quente (${reserve})`
                : `teto do dia`;
            console.log(`[blast-guard] ${label} PAUSADO por ${motivo}: ${used}/${cap - reserve} (24h=${_cache.n} + reservado=${_reserved})`);
            return 0;
        }
        const grant = Math.min(batch, left);
        // Reserva na hora: o próximo driver na mesma janela já enxerga isto.
        _reserved += grant;
        return grant;
    } catch (e) {
        console.error(`[blast-guard] leitura do teto falhou (${e.message}) — liberando lote`);
        return batch;
    }
}

// Teto por pessoa, como cláusula reutilizável. Os drivers de admin-blast-extra
// não tinham essa checagem e vazavam envios (pior caso medido: 16 e-mails para
// a mesma pessoa em 30h, com o teto configurado em 4).
function freqCap() {
    const n = parseInt(process.env.BLAST_FREQ_CAP ?? '1', 10);
    return Number.isFinite(n) && n >= 1 && n <= 20 ? n : 1;
}

function freqWindowHours() {
    const n = parseInt(process.env.BLAST_FREQ_WINDOW_HOURS || '24', 10);
    return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
}

// Cláusula SQL: descarta quem já bateu o teto na janela. `emailCol` é a coluna
// de e-mail (já em minúsculas) da query que a recebe.
function freqCapClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM email_dispatch_log fc
        WHERE LOWER(fc.email) = ${emailCol}
          AND fc.status='sent'
          AND fc.sent_at > NOW() - INTERVAL '${freqWindowHours()} hours'
        GROUP BY LOWER(fc.email)
        HAVING COUNT(*) >= ${freqCap()}
    )`;
}

// Cláusula SQL de higiene: descarta e-mails já marcados como NÃO-enviáveis pela
// validação (ZeroBounce) no cache `email_validation`. Protege o domínio novo de
// bounce. `emailCol` é a coluna de e-mail já em minúsculas. Só age quando há
// registro ruim em cache; e-mails ainda não validados passam normalmente.
function hygieneClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM email_validation ev
        WHERE ev.email = ${emailCol}
          AND ev.sendable = false
    ) AND ${globalBlockClause(emailCol)}`;
}

// Mesma higiene da cláusula acima, mas por endereço e na HORA do envio.
//
// Por que as duas coisas existem: a cláusula de cima filtra a audiência no
// momento em que a lista é montada, e a lista é uma FOTOGRAFIA. Os drivers
// puxam a fila inteira de uma vez (o convite do console puxa 12 mil sem LIMIT)
// e os workers consomem por horas, então validação que chega no meio da corrida
// não tem efeito nenhum sobre ela.
//
// Isso não é teoria: em 05/09 o MillionVerifier gravou um lote às 06:00 e o
// disparo das 08:00 mandou pra 2.328 daqueles endereços — a lista tinha sido
// montada antes das 06:00. 37% do volume daquela hora foi pra caixa que a nossa
// própria tabela já sabia que não existia, e o bounce do dia fechou em 6,6% com
// a conta do Resend já reativada sob condição.
//
// Uma consulta indexada por destinatário é barata perto disso.
async function bloqueado(email) {
    const em = String(email || '').trim().toLowerCase();
    if (!em) return 'vazio';
    try {
        const r = await pool.query(
            `SELECT (SELECT sub_status FROM email_validation
                      WHERE email = $1 AND sendable = false LIMIT 1) AS invalido,
                    EXISTS (SELECT 1 FROM global_blocks
                             WHERE active = true AND LOWER(email) = $1) AS bloqueio`,
            [em],
        );
        const f = r.rows[0] || {};
        if (f.bloqueio) return 'blocklist';
        if (f.invalido) return `invalido:${f.invalido}`;
        return null;
    } catch (err) {
        // Falha de banco não pode travar o disparo inteiro: a cláusula da
        // audiência já filtrou o que era conhecido quando a lista foi montada.
        console.error('⚠️ blast-guard.bloqueado:', err.message);
        return null;
    }
}

// Cláusula SQL: descarta e-mails na blocklist global (`global_blocks`).
// `emailCol` é a coluna de e-mail já em minúsculas. Reutilizável em qualquer
// query de audiência, mesmo as que não usam a higiene completa.
function globalBlockClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM global_blocks gb
        WHERE gb.active = true AND gb.email IS NOT NULL
          AND LOWER(gb.email) = ${emailCol}
    )`;
}

// ─────────────────────────────────────────────────────────────────────────
// AUTO-RAMP do teto diário, guiado pela ABERTURA do dia anterior.
//
// Por que abertura (e não bounce): o bounce de blast vem por webhook do AC e
// NÃO cai no email_dispatch_log, então aqui ele seria sempre 0. Já a abertura é
// o sinal fiel de reputação — e o histórico provou que ela é inversamente ligada
// ao volume (150k–368k/dia => abertura 0,2–2%; ~7,5k/dia => 21%). Então subimos
// o teto só quando a abertura confirma que o domínio aguenta mais volume, e
// descemos na hora se ela cair. Roda 1x/dia (trava por data em TZ).
const RAMP_STEPS = (process.env.BLAST_RAMP_STEPS || '6000,12000,25000,40000,60000')
    .split(',').map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
const RAMP_UP_PCT = parseFloat(process.env.BLAST_RAMP_UP_PCT || '18');   // sobe 1 degrau se abertura ≥ isto
const RAMP_DOWN_PCT = parseFloat(process.env.BLAST_RAMP_DOWN_PCT || '10'); // desce 1 degrau se abertura < isto
const RAMP_CRASH_PCT = parseFloat(process.env.BLAST_RAMP_CRASH_PCT || '3'); // despenca pro piso se abertura < isto
// Piso de amostra ABSOLUTO, não fração do teto. A fração fazia sentido quando o
// sinal e o teto olhavam a mesma população. Com a base fria fora do sinal (ver
// maybeAutoRamp), o que sobra é o quente, que manda ~5.800/dia por limite de
// AUDIÊNCIA e não de teto — uma fração de um teto de 60k pediria 30 mil e o ramp
// ficaria mudo pra sempre. 2.000 envios já medem uma abertura de 10% com folga.
const RAMP_MIN_SENT = (() => {
    const n = parseInt(process.env.BLAST_RAMP_MIN_SENT || '2000', 10);
    return Number.isFinite(n) && n > 0 ? n : 2000;
})();

// Índice do maior degrau ≤ cap (piso 0 se cap abaixo do menor degrau).
function nearestStepIndex(cap) {
    let idx = 0;
    for (let i = 0; i < RAMP_STEPS.length; i++) if (RAMP_STEPS[i] <= cap) idx = i;
    return idx;
}

// Avalia a abertura de ONTEM e ajusta o teto em ±1 degrau (ou piso em colapso).
// Idempotente por dia: só age uma vez por data-TZ. Falha => mantém o teto.
async function maybeAutoRamp() {
    if (process.env.BLAST_RAMP_AUTO === '0') return;
    if (!RAMP_STEPS.length) return;
    try {
        const dr = await pool.query(`SELECT (now() AT TIME ZONE $1)::date::text AS today`, [TZ]);
        const todayStr = dr.rows[0].today;
        if (appSettings.get('blast_ramp_last_eval', '') === todayStr) return; // já avaliou hoje

        // Taxa de abertura da COORTE de ontem: dos e-mails que receberam blast
        // ontem, quantos abriram (evento de open em até 3 dias). Mesma população
        // que o teto controla (blast_%, exceto o acesso pago blast_app_console).
        const m = await pool.query(`
            WITH sent AS (
                SELECT DISTINCT lower(email) AS email
                FROM email_dispatch_log
                WHERE (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
                  AND status = 'sent'
                  AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'
                  -- A base fria sai do sinal pelo mesmo motivo do app_console:
                  -- população diferente, com abertura estruturalmente baixa
                  -- (1,7% medido, contra 12-25% das esteiras quentes). Com o
                  -- degrau do frio em 30k ela é ~75% do volume, e a média cai
                  -- pra 2,8-5% — abaixo dos 3% de colapso. O ramp então
                  -- despencaria o teto GLOBAL pro piso de 6k e estrangularia
                  -- justamente a v4, a insta e a clickers, que faturam US$
                  -- 451-854 por mil. O frio já tem teto próprio (baseDaily) e
                  -- portão próprio de abertura; quem manda no teto global tem
                  -- que ser a reputação do que é quente.
                  -- todas as waves da base fria saem do sinal (v1, v2, …): mesma
                  -- população importada de abertura estruturalmente baixa.
                  AND category NOT LIKE 'blast_base_%'
            ), opened AS (
                SELECT DISTINCT lower(t.email) AS email
                FROM email_tracking_events e
                JOIN email_tracking t ON t.track_id = e.track_id
                WHERE e.event_type = 'open' AND e.created_at >= now() - interval '3 days'
            )
            SELECT (SELECT count(*) FROM sent)::int AS sent,
                   (SELECT count(*) FROM sent s WHERE s.email IN (SELECT email FROM opened))::int AS opened`,
            [TZ]);
        const sent = m.rows[0].sent || 0;
        const opened = m.rows[0].opened || 0;
        const openPct = sent ? (100 * opened / sent) : 0;

        const cap = dailyMax();
        const idx = nearestStepIndex(cap);
        const minSent = RAMP_MIN_SENT;
        let newIdx = idx;
        let reason;
        if (sent < minSent) {
            reason = `sinal insuficiente (enviados ${sent} < ${minSent})`;
        } else if (openPct < RAMP_CRASH_PCT && idx > 0) {
            newIdx = 0;
            reason = `abertura ${openPct.toFixed(1)}% < ${RAMP_CRASH_PCT}% (colapso) — piso`;
        } else if (openPct >= RAMP_UP_PCT && idx < RAMP_STEPS.length - 1) {
            newIdx = idx + 1;
            reason = `abertura ${openPct.toFixed(1)}% ≥ ${RAMP_UP_PCT}% — sobe 1 degrau`;
        } else if (openPct < RAMP_DOWN_PCT && idx > 0) {
            newIdx = idx - 1;
            reason = `abertura ${openPct.toFixed(1)}% < ${RAMP_DOWN_PCT}% — desce 1 degrau`;
        } else {
            reason = `abertura ${openPct.toFixed(1)}% na faixa — mantém`;
        }

        const newCap = RAMP_STEPS[newIdx];
        await appSettings.set('blast_ramp_last_eval', todayStr);
        if (newCap !== cap) await appSettings.set('blast_daily_max', String(newCap));
        const note = `[${todayStr}] ontem: enviados=${sent} abriram=${opened} (${openPct.toFixed(1)}%). ${reason}. teto ${cap} -> ${newCap}`;
        await appSettings.set('blast_ramp_last_note', note);
        console.log(`📈 [blast-ramp] ${note}`);
    } catch (e) {
        console.error('⚠️ [blast-ramp] avaliação falhou (mantém teto):', e.message);
    }
}

// ==================== GRUPO DE CONTROLE ====================
//
// Mora aqui, e não em quem dispara, porque duas famílias de envio precisam do
// MESMO sorteio: as esteiras (email-dispatch) e os disparos de lista
// (admin-blast-*). Duas definições do mesmo sorteio é como se perde a medição:
// bastaria uma delas mudar a semente pra a mesma pessoa cair no controle de um
// lado e no envio do outro, e a comparação passaria a medir o desencontro.

// Tamanho do controle em porcento, por esteira, via
// DISPATCH_HOLDOUT_PCT_<CATEGORIA>, caindo no geral DISPATCH_HOLDOUT_PCT.
//
// Zero é o default de propósito: ligar controle é decisão de quem está medindo,
// e tirar gente do envio sem querer custa receita. As esteiras novas nascem com
// 10% porque são as que precisam PROVAR que valem — as antigas já rodam e
// ganham controle quando alguém quiser conferi-las.
const HOLDOUT_PADRAO = { price_abandon: 10, blast_cross_gram_v1: 10 };

function pctControle(categoria) {
    const especifico = process.env[`DISPATCH_HOLDOUT_PCT_${String(categoria).toUpperCase()}`];
    const bruto = especifico != null ? especifico
        : (process.env.DISPATCH_HOLDOUT_PCT != null ? process.env.DISPATCH_HOLDOUT_PCT
            : HOLDOUT_PADRAO[categoria]);
    const n = parseInt(bruto, 10);
    if (!Number.isFinite(n)) return 0;
    return Math.min(Math.max(n, 0), 50);
}

// Sorteio DETERMINÍSTICO: a mesma pessoa cai sempre do mesmo lado da mesma
// esteira. Com Math.random() ela entraria no controle hoje e no envio amanhã, e
// a comparação mediria ruído. A categoria entra na semente pra o controle de
// uma esteira não ser o mesmo grupo de pessoas da outra — senão um punhado de
// gente nunca receberia nada, e o "controle" viraria um público morto.
function emControle(email, categoria) {
    const pct = pctControle(categoria);
    if (!pct) return false;
    const chave = `${String(email || '').toLowerCase()}|${categoria}`;
    let h = 0;
    for (let i = 0; i < chave.length; i += 1) h = (h * 31 + chave.charCodeAt(i)) % 100003;
    return (h % 100) < pct;
}

// Idiomas com disparo PAUSADO (app_settings.email_paused_languages, ex.:
// "es,fr,it,de"). Existe porque as páginas de recuperação desses idiomas
// apontam pra checkouts PerfectPay desativados: cada e-mail vira clique em
// "produto indisponível" e só gasta reputação de domínio. Vazio = nada pausado.
//
// Categorias que levam pro CONSOLE (créditos/app) não dependem desses checkouts
// e seguem saindo: são as que vendem nesses idiomas.
const PAUSA_ISENTAS = /^(nudge_credits|blast_app_console|credit_refusal|upsell_refusal)/;

function idiomaPausado(language, categoria = '') {
    const lang = String(language || '').toLowerCase().slice(0, 2);
    if (!lang) return false;
    if (categoria && PAUSA_ISENTAS.test(String(categoria))) return false;
    const lista = String(appSettings.get('email_paused_languages', '') || '')
        .toLowerCase().split(/[\s,]+/).filter(Boolean);
    return lista.includes(lang);
}

module.exports = { budgetFor, sentLast24h, dailyMax, freqCap, freqWindowHours, freqCapClause, hygieneClause, bloqueado, globalBlockClause, maybeAutoRamp, warmReserve, inReclaimWindow, MASS_LABELS, MASS_RECLAIM_HOUR, emControle, pctControle, idiomaPausado };
