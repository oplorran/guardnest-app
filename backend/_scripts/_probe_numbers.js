'use strict';
// Panorama console + créditos pós-melhorias. READ-ONLY.
// Env: DATABASE_URL, NODE_ENV=production
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

async function q(sql, a = []) {
  try { return (await pool.query(sql, a)).rows; } catch (e) { return [{ error: e.message.slice(0, 120) }]; }
}
function show(t, rows) { console.log('\n=== ' + t + ' ==='); console.table(rows); }

(async () => {
  show('CONTAS CONSOLE por dia (7d, BRT)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*) contas,
           count(*) FILTER (WHERE pp_sale_code IS NOT NULL) com_token
    FROM zapspy_users WHERE created_at > now() - interval '7 days'
    GROUP BY 1 ORDER BY 1 DESC`));

  show('ANÁLISES por dia (7d) — consumo', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*) analises,
           count(DISTINCT lower(email)) usuarios
    FROM zapspy_analyses WHERE created_at > now() - interval '7 days'
    GROUP BY 1 ORDER BY 1 DESC`));

  const cols = await q(`SELECT column_name FROM information_schema.columns WHERE table_name='zapspy_credit_ledger'`);
  const cn = cols.map((r) => r.column_name);
  const amt = cn.includes('delta') ? 'delta' : (cn.includes('amount') ? 'amount' : null);
  if (amt) {
    show('LEDGER créditos por dia (7d): gastos vs ganhos', await q(`
      SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
             COALESCE(-sum(${amt}) FILTER (WHERE ${amt} < 0),0) gastos_cr,
             COALESCE(sum(${amt}) FILTER (WHERE ${amt} > 0),0) ganhos_cr,
             count(DISTINCT lower(email)) FILTER (WHERE ${amt} < 0) usuarios_gastando
      FROM zapspy_credit_ledger WHERE created_at > now() - interval '7 days'
      GROUP BY 1 ORDER BY 1 DESC`));
  } else { console.log('ledger cols:', cn.join(',')); }

  show('RECARGAS aprovadas por dia (7d)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*) qtd,
           round(sum(amount_cents)/100.0, 2) usd,
           count(DISTINCT lower(email)) compradores
    FROM zapspy_recharges WHERE status='approved' AND created_at > now() - interval '7 days'
    GROUP BY 1 ORDER BY 1 DESC`));

  show('UPSELL cu1-7 por dia (7d): aprovado x recusado', await q(`
    WITH e AS (
      SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
             body::jsonb->>'code' sale,
             body::jsonb->>'sale_status_enum' en
      FROM postback_logs
      WHERE content_type='perfectpay_webhook' AND created_at > now() - interval '7 days'
        AND upper(coalesce(body::jsonb->'product'->>'code','')) IN
            ('PPPBFB5D','PPPBFB5E','PPPBFB5F','PPPBFB5G','PPPBFB5H','PPPBFB5I','PPPBFB5J')
    ), dedup AS (
      SELECT dia, sale, max(CASE WHEN en IN ('2','8','10') THEN 2 WHEN en='5' THEN 1 ELSE 0 END) st
      FROM e GROUP BY dia, sale
    )
    SELECT dia, count(*) FILTER (WHERE st=2) aprovadas, count(*) FILTER (WHERE st=1) recusadas
    FROM dedup GROUP BY dia ORDER BY dia DESC`));

  show('RESEND opens/cliques por dia (7d)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
           count(*) FILTER (WHERE event_type='email.delivered') entregues,
           count(*) FILTER (WHERE event_type='email.opened') abertos,
           count(*) FILTER (WHERE event_type='email.clicked') cliques,
           count(*) FILTER (WHERE event_type='email.bounced') bounces
    FROM resend_events WHERE created_at > now() - interval '7 days'
    GROUP BY 1 ORDER BY 1 DESC`));

  show('DISPATCH 48h por categoria', await q(`
    SELECT category, count(*) qtd FROM email_dispatch_log
    WHERE sent_at > now() - interval '48 hours' GROUP BY 1 ORDER BY 2 DESC`));

  show('ALAVANCA ativação: nudged que rodaram análise depois', await q(`
    SELECT count(*) nudged,
           count(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM zapspy_analyses a
             WHERE lower(a.email)=lower(u.email) AND a.created_at > u.activation_emailed_at
           )) ativaram,
           count(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM zapspy_recharges r
             WHERE lower(r.email)=lower(u.email) AND r.status='approved' AND r.created_at > u.activation_emailed_at
           )) recarregaram
    FROM zapspy_users u WHERE activation_emailed_at IS NOT NULL`));

  show('ALAVANCA recuperação de carrinho (desde 29/08)', await q(`
    SELECT count(DISTINCT lower(email)) emails_tocados,
           count(DISTINCT lower(email)) FILTER (WHERE EXISTS (
             SELECT 1 FROM zapspy_recharges a WHERE lower(a.email)=lower(r.email)
               AND a.status='approved' AND a.created_at > r.recovery_emailed_at
           )) converteram
    FROM zapspy_recharges r WHERE recovery_emailed_at IS NOT NULL`));

  show('RECUSA→e-mail (novo, desde hoje)', await q(`
    SELECT status, count(*) FROM email_dispatch_log
    WHERE category='credit_refusal' GROUP BY 1`));

  await pool.end();
})().catch((e) => { console.error('ERRO', e.message); process.exit(1); });
