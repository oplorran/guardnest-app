/**
 * In-memory observability + runtime control for the upsell price-cloaking
 * decision (/api/upsell-mode). Counters reset on every server restart and act
 * as a "live tail"; the real historical truth lives in leads/transactions and
 * is available on-demand via the admin coverage endpoint.
 *
 * Reasons:
 *   customer (price hidden): token | fbc_tx | lead_paid
 *   review   (price shown):  no_sale | no_token | no_signal
 */
const MAX_RECENT = 50;

const stats = {
    startedAt: new Date().toISOString(),
    total: 0,
    customer: 0, // upsell SEM preço
    review: 0,   // upsell COM preço
    byReason: { token: 0, fbc_tx: 0, lead_paid: 0, no_sale: 0, no_token: 0, no_signal: 0 },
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
    stats.total++;
    if (mode === 'customer') stats.customer++; else stats.review++;
    if (reason && Object.prototype.hasOwnProperty.call(stats.byReason, reason)) {
        stats.byReason[reason]++;
    }
    stats.recent.unshift({
        t: new Date().toISOString(),
        mode,
        reason: reason || '',
        email: maskEmail((email || '').toLowerCase()),
        ppayId: ppayId ? String(ppayId).slice(0, 10) : '',
    });
    if (stats.recent.length > MAX_RECENT) stats.recent.length = MAX_RECENT;
}

function getStats() {
    return {
        tokenOnly: isTokenOnly(),
        tokenOnlySource: tokenOnlyOverride === null ? 'env' : 'runtime',
        adTokenConfigured: !!(process.env.UPSELL_AD_TOKEN || '').trim(),
        startedAt: stats.startedAt,
        total: stats.total,
        customer: stats.customer,
        review: stats.review,
        byReason: { ...stats.byReason },
        recent: stats.recent.slice(0, MAX_RECENT),
    };
}

function reset() {
    stats.total = 0;
    stats.customer = 0;
    stats.review = 0;
    for (const k of Object.keys(stats.byReason)) stats.byReason[k] = 0;
    stats.recent = [];
    stats.startedAt = new Date().toISOString();
}

module.exports = { record, getStats, reset, isTokenOnly, setTokenOnly, maskEmail };
