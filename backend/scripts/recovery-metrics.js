/**
 * Painel de conversão das campanhas de crédito (recuperação de créditos devidos
 * + nudges de carrinho/saldo baixo). Roda sobre o banco compartilhado.
 *
 * Mostra os números atuais e o DELTA vs a baseline tirada logo após o disparo
 * inicial (10/08/2026 14:52 UTC), pra ver o que a campanha converteu.
 *
 * Uso (dentro de backend/, com DATABASE_URL do Railway):
 *   NODE_ENV=production node scripts/recovery-metrics.js
 */

const pg = require('pg');

// Baseline logo após o disparo inicial (owed recovery 179 enviados + 1º lote de nudge).
const BASELINE = {
    at: '2026-08-10T14:52Z',
    owed_recovery_signups: 7,
    owed_recovery_signup_credits: 4715,
    owed_claimed: 25,
    owed_claimed_credits: 33850,
    owed_remaining: 230,
    owed_remaining_credits: 187100,
    nudge_cart_sent: 25,
    nudge_low_sent: 0,
};

const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');
const delta = (cur, base) => {
    const d = Number(cur) - Number(base);
    return d === 0 ? '±0' : (d > 0 ? `+${fmt(d)}` : `${fmt(d)}`);
};

(async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

    const sign = await one(`SELECT count(*)::int n, coalesce(sum(credits),0)::bigint creds FROM zapspy_users WHERE acq_campaign=$1`, ['owed_recovery']);
    const claimed = await one(`SELECT count(*)::int n, coalesce(sum(credits),0)::bigint creds FROM zapspy_owed_credits WHERE claimed_at IS NOT NULL`);
    const remaining = await one(`SELECT count(*)::int n, coalesce(sum(credits),0)::bigint creds FROM zapspy_owed_credits WHERE recovered_at IS NOT NULL AND claimed_at IS NULL`);
    const cartSent = await one(`SELECT count(DISTINCT lower(email))::int n FROM zapspy_recharges WHERE recovery_emailed_at IS NOT NULL`);
    const lowSent = await one(`SELECT count(*)::int n FROM zapspy_users WHERE low_balance_emailed_at IS NOT NULL`);
    // Recompra pós-nudge: recarga aprovada DEPOIS de termos enviado o nudge.
    const cartConv = await one(`SELECT count(DISTINCT lower(a.email))::int n, coalesce(sum(a.credits),0)::bigint creds
        FROM zapspy_recharges a
        JOIN zapspy_recharges r ON lower(r.email)=lower(a.email) AND r.recovery_emailed_at IS NOT NULL
       WHERE a.status='approved' AND a.created_at > r.recovery_emailed_at`);
    const lowConv = await one(`SELECT count(*)::int n, coalesce(sum(a.credits),0)::bigint creds
        FROM zapspy_recharges a
        JOIN zapspy_users u ON lower(u.email)=lower(a.email) AND u.low_balance_emailed_at IS NOT NULL
       WHERE a.status='approved' AND a.created_at > u.low_balance_emailed_at`);
    const appr24 = await one(`SELECT count(*)::int n, coalesce(sum(credits),0)::bigint creds FROM zapspy_recharges WHERE status='approved' AND created_at>now()-interval '24 hours'`);

    await c.end();

    const L = [];
    L.push(`=== CONVERSÃO — ${new Date().toISOString()} (baseline ${BASELINE.at}) ===`);
    L.push('');
    L.push('RECUPERAÇÃO DE CRÉDITOS DEVIDOS');
    L.push(`  Cadastros via owed_recovery: ${fmt(sign.n)} (${delta(sign.n, BASELINE.owed_recovery_signups)} desde baseline) | ${fmt(sign.creds)} créditos`);
    L.push(`  Créditos devidos RESGATADOS (claimed): ${fmt(claimed.n)} (${delta(claimed.n, BASELINE.owed_claimed)}) | ${fmt(claimed.creds)} créditos`);
    L.push(`  Ainda por resgatar: ${fmt(remaining.n)} (${delta(remaining.n, BASELINE.owed_remaining)}) | ${fmt(remaining.creds)} créditos`);
    L.push('');
    L.push('NUDGES DE RECOMPRA');
    L.push(`  Carrinho: enviados ${fmt(cartSent.n)} (${delta(cartSent.n, BASELINE.nudge_cart_sent)}) -> recompraram ${fmt(cartConv.n)} (${fmt(cartConv.creds)} créditos)`);
    L.push(`  Saldo baixo: enviados ${fmt(lowSent.n)} (${delta(lowSent.n, BASELINE.nudge_low_sent)}) -> recompraram ${fmt(lowConv.n)} (${fmt(lowConv.creds)} créditos)`);
    L.push('');
    L.push('CONTEXTO');
    L.push(`  Recargas aprovadas (24h): ${fmt(appr24.n)} | ${fmt(appr24.creds)} créditos`);
    console.log(L.join('\n'));
    process.exit(0);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
