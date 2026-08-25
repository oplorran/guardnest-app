const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');

const TZ = 'America/Sao_Paulo';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;

// Postbacks dos upsells de crédito cu1–cu7 (família "Console Boost").
// Casamos por nome do plano/produto OU pelos códigos de checkout novos que
// possam aparecer em qualquer lugar do corpo do postback.
const CU_MATCH = `(
    body->'plan'->>'name' ILIKE '%console boost%'
    OR body->'product'->>'name' ILIKE '%console boost%'
    OR body::text ~* 'PPU38CQFJNK|PPU38CQFJNM|PPU38CQFJNP|PPU38CQFJNR|PPU38CQFJNT|PPU38CQFJO0|PPU38CQFJO2'
)`;

// Mapeia o código de checkout (quando presente no corpo) para o passo cuN.
const CU_STEP_CASE = `CASE
    WHEN body::text ~* 'PPU38CQFJNK' THEN 'cu1'
    WHEN body::text ~* 'PPU38CQFJNM' THEN 'cu2'
    WHEN body::text ~* 'PPU38CQFJNP' THEN 'cu3'
    WHEN body::text ~* 'PPU38CQFJNR' THEN 'cu4'
    WHEN body::text ~* 'PPU38CQFJNT' THEN 'cu5'
    WHEN body::text ~* 'PPU38CQFJO0' THEN 'cu6'
    WHEN body::text ~* 'PPU38CQFJO2' THEN 'cu7'
END`;

// Cache simples em memória: as queries são pesadas (varredura de transactions/funnel_events),
// então servimos o mesmo snapshot por CACHE_TTL_MS mesmo com vários admins/polling abertos.
const CACHE_TTL_MS = 60 * 1000;
let cache = { at: 0, data: null };

async function buildDailyMetrics() {
    const out = {};
    const one = async (key, sql, params = []) => {
        try {
            const r = await pool.queryRetry(sql, params);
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
    await one('cu_daily', `
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                     count(DISTINCT visitor_id) FILTER (WHERE event LIKE '%_view')::int AS viewers,
                     count(*) FILTER (WHERE event LIKE '%accepted%')::int AS accepted,
                     count(*) FILTER (WHERE event LIKE '%declin%')::int AS declined
        FROM funnel_events
        WHERE created_at >= now() - interval '15 days' AND page LIKE '%/upsell/cu%'
        GROUP BY 1 ORDER BY 1`);

    // 7) Upsell de créditos por passo (janela de 20 dias) + venda aprovada/receita
    //    (paga vem de postback_logs, casada pelo código de checkout → passo)
    await one('cu_by_step', `
        WITH ev AS (
            SELECT substring(page from '/upsell/(cu[0-9])') AS step,
                         count(DISTINCT visitor_id) FILTER (WHERE event LIKE '%_view')::int AS viewers,
                         count(*) FILTER (WHERE event LIKE '%accepted%')::int AS accepted,
                         count(*) FILTER (WHERE event LIKE '%declin%')::int AS declined
            FROM funnel_events
            WHERE created_at >= now() - interval '20 days' AND page LIKE '%/upsell/cu%'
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

    return { success: true, tz: TZ, generatedAt: new Date().toISOString(), ...out };
}

router.get('/api/admin/daily-metrics', authenticateToken, async (req, res) => {
    try {
        const force = req.query.force === '1';
        const now = Date.now();
        if (!force && cache.data && (now - cache.at) < CACHE_TTL_MS) {
            return res.json({ ...cache.data, cached: true, ageMs: now - cache.at });
        }
        const data = await buildDailyMetrics();
        cache = { at: now, data };
        res.json({ ...data, cached: false, ageMs: 0 });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
