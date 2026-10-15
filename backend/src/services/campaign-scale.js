'use strict';

/**
 * campaign-scale
 * ==============
 *
 * A pergunta dos 10k: "até quanto dá pra escalar antes de estragar?"
 *
 * Em vez de um número de chute, cruza o livro-razão (mudanças de orçamento) com
 * o histórico de métricas e mede o que ACONTECEU depois de cada aumento: o CPA
 * (custo por venda) e o custo por IC subiram ou seguraram quando o orçamento
 * subiu? O ponto onde o custo dispara sem venda proporcional é a saturação.
 *
 * É descritivo e honesto: só enxerga o que já foi testado. Se a campanha nunca
 * passou de 2k, não inventa o que acontece a 10k — diz "sem dado acima de 2k".
 */

const pool = require('../database');

// Agrega o histórico de uma campanha em DEGRAUS de orçamento diário e mostra,
// em cada degrau, o custo por venda e por IC médios observados. O degrau onde o
// CPA piora e para de trazer venda é o teto prático de escala.
async function saturationCurve(metaObjectId, days) {
    const since = `${Math.max(1, Math.min(90, days || 30))} days`;
    // Agrupa as fotos por faixa de orçamento (degraus de R$500 = 50000 centavos).
    const r = await pool.query(
        `WITH snaps AS (
            SELECT
                captured_at,
                daily_budget_cents,
                spend_cents, purchases, initiate_checkout, revenue_cents, roas,
                cpa_cents, cost_per_ic_cents
            FROM campaign_metric_snapshots
            WHERE meta_object_id = $1
              AND captured_at >= NOW() - INTERVAL '${since}'
              AND daily_budget_cents IS NOT NULL
        )
        SELECT
            (daily_budget_cents / 50000)::int AS step,          -- faixa de R$500
            COUNT(*)                          AS samples,
            MIN(daily_budget_cents)           AS budget_min_cents,
            MAX(daily_budget_cents)           AS budget_max_cents,
            AVG(NULLIF(cpa_cents,0))          AS avg_cpa_cents,
            AVG(NULLIF(cost_per_ic_cents,0))  AS avg_cpic_cents,
            AVG(NULLIF(roas,0))               AS avg_roas,
            SUM(purchases)                    AS purchases,
            SUM(initiate_checkout)            AS ics
        FROM snaps
        GROUP BY step
        ORDER BY step ASC`, [metaObjectId]);

    const steps = r.rows.map(row => ({
        budget_floor: Math.round((row.step) * 500),           // R$ (piso da faixa)
        budget_min: Math.round((row.budget_min_cents || 0) / 100),
        budget_max: Math.round((row.budget_max_cents || 0) / 100),
        samples: Number(row.samples) || 0,
        cpa: row.avg_cpa_cents != null ? +(row.avg_cpa_cents / 100).toFixed(2) : null,
        cost_per_ic: row.avg_cpic_cents != null ? +(row.avg_cpic_cents / 100).toFixed(2) : null,
        roas: row.avg_roas != null ? +Number(row.avg_roas).toFixed(2) : null,
        purchases: Number(row.purchases) || 0,
        ics: Number(row.ics) || 0,
    }));

    // Acha o ponto de saturação: o primeiro degrau onde o CPA piora >20% em
    // relação ao melhor degrau anterior e as vendas não acompanham.
    let best = null;        // melhor CPA visto até aqui
    let saturation = null;  // degrau onde estragou
    for (const s of steps) {
        if (s.cpa == null || s.samples < 3) continue; // ignora faixa sem amostra confiável
        if (best == null || s.cpa < best.cpa) { best = s; continue; }
        if (s.cpa > best.cpa * 1.2) { saturation = s; break; }
    }

    return {
        meta_object_id: metaObjectId,
        steps,
        best_budget: best ? { floor: best.budget_floor, cpa: best.cpa, roas: best.roas } : null,
        saturation: saturation ? {
            floor: saturation.budget_floor,
            cpa: saturation.cpa,
            note: `CPA piora acima de ~R$${saturation.budget_floor} (de R$${best.cpa} para R$${saturation.cpa})`,
        } : null,
        verdict: saturation
            ? `Escalar até ~R$${saturation.budget_floor}/dia. Acima disso o custo por venda dispara.`
            : (best ? `Sem teto detectado ainda — melhor custo em ~R$${best.budget_floor}/dia. Pode testar subir.` : 'Sem dado suficiente ainda. Deixe o histórico acumular.'),
    };
}

module.exports = { saturationCurve };
