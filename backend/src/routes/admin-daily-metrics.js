const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');

const TZ = 'America/Sao_Paulo';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;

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

    // 7) Upsell de créditos por passo (janela de 20 dias)
    await one('cu_by_step', `
        SELECT substring(page from '/upsell/(cu[0-9])') AS step,
                     count(DISTINCT visitor_id) FILTER (WHERE event LIKE '%_view')::int AS viewers,
                     count(*) FILTER (WHERE event LIKE '%accepted%')::int AS accepted,
                     count(*) FILTER (WHERE event LIKE '%declin%')::int AS declined
        FROM funnel_events
        WHERE created_at >= now() - interval '20 days' AND page LIKE '%/upsell/cu%'
        GROUP BY 1 ORDER BY 1`);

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
