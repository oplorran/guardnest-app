const express = require('express');
const router = express.Router();
const pool = require('../database');
const blastGuard = require('../services/blast-guard');
const { authenticateToken } = require('../middleware');

const TZ = 'America/Sao_Paulo';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;

// Postbacks dos upsells de crédito cu1–cu7 (família "Console Boost").
//
// IMPORTANTE: o postback da PerfectPay NÃO traz o código de checkout (PPU…) que
// está no link do upsell. Ele traz `plan.code` (PPL…) e `product.code` (PPP…).
// Então o casamento é por NOME ("console boost") e/ou pelos códigos PPL/PPP
// reais de cada passo — preencha CU_STEP_CODES abaixo assim que tiver os códigos
// (um postback real revela `plan.code`/`product.code`). Enquanto vazio, casamos
// só pelo nome do plano/produto.
//
// Códigos de PRODUTO (PPP…) reais de cada passo — o postback traz product.code.
const CU_STEP_CODES = {
    cu1: ['PPPBFB5D'], // Console Boost — Extra Credits
    cu2: ['PPPBFB5E'], // Console Boost — Full Dossier
    cu3: ['PPPBFB5F'], // Console Boost — Instant Queue
    cu4: ['PPPBFB5G'], // Console Boost — Stealth Run
    cu5: ['PPPBFB5H'], // Console Boost — Live Alerts
    cu6: ['PPPBFB5I'], // Console Boost — Second Target
    cu7: ['PPPBFB5J'], // Console Boost — LIA Unlimited
};

// Cliques de blast (coorte pequena, ~milhares) das últimas 2 semanas. Usado na
// atribuição CAUSAL de receita: a pessoa clicou no link do blast e comprou em
// até 7 dias. Materializado como CTE e cruzado por JOIN (rápido) — nada de tabela
// gigante de envios nem "recebeu" (que é só sobreposição de alcance, confunde).
const CLK_CTE = `clk AS (
    SELECT DISTINCT lower(et.email) AS email, e.created_at AS t
    FROM email_tracking_events e JOIN email_tracking et ON et.track_id = e.track_id
    WHERE e.event_type = 'click' AND e.created_at >= now() - interval '14 days'
      AND et.email IS NOT NULL
)`;

const _cuAllCodes = Object.values(CU_STEP_CODES).flat();
const _cuCodeRe = _cuAllCodes.length ? _cuAllCodes.map((s) => String(s).toUpperCase()).join('|') : null;

// Só o corpo cru completo do webhook (tem plan.name, sale_status_enum_key,
// currency_enum_key, sale_amount e code). A linha resumida "credit_upsell" é
// achatada e não tem esses campos — por isso a excluímos.
const CU_MATCH = `content_type = 'perfectpay_webhook' AND (
    body->'plan'->>'name' ILIKE '%console boost%'
    OR body->'product'->>'name' ILIKE '%console boost%'${_cuCodeRe ? `
    OR body::text ~* '${_cuCodeRe}'` : ''}
)`;

// Mapeia o passo cuN a partir dos códigos PPL/PPP (quando cadastrados).
// Sem códigos ainda: retorna NULL (o "pago por passo" fica 0 até cadastrar).
const _cuStepWhens = Object.entries(CU_STEP_CODES)
    .filter(([, codes]) => Array.isArray(codes) && codes.length)
    .map(([step, codes]) => `    WHEN body::text ~* '${codes.map((s) => String(s).toUpperCase()).join('|')}' THEN '${step}'`);
const CU_STEP_CASE = _cuStepWhens.length
    ? `CASE\n${_cuStepWhens.join('\n')}\n    ELSE NULL\nEND`
    : 'NULL::text';

// Cache simples em memória: as queries são pesadas (varredura de transactions/funnel_events),
// então servimos o mesmo snapshot por CACHE_TTL_MS mesmo com vários admins/polling abertos.
const CACHE_TTL_MS = 60 * 1000;
// Depois do TTL o snapshot vira "velho, mas serve": entregamos ele na hora e
// recalculamos atrás. Métrica de acompanhamento com 5 min de atraso é infinitamente
// melhor que tela de spinner — que era o que o painel mostrava quando o pool
// estava disputado.
const STALE_MAX_MS = 30 * 60 * 1000;
let cache = { at: 0, data: null };
// Single-flight: vários admins (ou o polling da própria página) não disparam 13
// queries cada um. Quem chega no meio pega a mesma promessa.
let emVoo = null;

// Uma revalidação que falhou em parte não deve piorar o que já era bom: onde a
// query nova deu erro, mantemos o valor do snapshot anterior e dizemos quais
// blocos vieram de trás.
function mesclarComAnterior(novo, anterior) {
    if (!anterior) return novo;
    const out = { ...novo };
    const doAnterior = [];
    for (const [k, v] of Object.entries(novo)) {
        const falhou = v && !Array.isArray(v) && v.error;
        const anteriorServe = anterior[k] && !(anterior[k].error);
        if (falhou && anteriorServe) {
            out[k] = anterior[k];
            doAnterior.push(k);
        }
    }
    if (doAnterior.length) out.blocosDoSnapshotAnterior = doAnterior;
    return out;
}

function revalidar() {
    if (emVoo) return emVoo;
    const anterior = cache.data;
    emVoo = buildDailyMetrics()
        .then((novo) => {
            const data = mesclarComAnterior(novo, anterior);
            cache = { at: Date.now(), data };
            return data;
        })
        .finally(() => { emVoo = null; });
    return emVoo;
}

// Prazo máximo da montagem inteira. O pool tem statement_timeout de 20s por
// query e são 13 queries em série, então sem um teto global a requisição podia
// ficar minutos no ar — e o painel não tem nada pra mostrar enquanto isso.
const ORCAMENTO_MS = 25 * 1000;

async function buildDailyMetrics() {
    const out = {};
    const prazo = Date.now() + ORCAMENTO_MS;
    const one = async (key, sql, params = []) => {
        if (Date.now() >= prazo) {
            out[key] = { error: 'orçamento de tempo esgotado antes desta query' };
            return;
        }
        try {
            // pool.query, NÃO queryRetry. Aqui o retry era veneno: o
            // isRetryable() do database.js trata "timeout exceeded" e "connection
            // timeout" como transitórios, então uma query que estourava os 20s
            // virava 3 tentativas. Com 13 queries em série e o pool de 10 conexões
            // disputado pelos motores de disparo, o pior caso passava de meia hora
            // — era isso que deixava a página presa em "Carregando..." pra sempre.
            // Métrica de painel é read-only e recalculável: falhar rápido e mostrar
            // o resto vale mais que insistir.
            const r = await pool.query(sql, params);
            out[key] = r.rows;
        } catch (e) {
            out[key] = { error: e.message };
        }
    };

    // 1) Compradores do front (1ª compra aprovada) por dia + estado do coorte (conta / recarga)
    await one('buyers', `
        WITH buyers AS (
            SELECT lower(email) AS email, MIN(created_at) AS first_buy
            FROM transactions WHERE ${APPROVED_TX} AND email IS NOT NULL
            GROUP BY lower(email)
        ),
        signup AS (SELECT DISTINCT lower(email) AS email FROM zapspy_users),
        rech AS (SELECT DISTINCT lower(email) AS email FROM zapspy_recharges WHERE status='approved')
        SELECT (b.first_buy AT TIME ZONE '${TZ}')::date::text AS day,
                     count(*)::int AS buyers,
                     count(*) FILTER (WHERE EXISTS (SELECT 1 FROM signup s WHERE s.email=b.email))::int AS signed,
                     count(*) FILTER (WHERE EXISTS (SELECT 1 FROM rech r WHERE r.email=b.email))::int AS recharged
        FROM buyers b
        WHERE (b.first_buy AT TIME ZONE '${TZ}')::date >= (now() AT TIME ZONE '${TZ}')::date - 14
        GROUP BY 1 ORDER BY 1`);

    // 2) Contas novas por dia
    await one('signups', `
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day, count(*)::int AS n
        FROM zapspy_users
        WHERE created_at >= now() - interval '15 days'
        GROUP BY 1 ORDER BY 1`);

    // 3) Recargas aprovadas por dia
    await one('recharges', `
        SELECT (approved_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(*)::int AS n,
                     count(*) FILTER (WHERE package_id='p1')::int AS p1,
                     count(*) FILTER (WHERE package_id='p2')::int AS p2,
                     count(*) FILTER (WHERE package_id IN ('p3','p4','p5'))::int AS p345,
                     round(coalesce(sum(amount_cents) FILTER (WHERE upper(currency)='USD'),0)/100.0,2)::float AS usd,
                     round(coalesce(sum(amount_cents) FILTER (WHERE upper(currency)='EUR'),0)/100.0,2)::float AS eur,
                     round(coalesce(sum(amount_cents) FILTER (WHERE upper(currency)='BRL'),0)/100.0,2)::float AS brl
        FROM zapspy_recharges
        WHERE status='approved' AND approved_at >= now() - interval '15 days'
        GROUP BY 1 ORDER BY 1`);

    // 4) Checkout de recarga: aberto (created_at) vs pago, mesmo coorte
    await one('opens', `
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(*)::int AS opened,
                     count(*) FILTER (WHERE status='approved')::int AS approved
        FROM zapspy_recharges
        WHERE created_at >= now() - interval '15 days'
        GROUP BY 1 ORDER BY 1`);

    // 5) Resend por dia
    await one('resend', `
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(*) FILTER (WHERE event_type='email.sent')::int AS sent,
                     count(*) FILTER (WHERE event_type='email.delivered')::int AS delivered,
                     count(*) FILTER (WHERE event_type='email.bounced')::int AS bounced,
                     count(*) FILTER (WHERE event_type='email.opened')::int AS opened,
                     count(*) FILTER (WHERE event_type='email.complained')::int AS complained
        FROM resend_events
        WHERE created_at >= now() - interval '15 days'
        GROUP BY 1 ORDER BY 1`);

    // 6) Upsell de créditos cu1–cu7 por dia (páginas /credits-*/upsell/cuN)
    //    SÓ COMPRADOR REAL: contamos apenas visitantes que em algum momento
    //    aterrissaram num cu com ppayId (venda PerfectPay concluída). Isso exclui
    //    o ruído — aberturas de e-mail blast, scanners de link e navegação direta
    //    caem no cu sem ppayId e não podem gerar cobrança, então não devem inflar
    //    view/accept/decline.
    await one('cu_daily', `
        WITH buyers AS (
            SELECT DISTINCT visitor_id FROM funnel_events
            WHERE created_at >= now() - interval '15 days'
                AND page LIKE '%/upsell/cu%'
                AND metadata->>'url' ILIKE '%ppayid=%'
        )
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(DISTINCT visitor_id) FILTER (WHERE event LIKE '%_view')::int AS viewers,
                     count(*) FILTER (WHERE event LIKE '%accepted%')::int AS accepted,
                     count(*) FILTER (WHERE event LIKE '%declin%')::int AS declined
        FROM funnel_events
        WHERE created_at >= now() - interval '15 days' AND page LIKE '%/upsell/cu%'
            AND visitor_id IN (SELECT visitor_id FROM buyers)
        GROUP BY 1 ORDER BY 1`);

    // 7) Upsell de créditos por passo (janela de 20 dias) + venda aprovada/receita
    //    (paga vem de postback_logs, casada pelo código de checkout → passo)
    await one('cu_by_step', `
        WITH buyers AS (
            SELECT DISTINCT visitor_id FROM funnel_events
            WHERE created_at >= now() - interval '20 days'
                AND page LIKE '%/upsell/cu%'
                AND metadata->>'url' ILIKE '%ppayid=%'
        ),
        ev AS (
            SELECT substring(page from '/upsell/(cu[0-9])') AS step,
                         count(DISTINCT visitor_id) FILTER (WHERE event LIKE '%_view')::int AS viewers,
                         count(*) FILTER (WHERE event LIKE '%accepted%')::int AS accepted,
                         count(*) FILTER (WHERE event LIKE '%declin%')::int AS declined
            FROM funnel_events
            WHERE created_at >= now() - interval '20 days' AND page LIKE '%/upsell/cu%'
                AND visitor_id IN (SELECT visitor_id FROM buyers)
            GROUP BY 1
        ),
        paid AS (
            SELECT step, count(*)::int AS paid, round(coalesce(sum(amount),0),2)::float AS revenue
            FROM (
                SELECT DISTINCT ON (body->>'code')
                             ${CU_STEP_CASE} AS step,
                             NULLIF(body->>'sale_amount','')::numeric AS amount
                FROM postback_logs
                WHERE created_at >= now() - interval '20 days'
                    AND lower(coalesce(body->>'sale_status_enum_key','')) = 'approved'
                    AND ${CU_MATCH}
                ORDER BY body->>'code', created_at DESC
            ) x WHERE step IS NOT NULL
            GROUP BY step
        )
        SELECT ev.step, ev.viewers, ev.accepted, ev.declined,
                     coalesce(p.paid,0)::int AS paid, coalesce(p.revenue,0)::float AS revenue
        FROM ev LEFT JOIN paid p USING (step)
        ORDER BY ev.step`);

    // 7b) Vendas aprovadas dos cu1–cu7 por dia + receita por moeda
    //     (deduplicado pelo código de venda; prioriza o registro 'approved')
    await one('cu_sales', `
        WITH cu AS (
            SELECT DISTINCT ON (body->>'code')
                         (created_at AT TIME ZONE '${TZ}')::date AS day,
                         lower(coalesce(body->>'sale_status_enum_key','')) AS status,
                         NULLIF(body->>'sale_amount','')::numeric AS amount,
                         upper(coalesce(body->>'currency_enum_key', body->>'currency_paid','')) AS cur
            FROM postback_logs
            WHERE created_at >= now() - interval '15 days' AND ${CU_MATCH}
            ORDER BY body->>'code',
                             (lower(coalesce(body->>'sale_status_enum_key',''))='approved') DESC,
                             created_at DESC
        )
        SELECT day::text AS day,
                     count(*) FILTER (WHERE status='approved')::int AS approved,
                     round(coalesce(sum(amount) FILTER (WHERE status='approved' AND cur='USD'),0),2)::float AS usd,
                     round(coalesce(sum(amount) FILTER (WHERE status='approved' AND cur='EUR'),0),2)::float AS eur,
                     round(coalesce(sum(amount) FILTER (WHERE status='approved' AND cur IN ('BRL','REAL')),0),2)::float AS brl
        FROM cu GROUP BY day ORDER BY day`);

    // 8) Beacon de landing (e-mail de acesso → abriu o console) por dia
    await one('landing', `
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(*)::int AS landings,
                     count(DISTINCT lower(email))::int AS emails
        FROM zapspy_access_landings
        WHERE created_at >= now() - interval '15 days'
        GROUP BY 1 ORDER BY 1`);

    // 8b) Receita atribuída a CLIQUE de blast, por dia (front + recarga). Só o
    //     sinal causal: comprou até 7 dias depois de clicar num link de blast.
    await one('email_attr_front', `
        WITH ${CLK_CTE},
        tx AS (
            SELECT id, lower(email) AS email, created_at AS t,
                   coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0) AS val
            FROM transactions
            WHERE ${APPROVED_TX} AND email IS NOT NULL AND created_at >= now() - interval '8 days'
        ),
        clicked AS (
            SELECT DISTINCT tx.id FROM tx JOIN clk ON clk.email = tx.email
              AND clk.t >= tx.t - interval '7 days' AND clk.t <= tx.t
        )
        SELECT (t AT TIME ZONE '${TZ}')::date::text AS day,
               round(sum(val),2)::float AS total,
               round(coalesce(sum(val) FILTER (WHERE id IN (SELECT id FROM clicked)),0),2)::float AS click
        FROM tx GROUP BY 1 ORDER BY 1`);

    await one('email_attr_rech', `
        WITH ${CLK_CTE},
        rc AS (
            SELECT id, lower(email) AS email, approved_at AS t, amount_cents/100.0 AS val
            FROM zapspy_recharges
            WHERE status='approved' AND email IS NOT NULL AND approved_at >= now() - interval '8 days'
        ),
        clicked AS (
            SELECT DISTINCT rc.id FROM rc JOIN clk ON clk.email = rc.email
              AND clk.t >= rc.t - interval '7 days' AND clk.t <= rc.t
        )
        SELECT (t AT TIME ZONE '${TZ}')::date::text AS day,
               round(sum(val),2)::float AS total,
               round(coalesce(sum(val) FILTER (WHERE id IN (SELECT id FROM clicked)),0),2)::float AS click
        FROM rc GROUP BY 1 ORDER BY 1`);

    // 9) Auto-ramp do teto diário de blast: teto efetivo, última decisão e uso
    //    na janela de 24h (o guard pausa quando sent24h atinge o teto).
    try {
        // pool.query pelo mesmo motivo do one(): sem retry, pra não multiplicar
        // timeout por 3 e estourar o prazo da requisição.
        const s = await pool.query(
            `SELECT key, value FROM app_settings WHERE key IN ('blast_ramp_last_eval','blast_ramp_last_note')`);
        const kv = {};
        for (const r of s.rows) kv[r.key] = r.value;
        const u = await pool.query(`
            SELECT
                (SELECT count(*)::int FROM email_dispatch_log
                    WHERE status='sent' AND category LIKE 'blast_%'
                      AND category NOT LIKE 'blast_app_console%'
                      AND sent_at > now() - interval '24 hours') AS sent_24h,
                (SELECT count(*)::int FROM email_dispatch_log
                    WHERE status='sent' AND category LIKE 'blast_%'
                      AND category NOT LIKE 'blast_app_console%'
                      AND (sent_at AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date) AS sent_today`);
        out.blast_ramp = {
            cap: blastGuard.dailyMax(),
            steps: (process.env.BLAST_RAMP_STEPS || '6000,12000,25000,40000,60000')
                .split(',').map((x) => parseInt(x.trim(), 10)).filter((n) => Number.isFinite(n)),
            auto: process.env.BLAST_RAMP_AUTO !== '0',
            lastEval: kv['blast_ramp_last_eval'] || null,
            lastNote: kv['blast_ramp_last_note'] || null,
            sent24h: u.rows[0].sent_24h,
            sentToday: u.rows[0].sent_today,
            // Reserva de cota dos motores quentes: quanto do teto a massa (v3/v4/
            // insta-launch) não encosta antes da hora de recuperação. Sem isto a
            // v4 esgotava o dia até meio da manhã e o e-mail que paga mais ficava
            // sem cota — ver blast-guard.
            warmReserve: blastGuard.warmReserve(blastGuard.dailyMax()),
            massLabels: blastGuard.MASS_LABELS,
            massReclaimHour: blastGuard.MASS_RECLAIM_HOUR,
            massReclaiming: blastGuard.inReclaimWindow(),
        };
    } catch (e) {
        out.blast_ramp = { error: e.message };
    }

    return { success: true, tz: TZ, generatedAt: new Date().toISOString(), ...out };
}

router.get('/api/admin/daily-metrics', authenticateToken, async (req, res) => {
    const force = req.query.force === '1';
    const idade = Date.now() - cache.at;

    // Dentro do TTL: resposta imediata.
    if (!force && cache.data && idade < CACHE_TTL_MS) {
        return res.json({ ...cache.data, cached: true, ageMs: idade });
    }

    // Fora do TTL, mas com snapshot utilizável: entrega agora e recalcula atrás.
    // É isto que garante que a página SEMPRE pinta — o caminho lento deixa de
    // ficar na frente do usuário.
    if (!force && cache.data && idade < STALE_MAX_MS) {
        revalidar().catch(() => {});
        return res.json({ ...cache.data, cached: true, stale: true, ageMs: idade });
    }

    // Sem nada em cache (primeiro acesso ou depois de um deploy): aí não tem
    // alternativa, espera — mas agora com prazo de ORCAMENTO_MS e sem retry.
    try {
        const data = await revalidar();
        res.json({ ...data, cached: false, ageMs: 0 });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
