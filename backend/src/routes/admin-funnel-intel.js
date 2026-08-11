/**
 * Inteligência de Funis — métricas isoladas por funil individual
 * (WhatsApp e Instagram × idioma) + memória de mudanças (antes×depois).
 *
 * POR QUE NORMALIZAR POR "TENTATIVA DE CHECKOUT" (aprovado + recusado)?
 * O tracking de VISITA (funnel_events) NÃO separa WhatsApp de Instagram de forma
 * confiável: `checkout_clicked` vem sem funnel/page_url e o `page_view_cta` de
 * Instagram cai num balde sem URL. Já `transactions` separa perfeitamente por
 * produto (isInstaProduct). Então usamos a TENTATIVA DE PAGAMENTO como
 * denominador — é o que mede a economia do checkout (converte melhor? recusa
 * menos?) e é imune à oscilação/qualidade de tráfego. Foi assim que isolamos
 * que o corte de 10/ago não destravou conversão.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');
const registry = require('../lib/funnel-registry');

const TZ = 'America/Sao_Paulo';
const DAY = `(created_at AT TIME ZONE '${TZ}')::date`;
const RANGE = `created_at >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND created_at < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}'`;

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const r2 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const ratio = (n, d) => (d ? n / d : null);
const pct = (n, d) => (d ? (100 * n) / d : null);
function median(arr) {
    const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function defaultRange(days = 14) {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
    const end = now.toISOString().slice(0, 10);
    const s = new Date(now);
    s.setDate(s.getDate() - (days - 1));
    return { startDate: s.toISOString().slice(0, 10), endDate: end };
}
function addDays(dateStr, n) {
    const d = new Date(dateStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

// Resumo em linguagem natural do impacto de uma mudança.
function buildSummaryText({ change, verdict, deltaPct, deltaAovPct, deltaCompletionPp, deltaDeclinePp }) {
    const sPct = (v) => (v == null ? 's/ dado' : `${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}%`);
    const sPp = (v) => (v == null ? 's/ dado' : `${v >= 0 ? '+' : ''}${Number(v).toFixed(1)} p.p.`);
    const parts = [];
    parts.push(`Desde "${change.title}" (${change.change_date}): receita líq./tentativa ${sPct(deltaPct)}`);
    if (deltaAovPct != null) parts.push(`ticket ${sPct(deltaAovPct)}`);
    parts.push(`conclusão ${sPp(deltaCompletionPp)}`);
    if (deltaDeclinePp != null) parts.push(`recusa ${sPp(deltaDeclinePp)}`);
    let interp;
    if (verdict === 'piorou') {
        interp = (deltaAovPct != null && deltaAovPct < 0 && Math.abs(deltaCompletionPp || 0) < 3)
            ? 'o corte reduziu o ticket sem destravar conversão — custou receita.'
            : 'a mudança reduziu a receita por tentativa.';
    } else if (verdict === 'melhorou') {
        interp = 'a mudança aumentou a receita por tentativa.';
    } else {
        interp = 'sem diferença clara ainda — seguir observando (ideal >= 3-5 dias).';
    }
    return `${parts.join(', ')} → ${interp}`;
}

/**
 * Série diária + agregados de um funil no intervalo [startDate, endDate],
 * 100% baseada em transactions (separável por produto). Denominador = tentativa
 * de checkout (aprovado + recusado no front).
 */
async function computeSeries(entry, startDate, endDate) {
    const params = [startDate, endDate];
    const txSql = `
        WITH t AS (
            SELECT ${DAY} d, status, ${registry.CAT_SQL} cat, value
            FROM transactions
            WHERE ${entry.txWhere} AND ${RANGE}
        )
        SELECT d,
            count(*) FILTER (WHERE status='approved' AND cat='front')::int front_orders,
            COALESCE(sum(CASE WHEN status='approved' AND cat='front' THEN value::numeric END),0) front_revenue,
            count(*) FILTER (WHERE status='approved' AND cat='upsell')::int upsell_orders,
            COALESCE(sum(CASE WHEN status='approved' AND cat='upsell' THEN value::numeric END),0) upsell_revenue,
            count(*) FILTER (WHERE status='cancelled' AND cat='front')::int cancelled_front,
            count(*) FILTER (WHERE status='abandoned_checkout' AND cat='front')::int abandoned_front,
            count(*) FILTER (WHERE status='cancelled' AND cat='upsell')::int upsell_no,
            COALESCE(sum(CASE WHEN status='refunded' THEN value::numeric END),0) refunded_amt,
            COALESCE(sum(CASE WHEN status='chargeback' THEN value::numeric END),0) chargeback_amt
        FROM t GROUP BY d`;

    const tx = await pool.queryRetry(txSql, params);
    const keyOf = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
    const map = {};
    for (const r of tx.rows) {
        map[keyOf(r.d)] = {
            front_orders: num(r.front_orders),
            front_revenue: num(r.front_revenue),
            upsell_orders: num(r.upsell_orders),
            upsell_revenue: num(r.upsell_revenue),
            cancelled_front: num(r.cancelled_front),
            abandoned_front: num(r.abandoned_front),
            upsell_no: num(r.upsell_no),
            refunded_amt: num(r.refunded_amt),
            chargeback_amt: num(r.chargeback_amt),
        };
    }

    const series = Object.keys(map).sort().map((k) => {
        const r = map[k];
        const fo = r.front_orders, cf = r.cancelled_front, ab = r.abandoned_front;
        const attempts = fo + cf; // tentativas de pagamento com valor confiável
        const totalRev = r.front_revenue + r.upsell_revenue;
        const netRev = totalRev - r.refunded_amt - r.chargeback_amt;
        const upsellOk = r.upsell_orders;
        return {
            date: k,
            front_orders: fo,
            upsell_orders: r.upsell_orders,
            attempts,
            cancelled_front: cf,
            abandoned_front: ab,
            front_revenue: r2(r.front_revenue),
            total_revenue: r2(totalRev),
            net_revenue: r2(netRev),
            refunded_amt: r2(r.refunded_amt),
            chargeback_amt: r2(r.chargeback_amt),
            front_aov: r2(ratio(r.front_revenue, fo)),
            net_rev_per_attempt: r2(ratio(netRev, attempts)),
            front_rev_per_attempt: r2(ratio(r.front_revenue, attempts)),
            decline_rate_pct: r2(pct(cf, attempts)),
            completion_rate_pct: r2(pct(fo, fo + cf + ab)),
            upsell_approval_pct: r2(pct(upsellOk, upsellOk + r.upsell_no)),
            attach: r2(ratio(r.upsell_orders, fo)),
        };
    });

    return { series, summary: summarize(series) };
}

function summarize(series) {
    const sum = (f) => series.reduce((a, r) => a + (r[f] || 0), 0);
    const fo = sum('front_orders'), up = sum('upsell_orders');
    const attempts = sum('attempts'), cf = sum('cancelled_front'), ab = sum('abandoned_front');
    const frontRev = sum('front_revenue'), totalRev = sum('total_revenue'), netRev = sum('net_revenue');
    return {
        days: series.length,
        front_orders: fo,
        upsell_orders: up,
        attempts,
        cancelled_front: cf,
        abandoned_front: ab,
        front_revenue: r2(frontRev),
        total_revenue: r2(totalRev),
        net_revenue: r2(netRev),
        refunded_amt: r2(sum('refunded_amt')),
        chargeback_amt: r2(sum('chargeback_amt')),
        front_aov: r2(ratio(frontRev, fo)),
        net_rev_per_attempt: r2(ratio(netRev, attempts)),
        front_rev_per_attempt: r2(ratio(frontRev, attempts)),
        decline_rate_pct: r2(pct(cf, attempts)),
        completion_rate_pct: r2(pct(fo, fo + cf + ab)),
        attach: r2(ratio(up, fo)),
        // taxas/receita normalizada via MEDIANA dos dias (robusto a dias atípicos)
        median_net_rev_per_attempt: r2(median(series.map((r) => r.net_rev_per_attempt))),
        median_front_rev_per_attempt: r2(median(series.map((r) => r.front_rev_per_attempt))),
        median_decline_rate_pct: r2(median(series.map((r) => r.decline_rate_pct))),
        median_completion_rate_pct: r2(median(series.map((r) => r.completion_rate_pct))),
        median_upsell_approval_pct: r2(median(series.map((r) => r.upsell_approval_pct))),
        median_front_aov: r2(median(series.map((r) => r.front_aov))),
        median_attach: r2(median(series.map((r) => r.attach))),
    };
}

/**
 * Mix de preços do FRONT aprovado no período: quanto cada faixa de preço
 * (valor arredondado) representa em pedidos e receita. É a evidência direta
 * para decisões de plano/preço (ex.: tirar/voltar o plano de $67).
 */
async function priceMix(entry, startDate, endDate) {
    const sql = `
        SELECT round(value::numeric)::int price, count(*)::int orders, COALESCE(sum(value::numeric),0) revenue
        FROM transactions
        WHERE ${entry.txWhere} AND ${RANGE} AND status='approved' AND ${registry.CAT_SQL} = 'front'
        GROUP BY 1 ORDER BY orders DESC`;
    const rows = (await pool.queryRetry(sql, [startDate, endDate])).rows;
    const total = rows.reduce((a, r) => a + num(r.orders), 0);
    return rows.map((r) => ({ price: num(r.price), orders: num(r.orders), revenue: r2(num(r.revenue)), share: r2(pct(num(r.orders), total)) }));
}

// ─────────────────────────── ENDPOINTS ───────────────────────────

router.get('/api/admin/funnel-intel/list', authenticateToken, async (req, res) => {
    res.json({ funnels: registry.list() });
});

router.get('/api/admin/funnel-intel/metrics', authenticateToken, async (req, res) => {
    try {
        const entry = registry.get(String(req.query.funnel || ''));
        if (!entry) return res.status(400).json({ error: 'Funil inválido' });
        let { startDate, endDate } = req.query;
        if (!startDate || !endDate) ({ startDate, endDate } = defaultRange(14));
        const [{ series, summary }, mix] = await Promise.all([
            computeSeries(entry, startDate, endDate),
            priceMix(entry, startDate, endDate),
        ]);
        res.json({
            funnel: { key: entry.key, label: entry.label, channel: entry.channel, lang: entry.lang, currency: entry.currency },
            startDate, endDate, series, summary, priceMix: mix,
        });
    } catch (e) {
        console.error('funnel-intel/metrics error:', e.message);
        res.status(500).json({ error: 'Falha ao calcular métricas' });
    }
});

// Visão comparativa: TODOS os funis numa varredura só (agrupa por idioma+canal).
// Métricas agregadas do período (sem série diária) para ranquear e alertar.
router.get('/api/admin/funnel-intel/overview', authenticateToken, async (req, res) => {
    try {
        let { startDate, endDate } = req.query;
        if (!startDate || !endDate) ({ startDate, endDate } = defaultRange(14));
        const langs = registry.list().map((f) => f.lang).filter((v, i, a) => a.indexOf(v) === i);
        const langList = langs.map((l) => `'${l}'`).join(',');
        const sql = `
            WITH t AS (
                SELECT funnel_language lang,
                    CASE WHEN ${registry.INSTA_TX} THEN 'insta' ELSE 'whatsapp' END channel,
                    status, ${registry.CAT_SQL} cat, value
                FROM transactions
                WHERE NOT ${registry.CREDITS_TX}
                  AND funnel_language IN (${langList})
                  AND ${RANGE}
            )
            SELECT lang, channel,
                count(*) FILTER (WHERE status='approved' AND cat='front')::int front_orders,
                count(*) FILTER (WHERE status='cancelled' AND cat='front')::int cancelled_front,
                count(*) FILTER (WHERE status='abandoned_checkout' AND cat='front')::int abandoned_front,
                count(*) FILTER (WHERE status='approved' AND cat='upsell')::int upsell_orders,
                count(*) FILTER (WHERE status='cancelled' AND cat='upsell')::int upsell_no,
                COALESCE(sum(CASE WHEN status='approved' AND cat='front' THEN value::numeric END),0) front_revenue,
                COALESCE(sum(CASE WHEN status='approved' AND cat IN ('front','upsell') THEN value::numeric END),0) total_revenue,
                COALESCE(sum(CASE WHEN status='refunded' THEN value::numeric END),0) refunded_amt,
                COALESCE(sum(CASE WHEN status='chargeback' THEN value::numeric END),0) chargeback_amt
            FROM t GROUP BY lang, channel`;
        const rows = (await pool.queryRetry(sql, [startDate, endDate])).rows;

        const byKey = new Map(rows.map((r) => [`${r.channel}-${r.lang}`, r]));
        const funnels = registry.list().map((f) => {
            const r = byKey.get(f.key);
            if (!r) return { ...f, attempts: 0, front_orders: 0, empty: true };
            const fo = num(r.front_orders), cf = num(r.cancelled_front), ab = num(r.abandoned_front);
            const attempts = fo + cf;
            const totalRev = num(r.total_revenue);
            const netRev = totalRev - num(r.refunded_amt) - num(r.chargeback_amt);
            const upOk = num(r.upsell_orders);
            return {
                ...f,
                front_orders: fo,
                upsell_orders: upOk,
                attempts,
                front_revenue: r2(num(r.front_revenue)),
                total_revenue: r2(totalRev),
                net_revenue: r2(netRev),
                refunded_amt: r2(num(r.refunded_amt)),
                chargeback_amt: r2(num(r.chargeback_amt)),
                net_rev_per_attempt: r2(ratio(netRev, attempts)),
                front_rev_per_attempt: r2(ratio(num(r.front_revenue), attempts)),
                front_aov: r2(ratio(num(r.front_revenue), fo)),
                decline_rate_pct: r2(pct(cf, attempts)),
                completion_rate_pct: r2(pct(fo, fo + cf + ab)),
                upsell_approval_pct: r2(pct(upOk, upOk + num(r.upsell_no))),
                attach: r2(ratio(upOk, fo)),
                refund_pct: r2(pct(num(r.refunded_amt), totalRev)),
                chargeback_pct: r2(pct(num(r.chargeback_amt), totalRev)),
                // alertas (só com volume mínimo pra não gritar por ruído)
                alerts: (() => {
                    const a = [];
                    if (attempts >= 20 && pct(cf, attempts) >= 50) a.push({ level: 'crit', msg: 'Recusa ≥ 50% — pagamento é o maior ralo' });
                    if (totalRev >= 500 && pct(num(r.chargeback_amt), totalRev) >= 1.5) a.push({ level: 'crit', msg: 'Chargeback ≥ 1,5% da receita — risco de conta' });
                    if (totalRev >= 500 && pct(num(r.refunded_amt), totalRev) >= 12) a.push({ level: 'warn', msg: 'Reembolso ≥ 12% da receita' });
                    if (fo >= 20 && ratio(upOk, fo) < 0.3) a.push({ level: 'warn', msg: 'Attach de upsell baixo (< 0,3)' });
                    return a;
                })(),
            };
        });

        res.json({ startDate, endDate, funnels });
    } catch (e) {
        console.error('funnel-intel/overview error:', e.message);
        res.status(500).json({ error: 'Falha ao montar visão comparativa' });
    }
});

// ---- Memória de mudanças (CRUD) ----
router.get('/api/admin/funnel-intel/changes', authenticateToken, async (req, res) => {
    try {
        const { funnel } = req.query;
        const params = [];
        let where = '';
        if (funnel) { params.push(String(funnel)); where = `WHERE funnel = $1`; }
        const rows = await pool.queryRetry(
            `SELECT id, funnel, to_char(change_date,'YYYY-MM-DD') change_date, title, description, created_by, created_at
             FROM funnel_changes ${where} ORDER BY change_date DESC, id DESC`, params);
        res.json({ changes: rows.rows });
    } catch (e) {
        console.error('funnel-intel/changes list error:', e.message);
        res.status(500).json({ error: 'Falha ao listar mudanças' });
    }
});

router.post('/api/admin/funnel-intel/changes', authenticateToken, async (req, res) => {
    try {
        const { funnel, change_date, title, description } = req.body || {};
        if (!funnel || !change_date || !title) return res.status(400).json({ error: 'funnel, change_date e title são obrigatórios' });
        if (funnel !== 'all' && !registry.get(funnel)) return res.status(400).json({ error: 'Funil inválido' });
        const by = (req.user && (req.user.name || req.user.email)) || 'admin';
        const r = await pool.queryRetry(
            `INSERT INTO funnel_changes (funnel, change_date, title, description, created_by)
             VALUES ($1,$2,$3,$4,$5) RETURNING id, funnel, to_char(change_date,'YYYY-MM-DD') change_date, title, description, created_by, created_at`,
            [funnel, change_date, String(title).slice(0, 200), description || '', by]);
        res.json(r.rows[0]);
    } catch (e) {
        console.error('funnel-intel/changes create error:', e.message);
        res.status(500).json({ error: 'Falha ao criar mudança' });
    }
});

router.put('/api/admin/funnel-intel/changes/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { funnel, change_date, title, description } = req.body || {};
        if (funnel && funnel !== 'all' && !registry.get(funnel)) return res.status(400).json({ error: 'Funil inválido' });
        const r = await pool.queryRetry(
            `UPDATE funnel_changes SET
                funnel = COALESCE($1, funnel),
                change_date = COALESCE($2, change_date),
                title = COALESCE($3, title),
                description = COALESCE($4, description)
             WHERE id = $5
             RETURNING id, funnel, to_char(change_date,'YYYY-MM-DD') change_date, title, description, created_by, created_at`,
            [funnel || null, change_date || null, title ? String(title).slice(0, 200) : null, description ?? null, id]);
        if (!r.rows.length) return res.status(404).json({ error: 'Mudança não encontrada' });
        res.json(r.rows[0]);
    } catch (e) {
        console.error('funnel-intel/changes update error:', e.message);
        res.status(500).json({ error: 'Falha ao atualizar mudança' });
    }
});

router.delete('/api/admin/funnel-intel/changes/:id', authenticateToken, async (req, res) => {
    try {
        await pool.queryRetry(`DELETE FROM funnel_changes WHERE id = $1`, [req.params.id]);
        res.json({ success: true });
    } catch (e) {
        console.error('funnel-intel/changes delete error:', e.message);
        res.status(500).json({ error: 'Falha ao excluir mudança' });
    }
});

// Impacto de uma mudança: antes×depois numa janela de `window` dias.
router.get('/api/admin/funnel-intel/change-impact', authenticateToken, async (req, res) => {
    try {
        const changeId = req.query.changeId;
        const win = Math.max(2, Math.min(30, parseInt(req.query.window, 10) || 7));
        const cr = await pool.queryRetry(
            `SELECT id, funnel, to_char(change_date,'YYYY-MM-DD') change_date, title FROM funnel_changes WHERE id = $1`, [changeId]);
        if (!cr.rows.length) return res.status(404).json({ error: 'Mudança não encontrada' });
        const change = cr.rows[0];
        if (change.funnel === 'all') {
            return res.status(400).json({ error: "Mudança marcada como 'all' abrange vários funis — para medir impacto, registre/edite a mudança para um funil específico." });
        }
        const entry = registry.get(change.funnel);
        if (!entry) return res.status(400).json({ error: 'Funil da mudança inválido' });

        const d = change.change_date;
        const before = addDays(d, -win), beforeEnd = addDays(d, -1);
        const after = d, afterEnd = addDays(d, win - 1);
        const [pre, post, preMix, postMix] = await Promise.all([
            computeSeries(entry, before, beforeEnd),
            computeSeries(entry, after, afterEnd),
            priceMix(entry, before, beforeEnd),
            priceMix(entry, after, afterEnd),
        ]);

        const preM = pre.summary.median_net_rev_per_attempt;
        const postM = post.summary.median_net_rev_per_attempt;
        let deltaPct = null, verdict = 'inconclusivo';
        if (preM != null && postM != null && preM > 0) {
            deltaPct = ((postM - preM) / preM) * 100;
            if (deltaPct >= 8) verdict = 'melhorou';
            else if (deltaPct <= -8) verdict = 'piorou';
        }
        const relDelta = (a, b) => (a != null && b != null && a > 0) ? r2(((b - a) / a) * 100) : null;
        const deltaAovPct = relDelta(pre.summary.median_front_aov, post.summary.median_front_aov);
        const deltaFrontRpaPct = relDelta(pre.summary.median_front_rev_per_attempt, post.summary.median_front_rev_per_attempt);
        const deltaCompletionPp = r2((post.summary.median_completion_rate_pct || 0) - (pre.summary.median_completion_rate_pct || 0));
        const deltaDeclinePp = r2((post.summary.median_decline_rate_pct || 0) - (pre.summary.median_decline_rate_pct || 0));
        const deltaAttach = r2((post.summary.median_attach || 0) - (pre.summary.median_attach || 0));

        const attemptsDelta = pct(post.summary.attempts - pre.summary.attempts, pre.summary.attempts);
        const warnings = [];
        if (post.summary.days < 3) warnings.push('Poucos dias depois (< 3): inconclusivo, ideal >= 3-5 dias.');
        if (attemptsDelta != null && Math.abs(attemptsDelta) >= 50) warnings.push('Volume de tentativas mudou muito entre as fases (possível troca de campanha/tráfego) — leitura pode estar contaminada.');

        const summaryText = buildSummaryText({ change, verdict, deltaPct, deltaAovPct, deltaCompletionPp, deltaDeclinePp });

        res.json({
            change,
            window: win,
            currency: entry.currency,
            before: { startDate: before, endDate: beforeEnd, summary: pre.summary, priceMix: preMix },
            after: { startDate: after, endDate: afterEnd, summary: post.summary, priceMix: postMix },
            verdict,
            delta_net_rev_per_attempt_pct: r2(deltaPct),
            delta_front_rev_per_attempt_pct: deltaFrontRpaPct,
            delta_aov_pct: deltaAovPct,
            delta_attach: deltaAttach,
            delta_completion_pp: deltaCompletionPp,
            delta_decline_pp: deltaDeclinePp,
            delta_upsell_approval_pp: r2((post.summary.median_upsell_approval_pct || 0) - (pre.summary.median_upsell_approval_pct || 0)),
            summary_text: summaryText,
            warnings,
        });
    } catch (e) {
        console.error('funnel-intel/change-impact error:', e.message);
        res.status(500).json({ error: 'Falha ao calcular impacto' });
    }
});

module.exports = router;
