'use strict';
/**
 * KPIs reais dos nudges de crédito — READ-ONLY.
 *
 *   DATABASE_URL=... node scripts/nudge-kpis.js [dias]
 *
 * Por que existe: os probes antigos mediam `zapspy_users.activation_emailed_at`,
 * coluna que o nudge atual não usa (ele marca em `nudge_followups kind='activate'`),
 * então a conversão de ativação aparecia zerada. Aqui cada gatilho é medido pela
 * marca que ele REALMENTE grava:
 *
 *   activate / idle / cart_2 → nudge_followups (kind)
 *   1º toque do carrinho     → zapspy_recharges.recovery_emailed_at
 *   saldo baixo              → zapspy_users.low_balance_emailed_at
 *
 * Conversão = houve o evento-alvo DEPOIS do toque (análise rodada ou recarga
 * aprovada). É atribuição por janela, não causal — serve pra comparar gatilhos
 * entre si e ver tendência, não pra provar incrementalidade.
 */
const { Pool } = require('pg');

const DIAS = Math.min(Math.max(parseInt(process.argv[2] || '30', 10), 1), 365);

const pct = (n, d) => (d > 0 ? (100 * n / d).toFixed(1) + '%' : '—');
const usd = (v) => 'US$ ' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function main() {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    const one = async (sql, p = []) => (await pool.query(sql, p)).rows[0] || {};

    console.log(`\n===== NUDGES DE CRÉDITO — últimos ${DIAS} dias =====\n`);

    // ---- gatilhos marcados em nudge_followups
    const porKind = (await pool.query(`
        SELECT f.kind,
               count(*)::int enviados,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_analyses a
                    WHERE lower(a.email) = f.email AND a.created_at > f.sent_at))::int rodaram,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_recharges r
                    WHERE lower(r.email) = f.email AND r.status = 'approved'
                      AND r.created_at > f.sent_at))::int recarregaram,
               COALESCE(round(sum((
                   SELECT COALESCE(sum(r.amount_cents), 0) / 100.0 FROM zapspy_recharges r
                    WHERE lower(r.email) = f.email AND r.status = 'approved'
                      AND r.created_at > f.sent_at))::numeric, 2), 0) usd
          FROM nudge_followups f
         WHERE f.sent_at > now() - ($1 || ' days')::interval
         GROUP BY f.kind ORDER BY enviados DESC`, [String(DIAS)])).rows;

    console.log('GATILHO             ENVIADOS   RODOU ANÁLISE      RECARREGOU      RECEITA');
    for (const r of porKind) {
        console.log(
            String(r.kind).padEnd(18)
            + String(r.enviados).padStart(9)
            + (r.rodaram + ' (' + pct(r.rodaram, r.enviados) + ')').padStart(16)
            + (r.recarregaram + ' (' + pct(r.recarregaram, r.enviados) + ')').padStart(16)
            + usd(r.usd).padStart(13));
    }

    // ---- 1º toque do carrinho (marcado na própria recarga)
    const c1 = await one(`
        SELECT count(DISTINCT lower(r.email))::int enviados,
               count(DISTINCT lower(r.email)) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_recharges r2
                    WHERE lower(r2.email) = lower(r.email) AND r2.status = 'approved'
                      AND r2.created_at > r.recovery_emailed_at))::int recarregaram
          FROM zapspy_recharges r
         WHERE r.recovery_emailed_at > now() - ($1 || ' days')::interval`, [String(DIAS)]);
    console.log('cart (1º toque)   '.padEnd(18)
        + String(c1.enviados).padStart(9) + '               —'
        + (c1.recarregaram + ' (' + pct(c1.recarregaram, c1.enviados) + ')').padStart(16));

    // ---- saldo baixo (marcado no usuário)
    const lb = await one(`
        SELECT count(*)::int enviados,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_recharges r
                    WHERE lower(r.email) = lower(u.email) AND r.status = 'approved'
                      AND r.created_at > u.low_balance_emailed_at))::int recarregaram
          FROM zapspy_users u
         WHERE u.low_balance_emailed_at > now() - ($1 || ' days')::interval`, [String(DIAS)]);
    console.log('low_balance       '.padEnd(18)
        + String(lb.enviados).padStart(9) + '               —'
        + (lb.recarregaram + ' (' + pct(lb.recarregaram, lb.enviados) + ')').padStart(16));

    // ---- dinheiro parado e cobertura
    console.log('\n===== CARRINHO DE RECARGA =====\n');
    const cart = (await pool.query(`
        SELECT CASE WHEN recovery_emailed_at IS NULL THEN 'nunca tocado' ELSE 'tocado' END situacao,
               count(*)::int n,
               round(sum(COALESCE(amount_cents,0))/100.0, 2) usd_parado
          FROM zapspy_recharges WHERE status = 'pending'
         GROUP BY 1 ORDER BY 1`)).rows;
    for (const r of cart) console.log('  ' + r.situacao.padEnd(16) + String(r.n).padStart(5) + ' carrinhos   ' + usd(r.usd_parado) + ' parados');

    // ---- fila quente: rodou a 1ª análise, zerou o saldo, nunca recarregou
    console.log('\n===== FILA QUENTE (rodou análise · sem saldo · nunca recarregou) =====\n');
    const quente = await one(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE u.low_balance_emailed_at IS NULL)::int nunca_avisado,
               count(*) FILTER (WHERE u.low_balance_emailed_at < now() - interval '14 days')::int avisado_ha_14d
          FROM zapspy_users u
         WHERE u.credits < 80
           AND EXISTS (SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email))
           AND NOT EXISTS (SELECT 1 FROM zapspy_recharges r
                            WHERE lower(r.email) = lower(u.email) AND r.status = 'approved')`);
    console.log('  ' + String(quente.total).padStart(5) + ' pessoas no total');
    console.log('  ' + String(quente.nunca_avisado).padStart(5) + ' nunca receberam aviso de saldo');
    console.log('  ' + String(quente.avisado_ha_14d).padStart(5) + ' receberam há mais de 14 dias (elegíveis a novo toque)');

    await pool.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
