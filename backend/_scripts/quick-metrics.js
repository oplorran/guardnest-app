'use strict';
// READ-ONLY. Métricas: email / créditos / contas. Fuso America/Sao_Paulo.
//   NODE_ENV=production DATABASE_URL=... node _scripts/quick-metrics.js
const { Pool } = require('pg');
const TZ = "America/Sao_Paulo";

async function q(pool, sql, p = []) { return (await pool.query(sql, p)).rows; }
function table(rows) { if (!rows.length) { console.log('  (vazio)'); return; } for (const r of rows) console.log('  ' + Object.entries(r).map(([k, v]) => `${k}=${v}`).join('  ')); }

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

  console.log('################ CONTAS (zapspy_users) ################');
  console.log('Novas contas/dia (14d) — buyers = tem pp_sale_code:');
  table(await q(pool, `
    SELECT (created_at AT TIME ZONE '${TZ}')::date AS dia,
           count(*)::int AS contas,
           count(*) FILTER (WHERE pp_sale_code IS NOT NULL)::int AS buyers,
           count(*) FILTER (WHERE welcome_credited_at IS NOT NULL)::int AS c_creditados
      FROM zapspy_users
     WHERE created_at > now() - interval '14 days'
     GROUP BY dia ORDER BY dia`));
  console.log('Tendência contas 7d vs 7d anteriores:');
  table(await q(pool, `
    SELECT
      count(*) FILTER (WHERE created_at > now()-interval '7 days')::int AS ult_7d,
      count(*) FILTER (WHERE created_at <= now()-interval '7 days' AND created_at > now()-interval '14 days')::int AS ant_7d
      FROM zapspy_users`));

  console.log('\n################ EMAIL (email_dispatch_log) ################');
  console.log('Disparos/dia (14d) por status:');
  table(await q(pool, `
    SELECT (coalesce(sent_at,created_at) AT TIME ZONE '${TZ}')::date AS dia,
           count(*)::int AS total,
           count(*) FILTER (WHERE status='sent')::int AS sent,
           count(*) FILTER (WHERE status='failed')::int AS failed,
           count(*) FILTER (WHERE status NOT IN ('sent','failed'))::int AS outro
      FROM email_dispatch_log
     WHERE coalesce(sent_at,created_at) > now() - interval '14 days'
     GROUP BY dia ORDER BY dia`));
  console.log('Por categoria (14d):');
  table(await q(pool, `
    SELECT category, count(*)::int AS total,
           count(*) FILTER (WHERE status='sent')::int AS sent,
           count(*) FILTER (WHERE status='failed')::int AS failed
      FROM email_dispatch_log
     WHERE coalesce(sent_at,created_at) > now() - interval '14 days'
     GROUP BY category ORDER BY total DESC`));
  console.log('Por remetente (14d):');
  table(await q(pool, `
    SELECT sender, count(*)::int AS total
      FROM email_dispatch_log
     WHERE coalesce(sent_at,created_at) > now() - interval '14 days'
     GROUP BY sender ORDER BY total DESC`));

  console.log('\n################ ENGAJAMENTO (resend_events) ################');
  console.log('Eventos por tipo (14d):');
  table(await q(pool, `
    SELECT event_type, count(*)::int AS n
      FROM resend_events
     WHERE created_at > now() - interval '14 days'
     GROUP BY event_type ORDER BY n DESC`));

  console.log('\n################ CRÉDITOS (zapspy_recharges) ################');
  console.log('Status distintos (14d):');
  table(await q(pool, `
    SELECT status, count(*)::int AS n, coalesce(sum(amount_cents),0)/100.0 AS usd
      FROM zapspy_recharges
     WHERE created_at > now() - interval '14 days'
     GROUP BY status ORDER BY n DESC`));
  console.log('Recargas aprovadas/dia + receita (14d):');
  table(await q(pool, `
    SELECT (coalesce(approved_at,created_at) AT TIME ZONE '${TZ}')::date AS dia,
           count(*) FILTER (WHERE status='approved')::int AS aprovadas,
           count(*)::int AS tentativas,
           coalesce(sum(amount_cents) FILTER (WHERE status='approved'),0)/100.0 AS receita_usd
      FROM zapspy_recharges
     WHERE created_at > now() - interval '14 days'
     GROUP BY dia ORDER BY dia`));
  console.log('Por pacote (14d, aprovadas):');
  table(await q(pool, `
    SELECT package_id, count(*) FILTER (WHERE status='approved')::int AS aprovadas,
           coalesce(sum(amount_cents) FILTER (WHERE status='approved'),0)/100.0 AS usd
      FROM zapspy_recharges
     WHERE created_at > now() - interval '14 days'
     GROUP BY package_id ORDER BY aprovadas DESC`));
  console.log('Tendência receita créditos 7d vs 7d:');
  table(await q(pool, `
    SELECT
      coalesce(sum(amount_cents) FILTER (WHERE status='approved' AND created_at > now()-interval '7 days'),0)/100.0 AS ult_7d_usd,
      coalesce(sum(amount_cents) FILTER (WHERE status='approved' AND created_at <= now()-interval '7 days' AND created_at > now()-interval '14 days'),0)/100.0 AS ant_7d_usd
      FROM zapspy_recharges`));

  await pool.end();
}
main().catch((e) => { console.error('ERRO', e.message); process.exit(1); });
