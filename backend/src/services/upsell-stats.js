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
const WINDOW_DAYS = 90; // rolling window for the durable counters

const EMPTY_REASONS = { token: 0, fbc_tx: 0, lead_paid: 0, no_sale: 0, no_token: 0, no_signal: 0 };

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

function _memStats() {
    return {
        tokenOnly: isTokenOnly(),
        tokenOnlySource: tokenOnlyOverride === null ? 'env' : 'runtime',
        adTokenConfigured: !!(process.env.UPSELL_AD_TOKEN || '').trim(),
        persistent: false,
        windowDays: WINDOW_DAYS,
        startedAt: stats.startedAt,
        total: stats.total,
        customer: stats.customer,
        review: stats.review,
        byReason: { ...stats.byReason },
        recent: stats.recent.slice(0, MAX_RECENT),
    };
}

async function getStats() {
    try {
        const aggQ = pool.query(
            `SELECT count(*)::int AS total,
                    count(*) FILTER (WHERE mode = 'customer')::int AS customer,
                    count(*) FILTER (WHERE mode = 'review')::int AS review,
                    min(created_at) AS started_at
               FROM upsell_decisions
              WHERE created_at >= NOW() - ($1::int || ' days')::interval`,
            [WINDOW_DAYS]
        );
        const byRQ = pool.query(
            `SELECT reason, count(*)::int AS c
               FROM upsell_decisions
              WHERE created_at >= NOW() - ($1::int || ' days')::interval AND reason IS NOT NULL
              GROUP BY reason`,
            [WINDOW_DAYS]
        );
        const recQ = pool.query(
            `SELECT mode, reason, email, ppay_id, created_at
               FROM upsell_decisions
              ORDER BY created_at DESC
              LIMIT $1`,
            [MAX_RECENT]
        );
        const [agg, byR, rec] = await Promise.all([aggQ, byRQ, recQ]);

        const byReason = { ...EMPTY_REASONS };
        for (const r of byR.rows) {
            if (Object.prototype.hasOwnProperty.call(byReason, r.reason)) byReason[r.reason] = r.c;
        }
        const a = agg.rows[0] || {};
        return {
            tokenOnly: isTokenOnly(),
            tokenOnlySource: tokenOnlyOverride === null ? 'env' : 'runtime',
            adTokenConfigured: !!(process.env.UPSELL_AD_TOKEN || '').trim(),
            persistent: true,
            windowDays: WINDOW_DAYS,
            startedAt: a.started_at ? new Date(a.started_at).toISOString() : stats.startedAt,
            total: a.total || 0,
            customer: a.customer || 0,
            review: a.review || 0,
            byReason,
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
        return _memStats();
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
