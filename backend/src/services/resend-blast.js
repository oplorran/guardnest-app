'use strict';

/**
 * Remetente de BLAST FRIO via Resend em domínios NOVOS que estão sendo aquecidos.
 *
 * Por que existe (separado do AC e do transacional):
 *   - AC / xaistalkers.com  -> continua o disparo frio atual (não mexemos).
 *   - Resend / xaimonitor.com -> transacional (acesso do comprador) — NÃO tocar.
 *   - AQUI: domínios NOVOS, dedicados a marketing frio, com reputação limpa,
 *     aquecidos aos poucos. Somam volume seguro sem queimar o que já funciona.
 *
 * Tudo é OCIOSO (no-op) até configurar:
 *   RESEND_BLAST_API_KEY   re_... (chave PRÓPRIA de marketing, nunca a transacional)
 *   + ao menos 1 domínio ATIVO e verificado na tabela resend_blast_domains.
 *
 * ATENÇÃO, dívida conhecida: `sendBlast` posta em /emails, que é a API
 * TRANSACIONAL do Resend. O produto de marketing deles (Broadcasts/Audiences)
 * é outro, com IP e cota separados, e nunca foi usado — a conta marcava 0 de
 * 1.000 contatos em Marketing enquanto 26.347 envios pesavam no Transacional
 * Pro, sendo que o transacional real é de ~3.300/mês. Ou seja: marketing em
 * massa entrando pelo cano do e-mail de acesso, dividindo IP e reputação. Foi
 * o que a suspensão de 4/set puniu, mais do que o volume em si. Enquanto isso
 * não migrar para /broadcasts, este módulo só deve rodar com chave e domínio
 * próprios, e é por isso que a chave não tem mais fallback.
 *
 * Aquecimento: cada domínio tem seu próprio "dia de warmup" e um teto diário
 * pela escala abaixo. O dia só avança se a ABERTURA do domínio no dia anterior
 * estiver saudável (mesma filosofia do blast-guard global). O freq-cap global
 * (email_dispatch_log) garante que ninguém receba AC + Resend no mesmo dia.
 */

const pool = require('../database');

const TZ = process.env.APP_TZ || 'America/Sao_Paulo';
const CATEGORY = 'blast_resend'; // entra no teto global e no freq-cap

// Escala BALANCEADA: ~10k/dia por domínio em ~2-3 semanas (só avança 1 passo/dia
// e apenas quando a abertura confirma). Ajustável via RESEND_WARMUP_STEPS.
const WARMUP_STEPS = (process.env.RESEND_WARMUP_STEPS ||
    '50,100,200,400,800,1500,2500,4000,6000,8000,10000')
    .split(',').map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);

const RAMP_UP_PCT = parseFloat(process.env.RESEND_WARMUP_UP_PCT || '15');    // sobe 1 passo se abertura ≥ isto
const RAMP_DOWN_PCT = parseFloat(process.env.RESEND_WARMUP_DOWN_PCT || '8');  // segura se abertura < isto
const RAMP_CRASH_PCT = parseFloat(process.env.RESEND_WARMUP_CRASH_PCT || '2'); // colapso: volta pro piso
// Bounce é o freio PRINCIPAL do aquecimento: a abertura via pixel é inflada
// (Apple MPP), então nunca subimos o teto com bounce alto, seja qual for a abertura.
const BOUNCE_HOLD_PCT = parseFloat(process.env.RESEND_WARMUP_BOUNCE_HOLD || '4');   // ≥ isto: segura (não sobe)
const BOUNCE_CRASH_PCT = parseFloat(process.env.RESEND_WARMUP_BOUNCE_CRASH || '8'); // ≥ isto: volta pro piso
// Adiamento (bounce Transient) não derruba o teto, só impede subir: ver maybeRampDomains.
const SOFT_HOLD_PCT = parseFloat(process.env.RESEND_WARMUP_SOFT_HOLD || '10');

// Disjuntores do domínio LIBERADO (sem teto). São os dois sinais que o provedor
// realmente usa pra julgar remetente, e os limites são os do mercado: acima de
// 0,3% de reclamação o Gmail passa a filtrar, e bounce definitivo alto denuncia
// lista comprada ou velha. Não limitam volume — só desligam se der ruim.
const COMPLAINT_KILL_PCT = parseFloat(process.env.RESEND_COMPLAINT_KILL || '0.3');
// 3% e não 5%: com o piso de qualidade de lista o bounce definitivo esperado é
// ~0,1%, então 3% já significa que algo quebrou. O limite anterior deixaria o
// domínio passar horas em 2,87% — que foi exatamente o que aconteceu — sem que
// nada reagisse.
const HARD_KILL_PCT = parseFloat(process.env.RESEND_HARD_BOUNCE_KILL || '3');

// A Microsoft adia quase tudo que vem de domínio remetente sem histórico, e o
// adiamento não cede sozinho enquanto o volume é baixo: o agenciagram levou 38
// adiamentos de hotmail/outlook em 238 envios e ficou preso em 50/dia. Nos
// primeiros dias o domínio aquece só no resto da base (o Gmail é 76% dela) e a
// Microsoft entra depois, quando já há reputação. Dia 0 = solta desde o começo.
const MS_RE = /@(hotmail|outlook|live|msn|passport|windowslive)\./i;
const MS_MIN_DAY = parseInt(process.env.RESEND_WARMUP_MS_MIN_DAY || '3', 10);
function isMicrosoft(email) { return MS_RE.test(String(email || '')); }
function aceitaMicrosoft(dom) {
    if (!dom) return false;
    if (dom.maturo) return true;
    return (Number.isFinite(dom.warmup_day) ? dom.warmup_day : 99) >= MS_MIN_DAY;
}

let _tableReady = false;
async function ensureTable() {
    if (_tableReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_blast_domains (
        from_email    TEXT PRIMARY KEY,
        from_name     TEXT NOT NULL DEFAULT 'ZapSpy.ai',
        active        BOOLEAN NOT NULL DEFAULT true,
        warmup_day    INTEGER NOT NULL DEFAULT 0,
        added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_ramp_eval DATE,
        last_note     TEXT
    )`).catch(() => {});
    // `liberado` = domínio fora do aquecimento: sem teto diário e sem avaliação
    // por abertura. Existe porque a escada media a coisa errada — ver
    // maybeRampDomains — e porque a separação de finalidade tornou seguro
    // soltar: marketing e transacional em domínios distintos significa que um
    // problema no marketing não derruba o e-mail de acesso do comprador.
    await pool.query(`ALTER TABLE resend_blast_domains
        ADD COLUMN IF NOT EXISTS liberado BOOLEAN NOT NULL DEFAULT false`).catch(() => {});
    // 'marketing' | 'transacional'. Só documenta a intenção no pool de blast
    // (o transacional sai por outro caminho, o resend-mailer), mas deixa a
    // separação explícita em vez de implícita em quem está cadastrado onde.
    await pool.query(`ALTER TABLE resend_blast_domains
        ADD COLUMN IF NOT EXISTS finalidade TEXT NOT NULL DEFAULT 'marketing'`).catch(() => {});
    // Registra qual domínio enviou cada e-mail — necessário pra contar o gasto
    // diário POR domínio de forma confiável (sem depender do webhook).
    await pool.query(`ALTER TABLE email_dispatch_log ADD COLUMN IF NOT EXISTS sender TEXT`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_edl_sender_sent
        ON email_dispatch_log (sender, sent_at) WHERE sender IS NOT NULL`).catch(() => {});
    _tableReady = true;
}

// Sem fallback de propósito. Em produção a chave de marketing sempre existiu e
// era diferente da transacional, então o fallback nunca chegou a rodar — mas
// bastava alguém remover a variável pro blast passar a queimar a reputação do
// e-mail que o comprador precisa receber, sem erro nenhum no log. Falhar
// fechado deixa o disparo ocioso e visível; falhar aberto é invisível.
//
// Vale ser exato sobre o que isto NÃO resolve: chave separada não separa nada
// no Resend, porque as duas postam em /emails e caem na mesma cota e no mesmo
// pool de reputação da conta. A separação real é o produto de Broadcasts, que
// nunca foi usado. Ver o cabeçalho.
let avisouChave = false;
function apiKey() {
    const marketing = (process.env.RESEND_BLAST_API_KEY || '').trim();
    if (!marketing) return '';
    // Mesma chave nos dois lugares é o fallback de volta, só que escrito à mão.
    if (marketing === (process.env.RESEND_API_KEY || '').trim()) {
        if (!avisouChave) {
            console.error('[resend-blast] RESEND_BLAST_API_KEY é igual à RESEND_API_KEY: '
                + 'marketing usaria a reputação do transacional. Disparo ocioso até separar.');
            avisouChave = true;
        }
        return '';
    }
    return marketing;
}

async function isConfigured() {
    if (!apiKey()) return false;
    try {
        await ensureTable();
        const r = await pool.query(`SELECT count(*)::int AS n FROM resend_blast_domains WHERE active`);
        return (r.rows[0]?.n || 0) > 0;
    } catch (_) { return false; }
}

/** Teto de domínio liberado. Grande o bastante pra nunca limitar, finito pra
 *  somar sem virar Infinity nas contas de orçamento. */
const SEM_TETO = 1000000;

function capForDay(day) {
    if (!WARMUP_STEPS.length) return 0;
    const idx = Math.min(Math.max(0, day | 0), WARMUP_STEPS.length - 1);
    return WARMUP_STEPS[idx];
}

// Enviados HOJE (TZ) por domínio via este caminho. Confiável: lê do dispatch log.
async function sentTodayByDomain() {
    const r = await pool.query(`
        SELECT sender AS from_email, count(*)::int AS n
        FROM email_dispatch_log
        WHERE category = $1 AND status = 'sent' AND sender IS NOT NULL
          AND (sent_at AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date
        GROUP BY sender`, [CATEGORY, TZ]).catch(() => ({ rows: [] }));
    const m = {};
    for (const row of r.rows) m[row.from_email] = row.n;
    return m;
}

// Métrica de abertura/bounce por domínio (janela), a partir dos eventos do Resend.
// Casa pelo endereço `from` gravado no evento (raw->data->>'from').
async function domainEngagement(days = 3) {
    // O Resend grava o `from` como "Nome <email@dominio>". Extraímos só o e-mail
    // (fallback pro texto todo) pra casar com from_email do pool.
    const r = await pool.query(`
        SELECT COALESCE(
                 substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)'),
                 lower(raw->'data'->>'from')
               ) AS frm,
               count(*) FILTER (WHERE event_type IN ('email.sent','email.delivered'))::int AS sent,
               count(*) FILTER (WHERE event_type = 'email.opened')::int AS opened,
               count(*) FILTER (WHERE event_type = 'email.bounced')::int AS bounced,
               count(*) FILTER (WHERE event_type = 'email.bounced'
                    AND raw->'data'->'bounce'->>'type' = 'Permanent')::int AS bounced_hard,
               -- Reclamação de spam é o único sinal que o provedor trata como
               -- veredito do destinatário, e o que de fato mata um domínio.
               -- Passou a ser coletada porque, sem teto diário, ela é o freio.
               count(*) FILTER (WHERE event_type = 'email.complained')::int AS complained
        FROM resend_events
        WHERE created_at >= now() - ($1 || ' days')::interval
          AND raw->'data'->>'from' IS NOT NULL
        GROUP BY 1`, [String(days)]).catch(() => ({ rows: [] }));
    const m = {};
    for (const row of r.rows) m[row.frm] = row;
    return m;
}

// Estado completo dos domínios (pro painel e pra decisão de envio).
async function listDomains() {
    await ensureTable();
    const [dq, sent, eng] = await Promise.all([
        pool.query(`SELECT from_email, from_name, active, warmup_day, added_at, last_ramp_eval, last_note,
                           COALESCE(liberado, false) AS liberado,
                           COALESCE(finalidade, 'marketing') AS finalidade
                    FROM resend_blast_domains ORDER BY added_at ASC`).catch(() => ({ rows: [] })),
        sentTodayByDomain(),
        domainEngagement(3),
    ]);
    return dq.rows.map((d) => {
        // Liberado não tem teto. O número grande em vez de Infinity é pra não
        // envenenar as contas de `remaining_today` que somam e comparam.
        const cap = d.liberado ? SEM_TETO : capForDay(d.warmup_day);
        const sentToday = sent[d.from_email] || 0;
        const e = eng[d.from_email.toLowerCase()] || {};
        const openPct = e.sent ? +(100 * e.opened / e.sent).toFixed(1) : null;
        const bouncePct = e.sent ? +(100 * e.bounced / e.sent).toFixed(1) : null;
        const hardPct = e.sent ? +(100 * (e.bounced_hard || 0) / e.sent).toFixed(1) : null;
        const ageDays = Math.floor((Date.now() - new Date(d.added_at).getTime()) / 86400000);
        return {
            from_email: d.from_email,
            from_name: d.from_name,
            active: d.active,
            warmup_day: d.warmup_day,
            warmup_max: WARMUP_STEPS.length - 1,
            age_days: ageDays,
            daily_cap: cap,
            sent_today: sentToday,
            remaining_today: Math.max(0, cap - sentToday),
            open_pct: openPct,
            bounce_pct: bouncePct,
            hard_bounce_pct: hardPct,
            // `maturo` libera endereço não validado e caixa Microsoft. Domínio
            // liberado conta como maduro: se não contasse, tirar o teto não
            // resolveria nada — ele teria cota infinita e recusaria quase todo
            // mundo no portão de validação (só 26,6% da plateia de recusa está
            // validada).
            maturo: d.liberado || d.warmup_day >= WARMUP_STEPS.length - 1,
            liberado: d.liberado,
            finalidade: d.finalidade,
            last_note: d.last_note || null,
        };
    });
}

// Endereço CONFIRMADO: o validador respondeu `valid`. A regra padrão do
// email-validation-store também deixa passar catch-all e unknown, o que serve
// pra domínio já estabelecido mas é veneno em domínio novo — medido no
// myperfil: 0,8% de bounce nos `valid` contra 5,8% nos `unknown`, 7x pior.
// Por isso só domínio maduro recebe endereço não confirmado (ver pickDomain).
async function isConfirmed(email) {
    const r = await pool.query(
        `SELECT 1 FROM email_validation WHERE email = lower($1) AND status = 'valid' LIMIT 1`, [email]
    ).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
}

// Piso que vale até pra domínio liberado: endereço NUNCA VALIDADO ou marcado
// `invalid` não sai, ponto. Isto não é limite de volume, é qualidade de lista.
//
// Medido nas 4 primeiras horas sem teto, no myperfil: dos 159 bounces
// definitivos, 147 vieram de 298 endereços que nunca passaram pelo validador —
// 49,3% de bounce nesse grupo, contra 0,08% nos `valid`. Ou seja, 5% da
// audiência gerava 92% do estrago e levou o domínio de ~0 a 2,87%.
//
// Barrar esse grupo devolve o bounce pro piso sem custar alcance: preserva 98%
// dos destinatários e elimina 94% dos bounces. Endereço nunca validado não é
// perdido, só precisa passar pelo validador antes de entrar num disparo.
async function temQualidadeMinima(email) {
    const r = await pool.query(
        `SELECT status FROM email_validation WHERE email = lower($1) LIMIT 1`, [email]
    ).catch(() => ({ rows: [] }));
    if (!r.rows.length) return { ok: false, motivo: 'nunca_validado' };
    if (r.rows[0].status === 'invalid') return { ok: false, motivo: 'invalid' };
    return { ok: true };
}

// Escolhe o próximo domínio com orçamento (maior sobra primeiro). null = sem budget.
// `maduroApenas` exclui os que ainda estão em aquecimento; `microsoft` exclui os
// jovens demais pra encarar hotmail/outlook.
async function pickDomain(domainsState, { maduroApenas = false, microsoft = false } = {}) {
    const list = (domainsState || await listDomains())
        .filter((d) => d.active && d.remaining_today > 0
            && (!maduroApenas || d.maturo)
            && (!microsoft || aceitaMicrosoft(d)))
        .sort((a, b) => b.remaining_today - a.remaining_today);
    return list[0] || null;
}

// Já suprimido (bounce/reclamação) alguma vez? Protege a reputação nova.
async function isSuppressed(email) {
    const r = await pool.query(
        `SELECT 1 FROM resend_suppressions WHERE email = lower($1) LIMIT 1`, [email]
    ).catch(() => ({ rows: [] }));
    return r.rows.length > 0;
}

/**
 * Envia UM e-mail de blast por um domínio em aquecimento.
 * Retorna { sent, via?, id?, from?, reason? }. Não lança — falha vira reason.
 */
async function sendBlast({ to, subject, html, text, language = null, emailNum = 1, replyTo, domainsState, forceDomain, category = CATEGORY, headers, batchId = null }) {
    const key = apiKey();
    if (!key) return { sent: false, reason: 'not_configured' };
    if (require('./blast-guard').idiomaPausado(language, category)) return { sent: false, reason: 'lang_paused' };
    if (await isSuppressed(to)) return { sent: false, reason: 'suppressed' };

    // Endereço não confirmado só sai por domínio maduro — ver isConfirmed.
    // Piso de qualidade antes de qualquer coisa: vale inclusive pro domínio
    // liberado, porque tirar o teto de envio não é motivo pra aceitar endereço
    // que nunca foi checado (ver temQualidadeMinima).
    const qual = await temQualidadeMinima(to);
    if (!qual.ok) return { sent: false, reason: qual.motivo };

    const confirmado = await isConfirmed(to);
    const ms = isMicrosoft(to);

    // forceDomain: o chamador já escolheu o domínio (controle de teto local, sem
    // corrida). Precisa ter { from_email, from_name }. Senão, escolha automática.
    const dom = (forceDomain && forceDomain.from_email)
        ? forceDomain
        : await pickDomain(domainsState, { maduroApenas: !confirmado, microsoft: ms });
    if (!dom) return { sent: false, reason: confirmado ? 'no_domain_budget' : 'sem_dominio_maduro' };
    if (!confirmado && dom.maturo === false) return { sent: false, reason: 'aquecimento_exige_confirmado' };
    if (ms && !aceitaMicrosoft(dom)) return { sent: false, reason: 'aquecimento_sem_microsoft' };

    const payload = JSON.stringify({
        from: `${dom.from_name} <${dom.from_email}>`,
        to: [to],
        subject,
        html,
        text: text || undefined,
        reply_to: replyTo || 'suportwhatsdetect@gmail.com',
        // Cabeçalhos extras (ex.: List-Unsubscribe / -Post pro opt-out
        // de 1 clique que Gmail e Yahoo exigem em envio em massa).
        headers: (headers && Object.keys(headers).length) ? headers : undefined,
    });

    // O Resend limita requisições por segundo, e sem teto diário o blast passou
    // a bater nesse limite: 229 tentativas em 22 segundos (~10/s) devolveram 29
    // falhas, 12,7% do lote. Eram envios simplesmente perdidos, porque uma
    // recusa por excesso de velocidade é temporária e não tinha nova tentativa —
    // e o motivo nem aparecia no log, o que escondeu o problema.
    let httpOk = false, id = null, detail = null, status429 = false;
    for (let tentativa = 1; tentativa <= 4; tentativa++) {
        try {
            const r = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
                body: payload,
            });
            const body = await r.json().catch(() => ({}));
            httpOk = r.ok;
            id = body?.id || null;
            if (httpOk) break;
            detail = (body?.message || JSON.stringify(body)).slice(0, 200);
            status429 = r.status === 429 || /rate|too many/i.test(detail || '');
            // Só insiste no que é temporário. Erro de conteúdo ou de domínio não
            // melhora repetindo — repetir só queima cota e atrasa o lote.
            if (!status429 && r.status < 500) break;
        } catch (e) {
            detail = e.message;
            status429 = false;
        }
        if (tentativa < 4) await new Promise(r => setTimeout(r, 500 * tentativa));
    }
    if (!httpOk) {
        console.log(`📮 [resend-blast] ${to} falhou: ${detail || 's/ detalhe'}${status429 ? ' (limite de taxa)' : ''}`);
        return { sent: false, reason: 'resend_http', detail, from: dom.from_email };
    }

    // Loga no dispatch log (entra no teto global + freq-cap; `sender` conta o gasto do domínio).
    //
    // `batch_id` grava o lote quando o chamador informa. O blast frio não
    // informava, e por isso os 14.299 envios de 03/09 ficaram como uma massa
    // única sem lote no log — impossível dizer de qual disparo vieram sem ler
    // código. Rastrear o lote é o mínimo pra investigar um pico depois.
    await pool.queryRetry(`
        INSERT INTO email_dispatch_log (email, category, language, email_num, status, sender, batch_id, dispatched_at, sent_at)
        VALUES (lower($1), $2, $3, $4, 'sent', $5, $6, NOW(), NOW())
        ON CONFLICT (email, category, language, email_num)
        DO UPDATE SET status='sent', sender=$5, batch_id=COALESCE($6, email_dispatch_log.batch_id), sent_at=NOW()
    `, [to, category, language, emailNum, dom.from_email, batchId]).catch(() => {});

    return { sent: true, via: 'resend_blast', id, from: dom.from_email };
}

// Orçamento TOTAL disponível hoje (soma das sobras por domínio ativo).
async function totalRemainingToday(domainsState) {
    const list = domainsState || await listDomains();
    return list.filter((d) => d.active).reduce((s, d) => s + d.remaining_today, 0);
}

// ─────────────────────────────────────────────────────────────────────────
// Ramp diário POR domínio: avança 1 passo se a abertura de ontem ≥ RAMP_UP,
// segura se < RAMP_DOWN, e volta ao piso em colapso. Idempotente por dia.
async function maybeRampDomains() {
    if (process.env.RESEND_WARMUP_AUTO === '0') return;
    try {
        await ensureTable();
        const dr = await pool.query(`SELECT (now() AT TIME ZONE $1)::date::text AS today`, [TZ]);
        const todayStr = dr.rows[0].today;
        const eng = await domainEngagement(2); // ontem+hoje; abertura recente do domínio
        const doms = await pool.query(
            `SELECT from_email, warmup_day, last_ramp_eval, COALESCE(liberado,false) AS liberado
             FROM resend_blast_domains WHERE active`
        ).catch(() => ({ rows: [] }));

        for (const d of doms.rows) {
            const le = d.last_ramp_eval ? new Date(d.last_ramp_eval).toISOString().slice(0, 10) : null;
            if (le === todayStr) continue; // já avaliou hoje
            const e = eng[d.from_email.toLowerCase()] || {};
            const sent = e.sent || 0;
            const openPct = sent ? (100 * e.opened / sent) : 0;

            // ── Domínio liberado: sem teto, e a abertura não decide nada ──
            //
            // A escada usava abertura como portão, e abertura mede QUEM recebeu,
            // não a saúde do domínio: a mesma reputação impecável entrega 44%
            // de abertura em lead da semana e 2,6% em lead de 45 dias. O
            // resultado era o domínio ser punido pela idade da lista. O
            // myperfil chegou ao dia 4, mandou ~800/dia de base fria a 2% de
            // abertura e voltou ao piso de 50 — com 0 bounce definitivo, 0
            // reclamação e 99% de entrega. Nada nesses números justificava.
            //
            // Aqui o freio é o que o provedor de fato usa pra julgar: bounce
            // definitivo (endereço que não existe) e reclamação de spam. Se
            // qualquer um estourar, o domínio sai do ar e o tráfego volta pra
            // AC sozinho. Isso é seguro porque marketing e transacional estão
            // em domínios separados — derrubar um de marketing não afeta o
            // e-mail de acesso do comprador, que sai pelo xaimonitor.
            if (d.liberado) {
                const hard = e.bounced_hard || 0;
                const compl = e.complained || 0;
                const hardPct = sent ? (100 * hard / sent) : 0;
                const complPct = sent ? (100 * compl / sent) : 0;
                let desativar = false;
                let motivo;
                if (sent < 30) {
                    motivo = `liberado, sinal fraco (env=${sent}) — sem teto`;
                } else if (complPct >= COMPLAINT_KILL_PCT) {
                    desativar = true;
                    motivo = `RECLAMAÇÃO ${complPct.toFixed(2)}% ≥ ${COMPLAINT_KILL_PCT}% — domínio fora do ar`;
                } else if (hardPct >= HARD_KILL_PCT) {
                    desativar = true;
                    motivo = `bounce definitivo ${hardPct.toFixed(1)}% ≥ ${HARD_KILL_PCT}% — domínio fora do ar`;
                } else {
                    motivo = `liberado, sem teto (bounce def. ${hardPct.toFixed(1)}%, reclamação ${complPct.toFixed(2)}%)`;
                }
                const nota = `[${todayStr}] env=${sent} abriu=${e.opened || 0} (${openPct.toFixed(1)}%) `
                    + `bounce_def=${hard} reclamação=${compl}. ${motivo}`;
                await pool.query(
                    `UPDATE resend_blast_domains
                     SET last_ramp_eval=$2, last_note=$3${desativar ? ', active=false' : ''}
                     WHERE from_email=$1`,
                    [d.from_email, todayStr, nota]
                ).catch(() => {});
                console.log(`${desativar ? '🛑' : '📈'} [resend-warmup] ${d.from_email}: ${nota}`);
                continue;
            }
            // Bounce DEFINITIVO (Permanent) é o que machuca reputação: endereço
            // que não existe. O adiamento (Transient) é o provedor dizendo "tenta
            // depois" — típico da Microsoft com domínio novo, e some sozinho com
            // histórico de envio. Somar os dois derruba o teto pra 50/dia e o
            // domínio nunca constrói histórico: foi o que travou o agenciagram no
            // dia 0 com "22% de bounce" sendo 41 de 42 apenas adiamentos, 38 deles
            // de hotmail/outlook, em endereços que o validador aprovou.
            const bouncePct = sent ? (100 * (e.bounced_hard || 0) / sent) : 0;
            const adiadoPct = sent ? (100 * ((e.bounced || 0) - (e.bounced_hard || 0)) / sent) : 0;

            let day = d.warmup_day;
            let reason;
            const maxIdx = WARMUP_STEPS.length - 1;
            // Ordem de prioridade: BOUNCE manda (sinal confiável) > abertura (inflada).
            if (sent < 30) {
                // Sinal fraco (pouco envio): SEGURA no teto atual. Subir sem ter
                // provado entrega+abertura no nível de hoje é o que queima domínio
                // novo (foi o que estourou o dia 0->1 sem envio). Só avança quando
                // houver volume real com bounce baixo e abertura ok (ramos abaixo).
                reason = `sinal fraco (env=${sent}) — mantém (aguarda sinal real)`;
            } else if (bouncePct >= BOUNCE_CRASH_PCT && day > 0) {
                day = 0; reason = `bounce ${bouncePct.toFixed(1)}% ≥ ${BOUNCE_CRASH_PCT}% (colapso) — piso`;
            } else if (bouncePct >= BOUNCE_HOLD_PCT) {
                if (day > 0) day = day - 1;
                reason = `bounce ${bouncePct.toFixed(1)}% ≥ ${BOUNCE_HOLD_PCT}% — recua/segura`;
            } else if (adiadoPct >= SOFT_HOLD_PCT) {
                reason = `adiamento ${adiadoPct.toFixed(1)}% ≥ ${SOFT_HOLD_PCT}% — mantém teto (provedor pedindo calma, não é lista ruim)`;
            } else if (openPct < RAMP_CRASH_PCT && day > 0) {
                day = 0; reason = `abertura ${openPct.toFixed(1)}% < ${RAMP_CRASH_PCT}% (colapso) — piso`;
            } else if (openPct >= RAMP_UP_PCT && day < maxIdx) {
                day = day + 1; reason = `bounce ${bouncePct.toFixed(1)}% ok + abertura ${openPct.toFixed(1)}% ≥ ${RAMP_UP_PCT}% — sobe 1 passo`;
            } else if (openPct < RAMP_DOWN_PCT && day > 0) {
                reason = `abertura ${openPct.toFixed(1)}% < ${RAMP_DOWN_PCT}% — segura`;
            } else {
                reason = `abertura ${openPct.toFixed(1)}% na faixa — mantém`;
            }
            const note = `[${todayStr}] env=${sent} abriu=${e.opened || 0} (${openPct.toFixed(1)}%) bounce=${(e.bounced_hard || 0)} (${bouncePct.toFixed(1)}%) adiado=${(e.bounced || 0) - (e.bounced_hard || 0)} (${adiadoPct.toFixed(1)}%). ${reason}. dia ${d.warmup_day}->${day} (teto ${capForDay(day)})`;
            await pool.query(
                `UPDATE resend_blast_domains SET warmup_day=$2, last_ramp_eval=$3, last_note=$4 WHERE from_email=$1`,
                [d.from_email, day, todayStr, note]
            ).catch(() => {});
            console.log(`📈 [resend-warmup] ${d.from_email}: ${note}`);
        }
    } catch (e) {
        console.error('⚠️ [resend-warmup] avaliação falhou:', e.message);
    }
}

async function addDomain({ from_email, from_name }) {
    await ensureTable();
    const email = String(from_email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('from_email inválido');
    await pool.query(
        `INSERT INTO resend_blast_domains (from_email, from_name, active, warmup_day, added_at)
         VALUES ($1, $2, true, 0, now())
         ON CONFLICT (from_email) DO UPDATE SET from_name=EXCLUDED.from_name`,
        [email, String(from_name || 'ZapSpy.ai').trim()]
    );
    return { from_email: email };
}

async function setDomainActive(from_email, active) {
    await ensureTable();
    await pool.query(`UPDATE resend_blast_domains SET active=$2 WHERE from_email=lower($1)`,
        [String(from_email || '').trim(), !!active]);
}

module.exports = {
    CATEGORY, WARMUP_STEPS,
    ensureTable, isConfigured, listDomains, pickDomain, sendBlast, isConfirmed,
    temQualidadeMinima,
    isMicrosoft, aceitaMicrosoft,
    totalRemainingToday, maybeRampDomains, addDomain, setDomainActive,
    capForDay,
};
