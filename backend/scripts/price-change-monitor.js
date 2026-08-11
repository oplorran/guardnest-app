/**
 * Monitor do corte de preço (remoção do Basic + Complete mais barato — 10/ago/2026).
 *
 * Responde "melhorou ou piorou?" normalizando por TRÁFEGO, não por venda bruta.
 * A métrica-norte é RECEITA POR VISITANTE da página de oferta (receita/cta_view):
 * ela junta conversão × ticket e desconta oscilação de tráfego. Também mostra
 * receita/checkout (IC) e o volume de tráfego, pra flagrar mudança de qualidade
 * de tráfego (ex.: campanha nova) que contamina a leitura do preço.
 *
 * Foco em EN (moeda única USD, ~90% do volume) pra não misturar moedas.
 *
 * Uso (dentro de backend/, com DATABASE_URL do Railway):
 *   NODE_ENV=production node scripts/price-change-monitor.js
 *
 * Env opcionais:
 *   CHANGE_DATE=YYYY-MM-DD   (default 2026-08-10) — dia em que o preço novo entrou
 *   TZ_REPORT=America/Sao_Paulo
 *   DAYS_BACK=14
 */

const pg = require('pg');

const CHANGE_DATE = process.env.CHANGE_DATE || '2026-08-10';
const TZ = process.env.TZ_REPORT || 'America/Sao_Paulo';
const DAYS_BACK = Number(process.env.DAYS_BACK || 14);

const CAT = `CASE
  WHEN product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%' THEN 'credits'
  WHEN product LIKE '% — %' OR product LIKE '% - %' THEN 'upsell'
  ELSE 'front' END`;

const fmt = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const median = (arr) => {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

(async () => {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = async (sql, p = []) => (await c.query(sql, p)).rows;
  const day = `(created_at AT TIME ZONE '${TZ}')::date`;

  const traf = await q(`
    SELECT ${day} d,
      count(*) FILTER (WHERE event='page_view_cta')::int cta_views,
      count(*) FILTER (WHERE event='checkout_clicked')::int ic
    FROM funnel_events
    WHERE created_at > now() - interval '${DAYS_BACK + 1} days'
      AND event IN ('page_view_cta','checkout_clicked')
    GROUP BY 1`, []);

  const rev = await q(`
    SELECT ${day} d,
      round(sum(value::numeric),2) rev_en,
      count(*) FILTER (WHERE (${CAT})='front')::int front_orders,
      count(*) FILTER (WHERE (${CAT})='upsell')::int bumps
    FROM transactions
    WHERE status='approved' AND funnel_language='en' AND (${CAT}) IN ('front','upsell')
      AND created_at > now() - interval '${DAYS_BACK + 1} days'
    GROUP BY 1`, []);

  // Funil de pagamento por fase (recusa/abandono/conclusão) — isola preço do tráfego.
  // OBS: 'value' é confiável em approved/cancelled (preço tentado); em abandoned_checkout
  // vem valor agregado/lixo, então abandono entra só na contagem, não por preço.
  const phaseExpr = `CASE WHEN ${day} < date '${CHANGE_DATE}' THEN 'ANTES' ELSE 'DEPOIS' END`;
  const funnel = await q(`
    SELECT ${phaseExpr} fase,
      count(*) FILTER (WHERE status='approved')::int pagou,
      count(*) FILTER (WHERE status='cancelled')::int recusou,
      count(*) FILTER (WHERE status='abandoned_checkout')::int abandonou
    FROM transactions
    WHERE ${CAT}='front' AND funnel_language='en'
      AND created_at > now() - interval '${DAYS_BACK + 1} days'
      AND status IN ('approved','cancelled','abandoned_checkout')
    GROUP BY 1`, []);

  const map = {};
  for (const r of traf) map[r.d.toISOString().slice(0, 10)] = { ...r };
  for (const r of rev) {
    const k = r.d.toISOString().slice(0, 10);
    map[k] = map[k] || {};
    map[k].rev_en = Number(r.rev_en);
    map[k].front_orders = r.front_orders;
    map[k].bumps = r.bumps;
  }
  await c.end();

  const days = Object.keys(map).sort();
  const rows = days.map((k) => {
    const r = map[k];
    const cta = r.cta_views || 0, ic = r.ic || 0, rv = r.rev_en || 0;
    const fo = r.front_orders || 0, bumps = r.bumps || 0;
    return {
      k, cta, ic, rv, fo, bumps,
      rpv: cta ? rv / cta : NaN,
      rpi: ic ? rv / ic : NaN,
      phase: k < CHANGE_DATE ? 'ANTES' : 'DEPOIS',
    };
  });

  const L = [];
  L.push(`===== MONITOR DO CORTE DE PREÇO — ${new Date().toISOString()} =====`);
  L.push(`Mudança: ${CHANGE_DATE} | EN/USD | métrica-norte: receita por visitante da oferta`);
  L.push('');
  L.push('dia         fase    views   IC   receita   receita/visit  receita/IC  front  bumps  bump/front');
  for (const r of rows) {
    L.push(
      `${r.k}  ${r.phase.padEnd(6)} ${String(r.cta).padStart(5)} ${String(r.ic).padStart(4)}  ` +
      `${fmt(r.rv, 0).padStart(7)}   ${fmt(r.rpv).padStart(10)}   ${fmt(r.rpi).padStart(8)}  ` +
      `${String(r.fo).padStart(4)}  ${String(r.bumps).padStart(4)}   ${(r.fo ? fmt(r.bumps / r.fo) : '-').padStart(5)}`
    );
  }

  // ----- FUNIL DE PAGAMENTO por fase -----
  const fun = {};
  for (const r of funnel) {
    const att = r.pagou + r.recusou;
    const total = r.pagou + r.recusou + r.abandonou;
    fun[r.fase] = {
      pagou: r.pagou, recusou: r.recusou, abandonou: r.abandonou,
      recusa: att ? (100 * r.recusou / att) : NaN,
      conclusao: total ? (100 * r.pagou / total) : NaN,
    };
  }
  L.push('');
  L.push('----- FUNIL DE PAGAMENTO (EN front) — isola preço do tráfego -----');
  L.push('fase     pagou  recusou  abandonou   recusa%   conclusão%(pagou/total)');
  for (const f of ['ANTES', 'DEPOIS']) {
    const x = fun[f];
    if (!x) continue;
    L.push(
      `${f.padEnd(6)} ${String(x.pagou).padStart(6)} ${String(x.recusou).padStart(7)} ` +
      `${String(x.abandonou).padStart(9)}   ${fmt(x.recusa, 1).padStart(6)}   ${fmt(x.conclusao, 1).padStart(6)}`
    );
  }
  if (fun.ANTES && fun.DEPOIS && Number.isFinite(fun.ANTES.conclusao)) {
    const dc = fun.DEPOIS.conclusao - fun.ANTES.conclusao;
    L.push(`Δ conclusão de checkout: ${dc >= 0 ? '+' : ''}${fmt(dc, 1)} p.p.  ` +
      `(se ~0, o preço não destravou conversão; gargalo não é preço)`);
  }

  const pre = rows.filter((r) => r.phase === 'ANTES' && Number.isFinite(r.rpv));
  const post = rows.filter((r) => r.phase === 'DEPOIS' && Number.isFinite(r.rpv));
  const preMed = median(pre.map((r) => r.rpv));
  const postMed = median(post.map((r) => r.rpv));
  const preBumps = median(pre.map((r) => (r.fo ? r.bumps / r.fo : NaN)));
  const postBumps = median(post.map((r) => (r.fo ? r.bumps / r.fo : NaN)));

  L.push('');
  L.push('----- VEREDITO -----');
  L.push(`Receita/visitante — mediana ANTES: $${fmt(preMed)}  |  DEPOIS: $${fmt(postMed)}`);
  if (Number.isFinite(preMed) && Number.isFinite(postMed) && preMed > 0) {
    const delta = (postMed - preMed) / preMed * 100;
    L.push(`Variação: ${delta >= 0 ? '+' : ''}${fmt(delta, 1)}%`);
    let verdict;
    if (delta >= 8) verdict = 'MELHOROU — receita por visitante subiu. O corte parece valer a pena.';
    else if (delta <= -8) verdict = 'PIOROU — receita por visitante caiu. O corte está custando dinheiro.';
    else verdict = 'NEUTRO/INCONCLUSIVO — sem diferença clara ainda; seguir observando.';
    L.push(`>>> ${verdict}`);
  } else {
    L.push('>>> Dados insuficientes de um dos lados ainda.');
  }
  L.push(`Bumps por comprador — ANTES: ${fmt(preBumps)}  |  DEPOIS: ${fmt(postBumps)} (attach de upsell)`);
  L.push(`Dias DEPOIS coletados: ${post.length} (idealmente >=3 pra bater o martelo)`);
  L.push('');
  L.push('OBS: se o VOLUME de "views" mudar muito entre as fases, pode ser troca de');
  L.push('campanha/qualidade de tráfego — isso distorce a comparação. Olhar tendência.');
  console.log(L.join('\n'));
  process.exit(0);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
