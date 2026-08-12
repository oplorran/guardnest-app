/**
 * Observability + runtime control for the upsell price-cloaking decision
 * (/api/upsell-mode).
 *
 * Durable by design: every decision is logged to the `upsell_decisions` table so
 * the admin panel stats SURVIVE deploys/restarts. An in-memory mirror is kept as
 * a fast fallback in case the DB is briefly unavailable.
 *
 * Reasons:
 *   customer (price hidden): token | fbc_tx | lead_paid
 *   review   (price shown):  no_sale | no_token | no_signal
 */
const pool = require('../database');

const MAX_RECENT = 50;
const WINDOW_DAYS = 90; // default rolling window for the durable counters
const TZ = 'America/Sao_Paulo'; // day boundaries follow Brazil local time

// Whitelisted date filters for the admin panel. Returns a SQL boolean clause on
// `created_at` plus a human label. Inputs are NOT user-controlled SQL: only the
// keys below are honoured (anything else falls back to 90d), so the fixed
// literals here are safe to inline.
function rangeClause(range) {
    switch (range) {
        case 'today':
            return { sql: `created_at >= date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'`, label: 'hoje' };
        case 'yesterday':
            return {
                sql: `created_at >= (date_trunc('day', now() AT TIME ZONE '${TZ}') - interval '1 day') AT TIME ZONE '${TZ}'`
                    + ` AND created_at < date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'`,
                label: 'ontem',
            };
        case '3d':
            return { sql: `created_at >= now() - interval '3 days'`, label: 'últimos 3 dias' };
        case '7d':
            return { sql: `created_at >= now() - interval '7 days'`, label: 'últimos 7 dias' };
        case '30d':
            return { sql: `created_at >= now() - interval '30 days'`, label: 'últimos 30 dias' };
        case 'last_month':
            return {
                sql: `created_at >= (date_trunc('month', now() AT TIME ZONE '${TZ}') - interval '1 month') AT TIME ZONE '${TZ}'`
                    + ` AND created_at < date_trunc('month', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'`,
                label: 'mês passado',
            };
        case '90d':
        default:
            return { sql: `created_at >= now() - interval '${WINDOW_DAYS} days'`, label: `últimos ${WINDOW_DAYS} dias` };
    }
}

const EMPTY_REASONS = { token: 0, fbc_tx: 0, lead_paid: 0, fbc_tx_fallback: 0, lead_paid_fallback: 0, no_sale: 0, no_token: 0, no_signal: 0, console: 0 };

// Console credit recharges (zapspy_recharges) sometimes leak into the funnel's
// PerfectPay upsell chain. They are NOT funnel-front buyers, so every stat query
// excludes them: both the newly tagged reason='console' decisions AND, retroactively,
// any decision whose ppay_id matches a console recharge sale_code. Kept as a single
// snippet so the raw/per-buyer/recent queries stay consistent.
const EXCLUDE_CONSOLE = `reason IS DISTINCT FROM 'console'
    AND NOT EXISTS (SELECT 1 FROM zapspy_recharges zr WHERE zr.sale_code = upsell_decisions.ppay_id)`;

// In-memory mirror (fallback only).
const stats = {
    startedAt: new Date().toISOString(),
    total: 0,
    customer: 0, // upsell SEM preço
    review: 0,   // upsell COM preço
    byReason: { ...EMPTY_REASONS },
    recent: [],  // last 50 decisions (most recent first)
};

// Runtime override of token-only: null => follow env (UPSELL_TOKEN_ONLY),
// true/false => admin override (resets to env on redeploy).
let tokenOnlyOverride = null;

function envTokenOnly() {
    return (process.env.UPSELL_TOKEN_ONLY || 'false').toLowerCase() === 'true';
}

function isTokenOnly() {
    return tokenOnlyOverride === null ? envTokenOnly() : tokenOnlyOverride;
}

function setTokenOnly(value) {
    tokenOnlyOverride = value === null ? null : !!value;
    return isTokenOnly();
}

function maskEmail(e) {
    if (!e) return '';
    const at = e.indexOf('@');
    if (at < 0) return e.slice(0, 2) + '***';
    return e.slice(0, 2) + '***' + e.slice(at);
}

function record({ mode, reason, email, ppayId }) {
    const masked = maskEmail((email || '').toLowerCase());
    const ppid = ppayId ? String(ppayId).slice(0, 20) : null;

    // 1) In-memory mirror (fast fallback)
    stats.total++;
    if (mode === 'customer') stats.customer++; else stats.review++;
    if (reason && Object.prototype.hasOwnProperty.call(stats.byReason, reason)) {
        stats.byReason[reason]++;
    }
    stats.recent.unshift({ t: new Date().toISOString(), mode, reason: reason || '', email: masked, ppayId: ppid || '' });
    if (stats.recent.length > MAX_RECENT) stats.recent.length = MAX_RECENT;

    // 2) Durable log (fire-and-forget). Skip identity-less noise (no email + no
    //    ppayId) to avoid flooding the table with bot/direct hits.
    if (ppid || masked) {
        pool.query(
            `INSERT INTO upsell_decisions (mode, reason, email, ppay_id) VALUES ($1, $2, $3, $4)`,
            [mode, reason || null, masked || null, ppid]
        ).catch(() => { /* durability is best-effort; in-memory mirror still works */ });
    }
}

function _memStats(rangeKey, rangeLabel) {
    return {
        tokenOnly: isTokenOnly(),
        tokenOnlySource: tokenOnlyOverride === null ? 'env' : 'runtime',
        adTokenConfigured: !!(process.env.UPSELL_AD_TOKEN || '').trim(),
        persistent: false,
        windowDays: WINDOW_DAYS,
        range: rangeKey || '90d',
        rangeLabel: rangeLabel || 'desde restart',
        startedAt: stats.startedAt,
        // In-memory fallback cannot dedupe by buyer; raw == per-buyer here.
        total: stats.total,
        customer: stats.customer,
        review: stats.review,
        byReason: { ...stats.byReason },
        rawTotal: stats.total,
        rawCustomer: stats.customer,
        rawReview: stats.review,
        consoleExcluded: 0,
        recent: stats.recent.slice(0, MAX_RECENT),
    };
}

const VALID_RANGES = ['today', 'yesterday', '3d', '7d', '30d', 'last_month', '90d'];

async function getStats(range) {
    const rangeKey = VALID_RANGES.includes(range) ? range : '90d';
    const { sql: rangeSql, label: rangeLabel } = rangeClause(rangeKey);
    try {
        // Raw decisions: each /api/upsell-mode call = 1 row. Inflated by the
        // frontend's ~8 retries while it races the PerfectPay webhook, so it
        // is kept only as a secondary "verifications" reference.
        const rawAggQ = pool.query(
            `SELECT count(*)::int AS total,
                    count(*) FILTER (WHERE mode = 'customer')::int AS customer,
                    count(*) FILTER (WHERE mode = 'review')::int AS review,
                    min(created_at) AS started_at
               FROM upsell_decisions
              WHERE ${rangeSql} AND ${EXCLUDE_CONSOLE}`
        );
        // Console credit purchases that leaked into the funnel upsell chain, excluded
        // above. Surfaced so the panel can show "N compras de console ignoradas".
        const consoleQ = pool.query(
            `SELECT count(DISTINCT COALESCE(NULLIF(ppay_id, ''), email))::int AS n
               FROM upsell_decisions
              WHERE ${rangeSql}
                AND (reason = 'console'
                     OR EXISTS (SELECT 1 FROM zapspy_recharges zr WHERE zr.sale_code = upsell_decisions.ppay_id))`
        );
        // Faithful metric: collapse all decisions of one buyer (ppay_id, else
        // email) into a single outcome. If the price was hidden at ANY point in
        // the session (mode='customer'), the buyer counts as "sem preço" — the
        // no_sale/no_signal retries fired before the webhook no longer inflate
        // the "com preço" bucket. Each buyer is bucketed into exactly one reason
        // by priority: hidden → token > fbc_tx > lead_paid; shown → no_signal >
        // no_token > no_sale.
        const buyerQ = pool.query(
            `WITH per_buyer AS (
                SELECT COALESCE(NULLIF(ppay_id, ''), email) AS buyer,
                       bool_or(mode = 'customer') AS hidden,
                       bool_or(reason = 'token') AS r_token,
                       bool_or(reason = 'fbc_tx') AS r_fbc,
                       bool_or(reason = 'lead_paid') AS r_lead,
                       bool_or(reason = 'fbc_tx_fallback') AS r_fbcfb,
                       bool_or(reason = 'lead_paid_fallback') AS r_leadfb,
                       bool_or(reason = 'no_signal') AS r_nosignal,
                       bool_or(reason = 'no_token') AS r_notoken,
                       bool_or(reason = 'no_sale') AS r_nosale
                  FROM upsell_decisions
                 WHERE ${rangeSql}
                   AND COALESCE(NULLIF(ppay_id, ''), email) IS NOT NULL
                   AND ${EXCLUDE_CONSOLE}
                 GROUP BY 1
            )
            SELECT
                count(*)::int AS total,
                count(*) FILTER (WHERE hidden)::int AS customer,
                count(*) FILTER (WHERE NOT hidden)::int AS review,
                count(*) FILTER (WHERE hidden AND r_token)::int AS token,
                count(*) FILTER (WHERE hidden AND r_fbc AND NOT r_token)::int AS fbc_tx,
                count(*) FILTER (WHERE hidden AND r_lead AND NOT r_token AND NOT r_fbc)::int AS lead_paid,
                count(*) FILTER (WHERE hidden AND r_fbcfb AND NOT r_token AND NOT r_fbc AND NOT r_lead)::int AS fbc_tx_fallback,
                count(*) FILTER (WHERE hidden AND r_leadfb AND NOT r_token AND NOT r_fbc AND NOT r_lead AND NOT r_fbcfb)::int AS lead_paid_fallback,
                count(*) FILTER (WHERE NOT hidden AND r_nosignal)::int AS no_signal,
                count(*) FILTER (WHERE NOT hidden AND r_notoken AND NOT r_nosignal)::int AS no_token,
                count(*) FILTER (WHERE NOT hidden AND r_nosale AND NOT r_nosignal AND NOT r_notoken)::int AS no_sale
              FROM per_buyer`
        );
        const recQ = pool.query(
            `SELECT mode, reason, email, ppay_id, created_at
               FROM upsell_decisions
              WHERE ${rangeSql} AND ${EXCLUDE_CONSOLE}
              ORDER BY created_at DESC
              LIMIT $1`,
            [MAX_RECENT]
        );
        const [rawAgg, buyer, rec, consoleAgg] = await Promise.all([rawAggQ, buyerQ, recQ, consoleQ]);

        const b = buyer.rows[0] || {};
        const byReason = {
            token: b.token || 0,
            fbc_tx: b.fbc_tx || 0,
            lead_paid: b.lead_paid || 0,
            fbc_tx_fallback: b.fbc_tx_fallback || 0,
            lead_paid_fallback: b.lead_paid_fallback || 0,
            no_sale: b.no_sale || 0,
            no_token: b.no_token || 0,
            no_signal: b.no_signal || 0,
        };
        const ra = rawAgg.rows[0] || {};
        return {
            tokenOnly: isTokenOnly(),
            tokenOnlySource: tokenOnlyOverride === null ? 'env' : 'runtime',
            adTokenConfigured: !!(process.env.UPSELL_AD_TOKEN || '').trim(),
            persistent: true,
            windowDays: WINDOW_DAYS,
            range: rangeKey,
            rangeLabel,
            startedAt: ra.started_at ? new Date(ra.started_at).toISOString() : stats.startedAt,
            // Faithful per-buyer metric (drives the panel headline).
            total: b.total || 0,
            customer: b.customer || 0,
            review: b.review || 0,
            byReason,
            // Raw decision counts (verifications) for transparency.
            rawTotal: ra.total || 0,
            rawCustomer: ra.customer || 0,
            rawReview: ra.review || 0,
            // Console credit buyers that leaked into the funnel upsell chain and were
            // excluded from every count above.
            consoleExcluded: (consoleAgg.rows[0] || {}).n || 0,
            recent: rec.rows.map(x => ({
                t: x.created_at ? new Date(x.created_at).toISOString() : '',
                mode: x.mode,
                reason: x.reason || '',
                email: x.email || '',
                ppayId: x.ppay_id || '',
            })),
        };
    } catch (e) {
        console.warn('⚠️ upsell-stats: durable read failed, serving in-memory:', e.message);
        return _memStats(rangeKey, rangeLabel);
    }
}

async function reset() {
    stats.total = 0;
    stats.customer = 0;
    stats.review = 0;
    for (const k of Object.keys(stats.byReason)) stats.byReason[k] = 0;
    stats.recent = [];
    stats.startedAt = new Date().toISOString();
    try {
        await pool.query(`DELETE FROM upsell_decisions`);
    } catch (e) {
        console.warn('⚠️ upsell-stats: durable reset failed:', e.message);
    }
}

module.exports = { record, getStats, reset, isTokenOnly, setTokenOnly, maskEmail };
