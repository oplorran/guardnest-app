'use strict';

/**
 * Bônus de créditos do recovery_v4 — reverte o platô da cauda (e-mails 4-6).
 *
 * O recovery_v4 repetia o MESMO $23 seis vezes; a conversão caía 18x do e-mail
 * 1 ao 6 porque a pessoa já tinha ignorado a mesma oferta. A alavanca escolhida
 * (dono): dar um motivo NOVO na cauda — bônus de créditos escalonado, entregue
 * de verdade na conta.
 *
 * Entrega: insere em `zapspy_owed_credits` (o cadastro credita automático via
 * claimOwedCredits). Atribuição 100% pelo NOSSO dado (email_dispatch_log), não
 * pela PerfectPay devolver utm — assim a promessa do e-mail SEMPRE é honrada.
 *
 * Idempotente por sale_code (PK, prefixo recv4:). Fail-open: nunca lança, nunca
 * trava o postback. Gated por RECOVERY_V4_BONUS_ENABLED=1 (copy e concessão
 * ligam juntas, sem janela de promessa vazia).
 */

const pool = require('../database');

const CATEGORY = 'blast_recovery_v4';

function isEnabled() {
    return process.env.RECOVERY_V4_BONUS_ENABLED === '1';
}

// Mapa toque->bônus. MESMA env lida pela copy do e-mail, pra promessa == entrega.
function bonusMap() {
    const raw = String(process.env.RECOVERY_V4_BONUS_MAP || '4:200,5:350,6:500');
    const m = {};
    raw.split(',').forEach((p) => {
        const [k, v] = p.split(':').map((s) => parseInt(String(s).trim(), 10));
        if (Number.isFinite(k) && Number.isFinite(v) && v > 0) m[k] = v;
    });
    return Object.keys(m).length ? m : { 4: 200, 5: 350, 6: 500 };
}

// Quanto um e-mail específico (emailNum) promete — usado pela copy.
function bonusForEmail(emailNum) {
    if (!isEnabled()) return 0;
    const m = bonusMap();
    return m[emailNum] || 0;
}

/**
 * Concede o bônus se o comprador do front veio do recovery_v4. Olha o MAIOR
 * email_num da cauda que o e-mail recebeu (nosso log) e credita o tier
 * correspondente — sempre >= ao que qualquer e-mail prometeu (nunca entrega a
 * menos). Retorna {granted, credits, tier, reason}.
 */
async function grantIfEligible(email, saleCode) {
    if (!isEnabled()) return { granted: false, reason: 'disabled' };
    if (!email || !saleCode) return { granted: false, reason: 'missing_args' };
    const map = bonusMap();
    try {
        const r = await pool.query(
            `SELECT max(email_num)::int mx FROM email_dispatch_log
              WHERE category = $1 AND status = 'sent'
                AND lower(email) = lower($2)
                AND sent_at > now() - interval '21 days'`,
            [CATEGORY, email],
        );
        const mx = Number(r.rows[0] && r.rows[0].mx) || 0;
        const tier = Object.keys(map).map(Number).filter((n) => n <= mx).sort((a, b) => b - a)[0];
        if (!tier) return { granted: false, reason: 'not_tail' };
        const credits = map[tier];
        const ins = await pool.query(
            `INSERT INTO zapspy_owed_credits (sale_code, email, package_id, credits)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (sale_code) DO NOTHING
             RETURNING sale_code`,
            [`recv4:${saleCode}`, String(email).toLowerCase(), `recovery_v4_e${tier}`, credits],
        );
        if (!ins.rows.length) return { granted: false, reason: 'dup' };
        console.log(`🎁 recovery_v4 bônus +${credits} créditos → ${email} (tier e${tier}, sale ${saleCode})`);
        return { granted: true, credits, tier };
    } catch (e) {
        console.error('recovery-front-bonus (non-blocking):', e.message);
        return { granted: false, reason: 'error' };
    }
}

module.exports = { grantIfEligible, bonusForEmail, bonusMap, isEnabled };
