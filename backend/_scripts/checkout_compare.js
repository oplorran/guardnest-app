// Compara métricas ANTES vs DEPOIS do widget v23 (deploy ~13:18 BRT = 16:18 UTC).
// Uso: NODE_ENV=production DATABASE_URL=... node _scripts/checkout_compare.js
const { Client } = require('pg');
const DEPLOY = "2026-11-11 16:18:00"; // UTC

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const sql = (where) => `
    SELECT COUNT(*) sessoes,
      COUNT(*) FILTER (WHERE coalesce(payment_attempts,0)>0) tentou,
      COUNT(*) FILTER (WHERE sale_is_approved) aprovou,
      COUNT(*) FILTER (WHERE coalesce(payment_attempts,0)=0) abandonou,
      COUNT(*) FILTER (WHERE coalesce(rage_clicks,0)>0) rage,
      ROUND(AVG(coalesce(rage_clicks,0))::numeric,2) avg_rage,
      ROUND(AVG(NULLIF(ttfi_ms,0))::numeric) ttfi_avg,
      PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY NULLIF(ttfi_ms,0)) ttfi_p50,
      MAX(coalesce(long_tasks,0)) max_lt,
      ROUND(AVG(coalesce(long_tasks,0))::numeric,1) avg_lt,
      COUNT(*) FILTER (WHERE coalesce(three_ds_status,'')='left') tds_left,
      COUNT(*) FILTER (WHERE coalesce(three_ds_status,'') IN ('started','left','completed')) tds_total,
      COUNT(*) FILTER (WHERE coalesce(three_ds_status,'') IN ('started','left','completed') AND sale_is_approved) tds_ok
    FROM checkout_sessions WHERE ${where}`;

  const before = await c.query(sql(`created_at BETWEEN ('${DEPLOY}'::timestamp AT TIME ZONE 'UTC') - interval '48 hours' AND ('${DEPLOY}'::timestamp AT TIME ZONE 'UTC')`));
  const after = await c.query(sql(`created_at > ('${DEPLOY}'::timestamp AT TIME ZONE 'UTC')`));

  function show(label, r) {
    const x = r.rows[0];
    const tx = +x.tentou ? Math.round(100 * x.aprovou / x.tentou) : 0;
    const ab = +x.sessoes ? Math.round(100 * x.abandonou / x.sessoes) : 0;
    const tds_ab = +x.tds_total ? Math.round(100 * x.tds_left / x.tds_total) : 0;
    console.log(`\n===== ${label} =====`);
    console.log(`  Sessões:                 ${x.sessoes}`);
    console.log(`  Tentou pagar:            ${x.tentou}`);
    console.log(`  Aprovou:                 ${x.aprovou} (${tx}% de quem tentou)`);
    console.log(`  Abandonou sem tentar:    ${x.abandonou} (${ab}%)`);
    console.log(`  Rage-clicks:             ${x.rage} (avg ${x.avg_rage})`);
    console.log(`  TTFI médio:              ${x.ttfi_avg}ms`);
    console.log(`  TTFI mediana (p50):      ${Math.round(x.ttfi_p50 || 0)}ms`);
    console.log(`  Long tasks:              avg ${x.avg_lt}  max ${x.max_lt}`);
    console.log(`  3DS total:               ${x.tds_total}`);
    console.log(`  3DS abandonou:           ${x.tds_left} (${tds_ab}%)`);
    console.log(`  3DS aprovou:             ${x.tds_ok}`);
  }

  show("ANTES do widget v23 (48h antes do deploy)", before);
  show("DEPOIS do widget v23 (desde " + DEPLOY.slice(5,16) + " UTC)", after);

  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
